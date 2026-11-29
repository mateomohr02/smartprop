import {
  RevalidateResponseSchema,
  buildRevalidationTags,
  buildSiteRevalidationTags,
  cacheTags,
} from "@smartprop/shared/site";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_REVALIDATE_FOLLOW_UP_MS } from "@/config/env";
import { IdempotencyStore, handleRevalidate, secretsMatch } from "./handle-revalidate";

const TENANT = "3f1c9a52-8d7e-4b1a-9c2d-5e6f7a8b9c0d";
const OTHER = "7a0d1c3e-2b4f-4a6c-8e9d-0f1a2b3c4d5e";
const LISTING = "11111111-2222-4333-8444-555555555555";
const SECRET = "s".repeat(48);

function setup(
  env: { TENANT_ID: string; REVALIDATE_SECRET: string } | Error = {
    TENANT_ID: TENANT,
    REVALIDATE_SECRET: SECRET,
  },
) {
  const revalidateTag = vi.fn();
  let clock = 1_000_000;
  const idempotency = new IdempotencyStore(() => clock);
  const deps = {
    getEnv: () => {
      if (env instanceof Error) throw env;
      return env;
    },
    revalidateTag,
    idempotency,
  };
  return { deps, revalidateTag, advance: (ms: number) => (clock += ms) };
}

function post(
  tags: unknown,
  headers: Record<string, string | null> = {},
  rawBody?: string,
): Request {
  const all: Record<string, string | null> = {
    authorization: `Bearer ${SECRET}`,
    "idempotency-key": "job-1:attempt-1",
    "content-type": "application/json",
    ...headers,
  };
  const h = new Headers();
  for (const [k, v] of Object.entries(all)) if (v !== null) h.set(k, v);
  return new Request("https://sitio.example/api/revalidate", {
    method: "POST",
    headers: h,
    body: rawBody ?? JSON.stringify({ tags }),
  });
}

const bodyOf = async (res: Response) => (await res.json()) as Record<string, unknown>;

