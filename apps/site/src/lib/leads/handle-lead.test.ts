import type { ContactFormOutcome } from "@smartprop/shared/leads";
import { describe, expect, it } from "vitest";
import type { VisitorConfig } from "@/lib/visitor/request-info";
import { handleLead, type LeadHandlerDeps } from "./handle-lead";

const LISTING = "3f1c9a52-8d7e-4b1a-9c2d-5e6f7a8b9c0d";
const CONFIG: VisitorConfig = {
  clientIpHeader: "x-vercel-forwarded-for",
  cfOriginSecret: undefined,
};

const VALID = {
  name: "Maria Gomez",
  email: "maria@example.com",
  phone: "",
  message: "Hola, me interesa esta propiedad.",
  listingId: LISTING,
  locale: "es",
  consent: true,
  consentTextVersion: 3,
  website: "",
  turnstileToken: "XXXX.DUMMY.TOKEN.XXXX",
};

interface Call {
  path: string;
  body: Record<string, unknown>;
  visitor: { clientIp: string; userAgent?: string | undefined };
}

function setup(outcome: ContactFormOutcome = { kind: "response", httpStatus: 201 }) {
  const calls: Call[] = [];
  const deps: LeadHandlerDeps = {
    visitor: () => CONFIG,
    send: (path, options) => {
      calls.push({ path, body: options.body as Record<string, unknown>, visitor: options.visitor });
      return Promise.resolve(outcome);
    },
  };
  return { calls, deps };
}

function post(body: unknown, headers: Record<string, string> = {}) {
  return new Request("https://inmo.example/api/leads", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-vercel-forwarded-for": "203.0.113.7",
      "user-agent": "Mozilla/5.0 Test",
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const stateOf = async (res: Response) =>
  ((await res.json()) as { state: Record<string, unknown> }).state;

describe("handleLead: reenvio firmado a POST /public/leads", () => {
  it("201 → exito 200; envia a la API la IP y el user-agent del request real", async () => {
    const { calls, deps } = setup();
    const res = await handleLead(post(VALID), deps);
    expect(res.status).toBe(200);
    expect(await stateOf(res)).toEqual({ status: "success" });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.path).toBe("/public/leads");
    expect(calls[0]!.visitor).toEqual({ clientIp: "203.0.113.7", userAgent: "Mozilla/5.0 Test" });
    expect(calls[0]!.body).toMatchObject({
      name: "Maria Gomez",
      email: "maria@example.com",
      listingId: LISTING,
      consent: true,
      consentTextVersion: 3,
      turnstileToken: "XXXX.DUMMY.TOKEN.XXXX",
    });
  });

  it("200 simulado de la API tambien es exito (el visitante no distingue)", async () => {
    const { deps } = setup({ kind: "response", httpStatus: 200 });
    const res = await handleLead(post(VALID), deps);
    expect(res.status).toBe(200);
    expect(await stateOf(res)).toEqual({ status: "success" });
  });

  it("el tenantId del navegador se descarta: nunca llega a la API", async () => {
    const { calls, deps } = setup();
    await handleLead(post({ ...VALID, tenantId: "otro-tenant", tenant: "x" }), deps);
    expect(JSON.stringify(calls[0]!.body)).not.toMatch(/tenant/i);
  });

  it("la IP del cuerpo o de x-forwarded-for no cuenta: solo la cabecera de la plataforma", async () => {
    const { calls, deps } = setup();
    await handleLead(
      post({ ...VALID, clientIp: "6.6.6.6", ip: "6.6.6.6" }, { "x-forwarded-for": "6.6.6.6" }),
      deps,
    );
    expect(calls[0]!.visitor.clientIp).toBe("203.0.113.7");
    expect(JSON.stringify(calls[0]!.body)).not.toContain("6.6.6.6");
  });

  it("modo local de la demo: sin cabecera de IP se envia con el reemplazo; con la de la plataforma, esa gana; invalida no se reemplaza", async () => {
    const local = setup();
    local.deps.fallbackClientIp = () => "127.0.0.1";
    const bare = (headers: Record<string, string> = {}) =>
      new Request("https://inmo.example/api/leads", {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(VALID),
      });
    expect((await handleLead(bare(), local.deps)).status).toBe(200);
    expect(
      (await handleLead(bare({ "x-vercel-forwarded-for": "203.0.113.7" }), local.deps)).status,
    ).toBe(200);
    const invalid = await handleLead(
      bare({ "x-vercel-forwarded-for": "1.1.1.1, 2.2.2.2" }),
      local.deps,
    );
    expect(invalid.status).toBe(503);
    expect(local.calls.map((c) => c.visitor.clientIp)).toEqual(["127.0.0.1", "203.0.113.7"]);
  });

  it("produccion y Vercel (sin reemplazo): sin IP sigue siendo 503 y no se envia nada", async () => {
    const { calls, deps } = setup();
    deps.fallbackClientIp = () => undefined;
    const res = await handleLead(
      new Request("https://inmo.example/api/leads", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(VALID),
      }),
      deps,
    );
    expect(res.status).toBe(503);
    expect(calls).toHaveLength(0);
  });

  it("sin IP del visitante no se envia nada y el estado es 'unavailable' (WhatsApp)", async () => {
    const { calls, deps } = setup();
    const res = await handleLead(
      new Request("https://inmo.example/api/leads", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(VALID),
      }),
      deps,
    );
    expect(res.status).toBe(503);
    expect(await stateOf(res)).toEqual({ status: "error", reason: "unavailable" });
    expect(calls).toHaveLength(0);
  });

  it("atribucion valida se reenvia; una invalida se descarta sin frenar la consulta", async () => {
    const ok = setup();
    await handleLead(
      post({ ...VALID, attribution: { utm: { source: "instagram", medium: "social" } } }),
      ok.deps,
    );
    expect(ok.calls[0]!.body.attribution).toEqual({
      utm: { source: "instagram", medium: "social" },
    });

    const bad = setup();
    const res = await handleLead(
      post({ ...VALID, attribution: { utm: { source: "x".repeat(300) }, extra: 1 } }),
      bad.deps,
    );
    expect(res.status).toBe(200);
    expect(bad.calls[0]!.body.attribution).toBeUndefined();
  });
});

