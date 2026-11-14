import { createHash, timingSafeEqual } from "node:crypto";
import {
  IDEMPOTENCY_KEY_HEADER,
  IdempotencyKeySchema,
  REVALIDATE_RESPONSE_STATUS,
  RevalidateRequestBodySchema,
  parseBearerToken,
  parseCacheTag,
  type RevalidateResponse,
} from "@smartprop/shared/site";

/**
 * `POST /api/revalidate` (L07, L08): el worker pide invalidar tags de cache. Contrato en
 * `packages/shared/src/site/revalidate.ts`. Orden, y por que:
 *  1. Sin Bearer: 401 siempre. Con Bearer y sin `REVALIDATE_SECRET` configurado: 500 generico (falla cerrado).
 *  2. Autenticacion con `Authorization: Bearer <REVALIDATE_SECRET>`, comparacion en tiempo constante, ANTES de
 *     leer el cuerpo o tocar la cache. El 401 no dice por que.
 *  3. Cuerpo y `Idempotency-Key` validados con los schemas de `shared` (400).
 *  4. Todo `tenant:<id>:*` debe ser del tenant de este sitio (`TENANT_ID`): si alguno es de otro, se rechaza el
 *     pedido ENTERO (400) y no se invalida nada.
 *  5. `revalidateTag` por cada tag unico. Repetir la misma `Idempotency-Key` con los mismos tags responde 200
 *     sin volver a invalidar.
 * Nunca se escribe el secreto, el token recibido ni la clave de idempotencia en una respuesta o en un log.
 */

export interface RevalidateDeps {
  getEnv: () => { TENANT_ID: string; REVALIDATE_SECRET: string };
  /** `revalidateTag` de `next/cache` (inyectable para pruebas). */
  revalidateTag: (tag: string, profile: { expire: number }) => void;
  idempotency: IdempotencyStore;
}

const MAX_BODY_BYTES = 16_384;

interface Json {
  status: "success" | "fail" | "error";
  message?: string | undefined;
  code?: string;
  data?: unknown;
  errors?: Array<{ field: string; message: string }>;
}

function respond(body: Json, status: number, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...extra },
  });
}

const unauthorized = () =>
  respond(
    { status: "fail", message: "No autorizado", code: "UNAUTHORIZED" },
    REVALIDATE_RESPONSE_STATUS.unauthorized,
    { "www-authenticate": "Bearer" },
  );

const invalid = (message: string, errors?: Json["errors"]) =>
  respond(
    { status: "fail", message, code: "VALIDATION_ERROR", ...(errors ? { errors } : {}) },
    REVALIDATE_RESPONSE_STATUS.invalidRequest,
  );

/** Comparacion en tiempo constante: se comparan los SHA-256 (largo fijo), asi no filtra ni el largo del secreto. */
export function secretsMatch(received: string, expected: string): boolean {
  const a = createHash("sha256").update(received).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/** Recuerda las claves ya procesadas (en memoria de ESTA instancia: una repeticion en otra instancia es inocua). */
export class IdempotencyStore {
  private readonly entries = new Map<
    string,
    { fingerprint: string; revalidated: number; expiresAt: number }
  >();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly ttlMs = 15 * 60_000,
    private readonly maxEntries = 1_000,
  ) {}

  /** `revalidated` si esa clave ya se proceso con el mismo conjunto de tags; `null` si no. */
  lookup(key: string, fingerprint: string): number | null {
    const entry = this.entries.get(key);
    if (!entry || entry.expiresAt <= this.now() || entry.fingerprint !== fingerprint) return null;
    return entry.revalidated;
  }

  remember(key: string, fingerprint: string, revalidated: number): void {
    this.entries.delete(key);
    if (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    this.entries.set(key, { fingerprint, revalidated, expiresAt: this.now() + this.ttlMs });
  }
}

/** Lee el cuerpo con tope REAL de bytes (stream, no `Content-Length`): `null` si se excede. Solo corre ya autenticado. */
async function readBody(request: Request): Promise<string | null> {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

export async function handleRevalidate(request: Request, deps: RevalidateDeps): Promise<Response> {
  // Sin Bearer (o mal formado) es 401 SIEMPRE, este o no configurado el entorno: un anonimo no distingue un sitio
  // mal configurado de uno bien configurado. El 500 solo lo ve quien trae un Bearer.
  const token = parseBearerToken(request.headers.get("authorization"));
  if (token === null) return unauthorized();

  let env: ReturnType<RevalidateDeps["getEnv"]>;
  try {
    env = deps.getEnv();
  } catch {
    return respond({ status: "error", message: "Error interno" }, 500);
  }
  if (!secretsMatch(token, env.REVALIDATE_SECRET)) return unauthorized();

  const key = IdempotencyKeySchema.safeParse(
    request.headers.get(IDEMPOTENCY_KEY_HEADER) ?? undefined,
  );
  if (!key.success) return invalid(`El header ${IDEMPOTENCY_KEY_HEADER} es obligatorio y válido`);

  const raw = await readBody(request);
  if (raw === null) return invalid("El cuerpo es demasiado grande");
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return invalid("El cuerpo no es JSON válido");
  }
  const body = RevalidateRequestBodySchema.safeParse(json);
  if (!body.success) {
    return invalid(
      "El cuerpo no es válido",
      body.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
    );
  }

  const tenantId = env.TENANT_ID.toLowerCase();
  const tags = [...new Set(body.data.tags.map((t) => t.toLowerCase()))].sort();
  for (const tag of tags) {
    const parsed = parseCacheTag(tag);
    if (!parsed || (parsed.scope === "tenant" && parsed.tenantId !== tenantId)) {
      return invalid("Hay tags que no pertenecen a este sitio");
    }
  }

  const fingerprint = createHash("sha256").update(tags.join("\n")).digest("hex");
  const replay = deps.idempotency.lookup(key.data, fingerprint);
  const revalidated = replay ?? tags.length;
  if (replay === null) {
    // `expire: 0`: sin contenido viejo en la proxima visita (un cambio de precio debe verse en < 1 min).
    for (const tag of tags) deps.revalidateTag(tag, { expire: 0 });
    deps.idempotency.remember(key.data, fingerprint, revalidated);
  }

  const ok: RevalidateResponse = { status: "success", data: { revalidated } };
  return respond(ok, REVALIDATE_RESPONSE_STATUS.ok);
}