describe("autenticacion", () => {
  it("sin Authorization: 401 y no invalida nada", async () => {
    const { deps, revalidateTag } = setup();
    const res = await handleRevalidate(
      post([cacheTags.tenant(TENANT, "site")], { authorization: null }),
      deps,
    );
    expect(res.status).toBe(401);
    expect(await bodyOf(res)).toEqual({
      status: "fail",
      message: "No autorizado",
      code: "UNAUTHORIZED",
    });
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it.each([
    ["secreto incorrecto", `Bearer ${"x".repeat(48)}`],
    ["secreto casi correcto", `Bearer ${SECRET.slice(0, -1)}x`],
    ["esquema distinto", `Basic ${SECRET}`],
    ["token vacio", "Bearer "],
    ["con espacios extra", `Bearer ${SECRET} extra`],
  ])("%s: 401 y no invalida nada", async (_name, authorization) => {
    const { deps, revalidateTag } = setup();
    const res = await handleRevalidate(
      post([cacheTags.tenant(TENANT, "site")], { authorization }),
      deps,
    );
    expect(res.status).toBe(401);
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it("se autentica ANTES de validar el cuerpo: un cuerpo roto sin secreto es 401, no 400", async () => {
    const { deps } = setup();
    const res = await handleRevalidate(post(null, { authorization: null }, "{no-json"), deps);
    expect(res.status).toBe(401);
  });

  it("el 401 no revela el motivo ni refleja el token recibido", async () => {
    const { deps } = setup();
    const attempt = `Bearer intento-${"z".repeat(40)}`;
    const res = await handleRevalidate(post([], { authorization: attempt }), deps);
    const text = JSON.stringify(await bodyOf(res));
    expect(text).not.toContain("intento");
    expect(text).not.toContain(SECRET);
    expect(res.headers.get("www-authenticate")).toBe("Bearer");
  });

  it("sin REVALIDATE_SECRET configurado falla cerrado con 500 generico", async () => {
    const { deps, revalidateTag } = setup(new Error(`falta REVALIDATE_SECRET ${SECRET}`));
    const res = await handleRevalidate(post([cacheTags.tenant(TENANT, "site")]), deps);
    expect(res.status).toBe(500);
    expect(JSON.stringify(await bodyOf(res))).not.toContain(SECRET);
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it("sin Bearer es 401 aunque falte la configuracion (un anonimo no ve el 500)", async () => {
    const { deps, revalidateTag } = setup(new Error("falta REVALIDATE_SECRET"));
    for (const authorization of [null, "Basic x", "Bearer "]) {
      const res = await handleRevalidate(
        post([cacheTags.tenant(TENANT, "site")], { authorization }),
        deps,
      );
      expect(res.status).toBe(401);
    }
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it("corta un cuerpo que excede el tope aunque no declare Content-Length (stream)", async () => {
    const { deps, revalidateTag } = setup();
    const chunk = new TextEncoder().encode("x".repeat(8_000));
    const body = new ReadableStream({
      pull(controller) {
        controller.enqueue(chunk);
      },
    });
    const request = new Request("https://sitio.example/api/revalidate", {
      method: "POST",
      headers: { authorization: `Bearer ${SECRET}`, "idempotency-key": "k1" },
      body,
      duplex: "half",
    } as RequestInit);
    const res = await handleRevalidate(request, deps);
    expect(res.status).toBe(400);
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it("secretsMatch compara por contenido, no por largo ni por prefijo", () => {
    expect(secretsMatch(SECRET, SECRET)).toBe(true);
    expect(secretsMatch(SECRET.slice(0, -1), SECRET)).toBe(false);
    expect(secretsMatch(`${SECRET}x`, SECRET)).toBe(false);
    expect(secretsMatch("", SECRET)).toBe(false);
  });
});

describe("validacion del pedido", () => {
  it("sin Idempotency-Key: 400", async () => {
    const { deps, revalidateTag } = setup();
    const res = await handleRevalidate(
      post([cacheTags.tenant(TENANT, "site")], { "idempotency-key": null }),
      deps,
    );
    expect(res.status).toBe(400);
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it("Idempotency-Key con espacios o demasiado larga: 400", async () => {
    const { deps } = setup();
    for (const key of ["con espacio", "a".repeat(201)]) {
      const res = await handleRevalidate(
        post([cacheTags.tenant(TENANT, "site")], { "idempotency-key": key }),
        deps,
      );
      expect(res.status).toBe(400);
    }
  });

  it.each([
    ["cuerpo que no es JSON", undefined, "{no-json"],
    ["sin tags", [], undefined],
    ["tags que no es array", "tenant", undefined],
    ["un tag desconocido", ["tenant:" + TENANT + ":properties"], undefined],
    ["un tag con basura", ["cualquier-cosa"], undefined],
    [
      "mas de 50 tags",
      Array.from(
        { length: 51 },
        (_, i) => `listing:00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      ),
      undefined,
    ],
    ["cuerpo enorme", undefined, JSON.stringify({ tags: ["x".repeat(20_000)] })],
  ])("%s: 400 y no invalida nada", async (_name, tags, raw) => {
    const { deps, revalidateTag } = setup();
    const res = await handleRevalidate(post(tags, {}, raw), deps);
    expect(res.status).toBe(400);
    expect((await bodyOf(res)).code).toBe("VALIDATION_ERROR");
    expect(revalidateTag).not.toHaveBeenCalled();
  });
});

describe("tags de otro tenant", () => {
  it("rechaza el pedido ENTERO si algun tag es de otro tenant (no invalida ni los propios)", async () => {
    const { deps, revalidateTag } = setup();
    const res = await handleRevalidate(
      post([cacheTags.tenant(TENANT, "site"), cacheTags.tenant(OTHER, "listings")]),
      deps,
    );
    expect(res.status).toBe(400);
    expect(JSON.stringify(await bodyOf(res))).not.toContain(OTHER);
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it("compara sin importar mayusculas", async () => {
    const { deps, revalidateTag } = setup();
    const res = await handleRevalidate(post([`tenant:${TENANT.toUpperCase()}:site`]), deps);
    expect(res.status).toBe(200);
    expect(revalidateTag).toHaveBeenCalledWith(`tenant:${TENANT}:site`, { expire: 0 });
  });

  it("un tag listing:<id> es valido (la publicacion se identifica por su id)", async () => {
    const { deps, revalidateTag } = setup();
    const res = await handleRevalidate(post([cacheTags.listing(LISTING)]), deps);
    expect(res.status).toBe(200);
    expect(revalidateTag).toHaveBeenCalledWith(`listing:${LISTING}`, { expire: 0 });
  });
});

describe("invalidacion", () => {
  it("invalida cada tag unico con expire 0 y responde el contrato", async () => {
    const { deps, revalidateTag } = setup();
    const tags = buildRevalidationTags(TENANT, [LISTING, LISTING]);
    const res = await handleRevalidate(post([...tags, tags[0]]), deps);
    expect(res.status).toBe(200);
    const body = await bodyOf(res);
    expect(RevalidateResponseSchema.safeParse(body).success).toBe(true);
    expect(body.data).toEqual({ revalidated: 4 });
    expect(revalidateTag).toHaveBeenCalledTimes(4);
    for (const tag of tags) expect(revalidateTag).toHaveBeenCalledWith(tag, { expire: 0 });
  });

  it("acepta los tags de publicar la configuracion del sitio (L07)", async () => {
    const { deps, revalidateTag } = setup();
    const res = await handleRevalidate(post(buildSiteRevalidationTags(TENANT)), deps);
    expect(res.status).toBe(200);
    expect(revalidateTag).toHaveBeenCalledWith(`tenant:${TENANT}:site`, { expire: 0 });
  });

  it("la respuesta no se cachea", async () => {
    const { deps } = setup();
    const res = await handleRevalidate(post([cacheTags.tenant(TENANT, "site")]), deps);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});

describe("idempotencia", () => {
  const tags = [cacheTags.tenant(TENANT, "site"), cacheTags.tenant(TENANT, "listings")];

  it("repetir la misma clave con los mismos tags es 200 y no vuelve a invalidar", async () => {
    const { deps, revalidateTag } = setup();
    const first = await handleRevalidate(post(tags), deps);
    const second = await handleRevalidate(post([...tags].reverse()), deps);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(await bodyOf(second)).toEqual(await bodyOf(first));
    expect(revalidateTag).toHaveBeenCalledTimes(2);
  });

  it("la misma clave con otros tags SI invalida (no se usa para saltear un pedido distinto)", async () => {
    const { deps, revalidateTag } = setup();
    await handleRevalidate(post(tags), deps);
    await handleRevalidate(post([cacheTags.tenant(TENANT, "sitemap")]), deps);
    expect(revalidateTag).toHaveBeenCalledTimes(3);
  });

  it("otra clave con los mismos tags invalida de nuevo", async () => {
    const { deps, revalidateTag } = setup();
    await handleRevalidate(post(tags), deps);
    await handleRevalidate(post(tags, { "idempotency-key": "job-2" }), deps);
    expect(revalidateTag).toHaveBeenCalledTimes(4);
  });

  it("pasado el plazo la clave se olvida", async () => {
    const { deps, revalidateTag, advance } = setup();
    await handleRevalidate(post(tags), deps);
    advance(16 * 60_000);
    await handleRevalidate(post(tags), deps);
    expect(revalidateTag).toHaveBeenCalledTimes(4);
  });

  it("un pedido rechazado no consume la clave", async () => {
    const { deps, revalidateTag } = setup();
    await handleRevalidate(post([cacheTags.tenant(OTHER, "site")]), deps);
    const ok = await handleRevalidate(post(tags), deps);
    expect(ok.status).toBe(200);
    expect(revalidateTag).toHaveBeenCalledTimes(2);
  });

  it("el almacen tiene tope de entradas", () => {
    const store = new IdempotencyStore(() => 0, 1000, 2);
    store.remember("a", "f", 1);
    store.remember("b", "f", 1);
    store.remember("c", "f", 1);
    expect(store.lookup("a", "f")).toBeNull();
    expect(store.lookup("c", "f")).toBe(1);
  });
});

describe("segunda invalidacion diferida (render de ISR en curso durante la primera)", () => {
  const tags = [cacheTags.tenant(TENANT, "listings"), cacheTags.tenant(TENANT, "site")];

  function withFollowUp(followUpMs?: number) {
    const base = setup();
    const scheduled: Array<() => Promise<void>> = [];
    const sleep = vi.fn().mockResolvedValue(undefined);
    const deps = {
      ...base.deps,
      getEnv: () => ({
        TENANT_ID: TENANT,
        REVALIDATE_SECRET: SECRET,
        ...(followUpMs === undefined ? {} : { REVALIDATE_FOLLOW_UP_MS: followUpMs }),
      }),
      after: (task: () => Promise<void>) => void scheduled.push(task),
      sleep,
    };
    return { ...base, deps, scheduled, sleep };
  }

  it("invalida al responder y de nuevo, con los mismos tags, cuando pasa la espera", async () => {
    const { deps, revalidateTag, scheduled, sleep } = withFollowUp(15_000);
    const res = await handleRevalidate(post(tags), deps);
    expect(res.status).toBe(200);
    expect(revalidateTag).toHaveBeenCalledTimes(2);
    expect(scheduled).toHaveLength(1);
    expect(sleep).not.toHaveBeenCalled();

    await scheduled[0]?.();
    expect(sleep).toHaveBeenCalledWith(15_000);
    expect(revalidateTag).toHaveBeenCalledTimes(4);
    expect(revalidateTag.mock.calls.slice(2).map(([tag]) => tag)).toEqual(
      revalidateTag.mock.calls.slice(0, 2).map(([tag]) => tag),
    );
    for (const [, profile] of revalidateTag.mock.calls) expect(profile).toEqual({ expire: 0 });
  });

  it("sin la variable usa la espera por defecto", async () => {
    const { deps, scheduled, sleep } = withFollowUp();
    await handleRevalidate(post(tags), deps);
    await scheduled[0]?.();
    expect(sleep).toHaveBeenCalledWith(DEFAULT_REVALIDATE_FOLLOW_UP_MS);
  });

  it("con espera 0 no hay segunda invalidacion", async () => {
    const { deps, scheduled } = withFollowUp(0);
    await handleRevalidate(post(tags), deps);
    expect(scheduled).toHaveLength(0);
  });

  it("sin `after` (otro entorno) responde igual y no programa nada", async () => {
    const { deps, revalidateTag } = withFollowUp(15_000);
    const { after: _after, ...withoutAfter } = deps;
    expect((await handleRevalidate(post(tags), withoutAfter)).status).toBe(200);
    expect(revalidateTag).toHaveBeenCalledTimes(2);
  });

  it("una repeticion de la misma clave no programa otra segunda invalidacion", async () => {
    const { deps, scheduled } = withFollowUp(15_000);
    await handleRevalidate(post(tags), deps);
    await handleRevalidate(post(tags), deps);
    expect(scheduled).toHaveLength(1);
  });

  it("un pedido rechazado (sin Bearer o con tags de otro tenant) no programa nada", async () => {
    const { deps, scheduled } = withFollowUp(15_000);
    await handleRevalidate(post(tags, { authorization: null }), deps);
    await handleRevalidate(post([cacheTags.tenant(OTHER, "site")]), deps);
    expect(scheduled).toHaveLength(0);
  });
});