describe("handleLead: honeypot", () => {
  it("con el honeypot lleno reenvia SOLO el honeypot (la API simula el exito); ningun dato personal", async () => {
    const { calls, deps } = setup({ kind: "response", httpStatus: 200 });
    const res = await handleLead(post({ ...VALID, website: "http://spam.example" }), deps);
    expect(res.status).toBe(200);
    expect(await stateOf(res)).toEqual({ status: "success" });
    expect(calls[0]!.body).toEqual({ website: "http://spam.example" });
  });

  it("acota el largo del honeypot", async () => {
    const { calls, deps } = setup();
    await handleLead(post({ ...VALID, website: "a".repeat(5000) }), deps);
    expect((calls[0]!.body.website as string).length).toBe(200);
  });
});

describe("handleLead: validacion con el schema compartido (no llama a la API)", () => {
  it.each([
    ["sin nombre", { name: "" }, "name"],
    ["sin email ni telefono", { email: "", phone: "" }, "email"],
    ["email invalido", { email: "no-es-email" }, "email"],
    ["sin consentimiento", { consent: false }, "consent"],
    ["sin token de Turnstile", { turnstileToken: "" }, "turnstileToken"],
    ["version de consentimiento invalida", { consentTextVersion: 0 }, "consentTextVersion"],
  ])("%s → 422 con el campo", async (_name, patch, field) => {
    const { calls, deps } = setup();
    const res = await handleLead(post({ ...VALID, ...patch }), deps);
    expect(res.status).toBe(422);
    const state = await stateOf(res);
    expect(state.status).toBe("error");
    expect(state.reason).toBe("validation");
    expect((state.fieldErrors as Array<{ field: string }>).map((e) => e.field)).toContain(field);
    expect(calls).toHaveLength(0);
  });

  it("JSON roto, no objeto o demasiado grande → 422 sin llamar a la API", async () => {
    const { calls, deps } = setup();
    expect((await handleLead(post("{no json"), deps)).status).toBe(422);
    expect((await handleLead(post("[1,2]"), deps)).status).toBe(422);
    expect((await handleLead(post({ ...VALID, message: "a".repeat(40_000) }), deps)).status).toBe(
      422,
    );
    expect(calls).toHaveLength(0);
  });

  it("un pedido de otro origen se rechaza sin llamar a la API", async () => {
    const { calls, deps } = setup();
    const res = await handleLead(post(VALID, { "sec-fetch-site": "cross-site" }), deps);
    expect(res.status).toBe(403);
    expect(calls).toHaveLength(0);
  });
});

describe("handleLead: resultados de la API", () => {
  it("429 → 'rate_limited' (estado visible 'limitado') con Retry-After", async () => {
    const { deps } = setup({ kind: "response", httpStatus: 429, retryAfterSeconds: 120 });
    const res = await handleLead(post(VALID), deps);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("120");
    expect(await stateOf(res)).toEqual({ status: "rate_limited", retryAfterSeconds: 120 });
  });

  it("429 sin Retry-After → limitado sin segundos y sin cabecera", async () => {
    const { deps } = setup({ kind: "response", httpStatus: 429 });
    const res = await handleLead(post(VALID), deps);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBeNull();
    expect(await stateOf(res)).toEqual({ status: "rate_limited", retryAfterSeconds: null });
  });

  it("un Retry-After desmedido se acota a una hora", async () => {
    const { deps } = setup({ kind: "response", httpStatus: 429, retryAfterSeconds: 9_999_999 });
    const res = await handleLead(post(VALID), deps);
    expect(res.headers.get("retry-after")).toBe("3600");
  });

  it("422 de la API (p. ej. otra version del texto de privacidad) → errores por campo", async () => {
    const { deps } = setup({
      kind: "response",
      httpStatus: 422,
      fieldErrors: [{ field: "consentTextVersion", message: "versión vigente: 4" }],
    });
    const res = await handleLead(post(VALID), deps);
    expect(res.status).toBe(422);
    expect(await stateOf(res)).toEqual({
      status: "error",
      reason: "validation",
      fieldErrors: [{ field: "consentTextVersion", message: "versión vigente: 4" }],
    });
  });

  it.each([503, 500, 401, 404])(
    "HTTP %i de la API → 'unavailable' (fallback de WhatsApp)",
    async (httpStatus) => {
      const { deps } = setup({ kind: "response", httpStatus });
      const res = await handleLead(post(VALID), deps);
      expect(res.status).toBe(503);
      expect(await stateOf(res)).toEqual({ status: "error", reason: "unavailable" });
    },
  );

  it("red caida → 'unavailable'", async () => {
    const { deps } = setup({ kind: "network_error" });
    const res = await handleLead(post(VALID), deps);
    expect(res.status).toBe(503);
    expect(await stateOf(res)).toEqual({ status: "error", reason: "unavailable" });
  });
});
