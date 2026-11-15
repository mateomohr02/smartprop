import "server-only";
import { FieldErrorSchema } from "@smartprop/shared/http";
import type { ContactFormOutcome } from "@smartprop/shared/leads";
import { parseCacheTag } from "@smartprop/shared/site";
import type { z } from "zod";
import { getServerEnv } from "@/config/env";
import {
  ApiContractError,
  ApiError,
  ApiGoneError,
  ApiNotFoundError,
  ApiUnauthorizedError,
  ApiUnavailableError,
} from "./errors";
import { createHmacSigner, type RequestSigner } from "./signer";

const API_PREFIX = "/api/v1";
export const DEFAULT_TIMEOUT_MS = 5_000;
/** Maximo de bytes que se leen de una respuesta (un DTO publico nunca se acerca). */
const MAX_RESPONSE_BYTES = 2_000_000;

/**
 * Segmentos de ruta permitidos: lo que sale de `encodeURIComponent` mas separadores. Impide que un valor
 * armado con datos de la URL del visitante cambie de host (`//otro`), suba de directorio (`..`) o agregue
 * query/fragmento por la ruta.
 */
const SAFE_PATH = /^\/(?:[A-Za-z0-9\-._~!$&'()*+,;=:@]|%[0-9A-Fa-f]{2}|\/)*$/;
/** El tenant sale SOLO del entorno del servidor: ningun parametro puede llevarlo. */
const FORBIDDEN_QUERY_KEYS = /^(tenant|tenant_?id)$/i;

export interface ApiRequestOptions<S extends z.ZodType | undefined = undefined> {
  method?: "GET" | "POST" | "DELETE";
  body?: unknown;
  /** Parametros de query; los valores `undefined` se omiten y las claves se ordenan (URL estable). */
  query?: Record<string, string | number | boolean | undefined>;
  /** Tags de ISR (`PUBLIC_RESOURCE_TAGS`): del tenant del servidor o `listing:<id>`. */
  tags?: readonly string[];
  /** Segundos de revalidacion por tiempo (red de seguridad); `false` = hasta que un tag la invalide. */
  revalidate?: number | false;
  /** `cache: "no-store"`: nunca entra a la Data Cache (datos privados por visitante, p. ej. la sesion de vista previa). */
  noStore?: boolean;
  /** Schema de `packages/shared` del `data` de la respuesta. */
  schema?: S;
  timeoutMs?: number;
  /**
   * Recibe los tags de `X-Cache-Tags` de una respuesta 2xx (solo los de este tenant). Un fetch de Next no puede
   * sumar tags despues de responder: el llamador del detalle pasa en `tags` los conocidos de antemano
   * (`PUBLIC_RESOURCE_TAGS.listings`, que tambien cubre 404/410) y usa esto para el resto.
   */
  onCacheTags?: (tags: string[]) => void;
  /**
   * IP y user-agent del visitante, SOLO para `POST /public/leads`, `/events` y `/searches` (L03, L05). Salen del
   * request real (`lib/visitor/request-info.ts`), nunca de un cuerpo; viajan en cabeceras DENTRO de la firma.
   */
  visitor?: { clientIp: string; userAgent?: string | undefined };
}

export interface ApiClientDeps {
  apiUrl: string;
  tenantId: string;
  signer: RequestSigner;
  fetchImpl?: typeof fetch;
}

type Output<S> = S extends z.ZodType ? z.output<S> : unknown;

function buildQuery(query: ApiRequestOptions["query"]): string {
  if (!query) return "";
  const params = new URLSearchParams();
  for (const key of Object.keys(query).sort()) {
    if (FORBIDDEN_QUERY_KEYS.test(key)) {
      throw new Error("El tenant no se envia por query: lo resuelve la firma del servidor");
    }
    const value = query[key];
    if (value !== undefined) params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

/**
 * Ruta valida: solo caracteres de `encodeURIComponent`, y cada segmento, YA decodificado, no puede ser `.` ni `..`
 * ni contener `/`, `\` o caracteres de control (`%2e%2e`, `%2f`, `%5c`): un proxy intermedio podria normalizarlos y
 * salir de `/api/v1/public`.
 */
function hasForbiddenChar(text: string): boolean {
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === "/" || ch === "\\" || code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

export function isSafeApiPath(path: string): boolean {
  if (!SAFE_PATH.test(path) || path.startsWith("//")) return false;
  for (const segment of path.split("/").slice(1)) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return false;
    }
    if (decoded === "." || decoded === ".." || hasForbiddenChar(decoded)) return false;
  }
  return true;
}

function assertTags(tags: readonly string[] | undefined, tenantId: string): void {
  for (const tag of tags ?? []) {
    const parsed = parseCacheTag(tag);
    if (!parsed || (parsed.scope === "tenant" && parsed.tenantId !== tenantId.toLowerCase())) {
      throw new Error("Tag de cache invalido o de otro tenant");
    }
  }
}

/**
 * Lee el cuerpo como JSON con un tope REAL de bytes: se consume el stream de a trozos y se cancela al pasarlo
 * (un `Content-Length` ausente o falso, o una respuesta chunked, no evita el tope). `undefined` si no es JSON o
 * se excede.
 */
export async function readJson(res: Response, maxBytes = MAX_RESPONSE_BYTES): Promise<unknown> {
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > maxBytes || !res.body) return undefined;
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return undefined;
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    return undefined;
  }
}

/** Tags de `X-Cache-Tags` (M4-02), solo los validos y del tenant de este sitio: lo ajeno se descarta. */
export function readCacheTags(headers: Headers, tenantId: string): string[] {
  const raw = headers.get("x-cache-tags");
  if (!raw) return [];
  const tags: string[] = [];
  for (const part of raw.split(",")) {
    const tag = part.trim().toLowerCase();
    const parsed = parseCacheTag(tag);
    if (!parsed) continue;
    if (parsed.scope === "tenant" && parsed.tenantId !== tenantId.toLowerCase()) continue;
    if (!tags.includes(tag)) tags.push(tag);
  }
  return tags;
}

function errorCode(json: unknown): string | undefined {
  if (typeof json === "object" && json !== null && "code" in json) {
    const code = (json as { code: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

/**
 * Cliente de la API del servidor del sitio. Es el unico lugar que hace `fetch` a la API (proxy firmado):
 *  - el `tenantId` sale de `TENANT_ID` (entorno del servidor), jamas del navegador, de la URL ni de la query;
 *  - cada request lleva la firma HMAC (`signer`), con timestamp y nonce nuevos;
 *  - cada `fetch` lleva los tags de ISR que le pasa el llamador y un timeout;
 *  - 404 y 410 se propagan como `ApiNotFoundError` / `ApiGoneError` para que la pagina responda 404 / 410.
 */
export function createApiClient(deps: ApiClientDeps) {
  const doFetch = deps.fetchImpl ?? fetch;

  /** Arma, firma y envia el request. Lanza `ApiUnavailableError` si no hubo respuesta (red, timeout, redireccion). */
  async function dispatch(
    path: string,
    options: Omit<ApiRequestOptions, "schema" | "onCacheTags">,
  ): Promise<Response> {
    if (!isSafeApiPath(path)) {
      throw new Error("Ruta de la API invalida");
    }
    assertTags(options.tags, deps.tenantId);

    const method = options.method ?? "GET";
    const body = options.body === undefined ? "" : JSON.stringify(options.body);
    const url = `${API_PREFIX}${path}${buildQuery(options.query)}`;
    const authHeaders = deps.signer.sign({
      method,
      url,
      body,
      clientIp: options.visitor?.clientIp,
      userAgent: options.visitor?.userAgent,
    });

    const next: { tags?: string[]; revalidate?: number | false } = {};
    if (options.tags) next.tags = [...options.tags];
    if (options.revalidate !== undefined) next.revalidate = options.revalidate;

    let res: Response;
    try {
      res = await doFetch(`${deps.apiUrl}${url}`, {
        method,
        headers: {
          Accept: "application/json",
          ...(body ? { "Content-Type": "application/json" } : {}),
          ...authHeaders,
        },
        ...(body ? { body } : {}),
        // Una redireccion de la API no se sigue: reenviaria los headers firmados a otro destino.
        redirect: "error",
        ...(options.noStore ? { cache: "no-store" as const } : {}),
        signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
        next,
      } as RequestInit);
    } catch {
      throw new ApiUnavailableError();
    }
    return res;
  }

  async function apiFetch<S extends z.ZodType | undefined = undefined>(
    path: string,
    options: ApiRequestOptions<S> = {},
  ): Promise<Output<S>> {
    const res = await dispatch(path, options);

    if (res.status === 404)
      throw new ApiNotFoundError(
        errorCode(await readJson(res)),
        readCacheTags(res.headers, deps.tenantId),
      );
    if (res.status === 410)
      throw new ApiGoneError(
        errorCode(await readJson(res)),
        readCacheTags(res.headers, deps.tenantId),
      );
    if (res.status === 401 || res.status === 403) throw new ApiUnauthorizedError(res.status);
    if (res.status === 429 || res.status >= 500) throw new ApiUnavailableError(res.status);
    if (!res.ok) throw new ApiError("client_error", res.status, errorCode(await readJson(res)));

    const json = await readJson(res);
    options.onCacheTags?.(readCacheTags(res.headers, deps.tenantId));
    if (
      typeof json !== "object" ||
      json === null ||
      (json as { status?: unknown }).status !== "success"
    ) {
      throw new ApiContractError(res.status);
    }
    const data = (json as { data?: unknown }).data;
    if (!options.schema) return data as Output<S>;
    const parsed = options.schema.safeParse(data);
    if (!parsed.success) throw new ApiContractError(res.status);
    return parsed.data as Output<S>;
  }

  /**
   * Envio de un formulario o de un evento (`POST` que no devuelve un DTO): NO lanza por el estado HTTP, lo
   * devuelve para que el llamador decida (`contactFormStateFromOutcome` de shared). Solo cuenta lo que la
   * pantalla necesita: el estado, el `Retry-After` de un 429 y los errores por campo de un 400/422. Una falla de
   * red o un timeout es `network_error`. Nunca incluye la firma, el cuerpo enviado ni el mensaje de la API.
   */
  async function send(path: string, options: ApiRequestOptions): Promise<ContactFormOutcome> {
    let res: Response;
    try {
      res = await dispatch(path, options);
    } catch (error) {
      if (error instanceof ApiUnavailableError) return { kind: "network_error" };
      throw error;
    }
    const httpStatus = res.status;
    if (httpStatus === 429) {
      const seconds = Number(res.headers.get("retry-after"));
      await res.body?.cancel().catch(() => undefined);
      return Number.isFinite(seconds) && seconds > 0
        ? { kind: "response", httpStatus, retryAfterSeconds: Math.ceil(seconds) }
        : { kind: "response", httpStatus };
    }
    if (httpStatus === 400 || httpStatus === 422) {
      const json = await readJson(res);
      const errors = FieldErrorSchema.array().safeParse(
        typeof json === "object" && json !== null ? (json as { errors?: unknown }).errors : [],
      );
      return {
        kind: "response",
        httpStatus,
        ...(errors.success ? { fieldErrors: errors.data } : {}),
      };
    }
    await res.body?.cancel().catch(() => undefined);
    return { kind: "response", httpStatus };
  }

  return Object.assign(apiFetch, { send });
}

export type ApiFetch = ReturnType<typeof createApiClient>;
let defaultClient: ApiFetch | undefined;

function getDefaultClient(): ApiFetch {
  if (!defaultClient) {
    const env = getServerEnv();
    defaultClient = createApiClient({
      apiUrl: env.API_URL,
      tenantId: env.TENANT_ID,
      signer: createHmacSigner({ tenantId: env.TENANT_ID, siteApiKey: env.SITE_API_KEY }),
    });
  }
  return defaultClient;
}

/** Cliente por defecto, armado perezosamente con el entorno del servidor (el build no necesita secretos). */
export const apiFetch: ApiFetch = Object.assign(
  ((path, options) => getDefaultClient()(path, options)) as ApiFetch,
  {
    send: (path: string, options: ApiRequestOptions) => getDefaultClient().send(path, options),
  },
);

/** Envio firmado de un formulario o evento (ver `send`): lo usan `/api/leads` y `/api/e`. */
export const apiSend = (path: string, options: ApiRequestOptions): Promise<ContactFormOutcome> =>
  apiFetch.send(path, options);
