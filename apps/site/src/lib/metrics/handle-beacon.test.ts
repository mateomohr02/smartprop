import { describe, expect, it } from "vitest";
import type { VisitorConfig } from "@/lib/visitor/request-info";
import { handleBeacon, handleSearchBeacon, type BeaconHandlerDeps } from "./handle-beacon";

const LISTING = "3f1c9a52-8d7e-4b1a-9c2d-5e6f7a8b9c0d";
const CONFIG: VisitorConfig = {
  clientIpHeader: "x-vercel-forwarded-for",
  cfOriginSecret: undefined,
};
const EVENT = { type: "page_view", pageType: "home", locale: "es", signals: {} };

interface Call {
  path: string;
  body: Record<string, unknown>;
  visitor: { clientIp: string; userAgent?: string | undefined };
}

function setup(options: { enabled?: boolean; failSend?: boolean } = {}) {
  const calls: Call[] = [];
  const pending: Array<Promise<unknown>> = [];
  const deps: BeaconHandlerDeps = {
    enabled: () => options.enabled ?? true,
    visitor: () => CONFIG,
    send: (path, o) => {
      calls.push({ path, body: o.body as Record<string, unknown>, visitor: o.visitor });
      return options.failSend ? Promise.reject(new Error("api caida")) : Promise.resolve();
    },
    defer: (task) => {
      pending.push(task());
    },
  };
  return { calls, deps, settle: () => Promise.all(pending) };
}

function post(
  body: unknown,
  headers: Record<string, string> = {},
  url = "https://inmo.example/api/e",
) {
  return new Request(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-vercel-forwarded-for": "203.0.113.7",
      "user-agent": "Mozilla/5.0 Real Visitor",
      "x-vercel-ip-country": "AR",
      "x-vercel-ip-country-region": "X",
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("handleBeacon: /api/e", () => {
  it("valido → 204 y reenvia IngestRequest firmado con la IP, el user-agent y el pais del request real", async () => {
    const { calls, deps, settle } = setup();
    const res = await handleBeacon(post({ events: [EVENT] }), deps);
    expect(res.status).toBe(204);
    expect(res.body).toBeNull();
    expect(res.headers.get("set-cookie")).toBeNull();
    await settle();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.path).toBe("/public/events");
    expect(calls[0]!.visitor).toEqual({ clientIp: "203.0.113.7" });
    expect(calls[0]!.body).toEqual({
      events: [EVENT],
      context: { userAgent: "Mozilla/5.0 Real Visitor", country: "AR", region: "X" },
    });
  });

  it("el navegador no puede declarar user-agent, IP ni pais: lo del cuerpo se rechaza y nada se reenvia", async () => {
    const { calls, deps, settle } = setup();
    for (const extra of [
      { context: { userAgent: "Googlebot", country: "US" } },
      { userAgent: "Googlebot" },
      { clientIp: "6.6.6.6" },
      { tenantId: "otro" },
    ]) {
      const res = await handleBeacon(post({ events: [EVENT], ...extra }), deps);
      expect(res.status).toBe(204);
    }
    await settle();
    expect(calls).toHaveLength(0);
  });

  it("un evento con campos extra (IP, email, URL) invalida el lote: el schema es estricto", async () => {
    const { calls, deps, settle } = setup();
    await handleBeacon(post({ events: [{ ...EVENT, ip: "6.6.6.6" }] }), deps);
    await handleBeacon(post({ events: [{ ...EVENT, url: "https://x.example/?a=1" }] }), deps);
    await settle();
    expect(calls).toHaveLength(0);
  });

  it("la IP sale de la cabecera de la plataforma, no de x-forwarded-for ni del cuerpo", async () => {
    const { calls, deps, settle } = setup();
    await handleBeacon(post({ events: [EVENT] }, { "x-forwarded-for": "6.6.6.6" }), deps);
    await settle();
    expect(calls[0]!.visitor.clientIp).toBe("203.0.113.7");
  });

  it("sin cabecera de IP y sin reemplazo: se descarta; con el reemplazo local se reenvia con esa IP", async () => {
    const strict = setup();
    const bare = { "x-vercel-forwarded-for": "" };
    await handleBeacon(post({ events: [EVENT] }, bare), strict.deps);
    await strict.settle();
    expect(strict.calls).toHaveLength(0);

    const local = setup();
    local.deps.fallbackClientIp = () => "127.0.0.1";
    await handleBeacon(post({ events: [EVENT] }, bare), local.deps);
    await handleBeacon(post({ events: [EVENT] }), local.deps);
    await local.settle();
    // El reemplazo solo cubre la ausencia: si la plataforma manda la IP, gana la de la plataforma.
    expect(local.calls.map((c) => c.visitor.clientIp)).toEqual(["127.0.0.1", "203.0.113.7"]);
  });

  it("acepta hasta 20 eventos por lote y descarta 21", async () => {
    const { calls, deps, settle } = setup();
    await handleBeacon(post({ events: Array.from({ length: 20 }, () => EVENT) }), deps);
    await handleBeacon(post({ events: Array.from({ length: 21 }, () => EVENT) }), deps);
    await settle();
    expect(calls).toHaveLength(1);
    expect((calls[0]!.body.events as unknown[]).length).toBe(20);
  });

  it("eventos del contrato: section_view con seccion, property_view con publicacion, click con publicacion", async () => {
    const { calls, deps, settle } = setup();
    const events = [
      { type: "section_view", pageType: "home", locale: "es", section: "hero" },
      { type: "property_view", pageType: "property_detail", locale: "es", listingId: LISTING },
      { type: "whatsapp_click", pageType: "property_detail", locale: "es", listingId: LISTING },
      { type: "lead_submit", pageType: "property_detail", locale: "es", listingId: LISTING },
    ];
    await handleBeacon(post({ events }), deps);
    await settle();
    expect((calls[0]!.body.events as unknown[]).length).toBe(4);
  });

  it("property_view sin publicacion o un tipo que no existe no se reenvia", async () => {
    const { calls, deps, settle } = setup();
    await handleBeacon(post({ events: [{ ...EVENT, type: "property_view" }] }), deps);
    await handleBeacon(post({ events: [{ ...EVENT, type: "search" }] }), deps);
    await settle();
    expect(calls).toHaveLength(0);
  });

  it("fuera de produccion o en modo borrador → 204 y no llama a la API", async () => {
    const { calls, deps, settle } = setup({ enabled: false });
    const res = await handleBeacon(post({ events: [EVENT] }), deps);
    expect(res.status).toBe(204);
    await settle();
    expect(calls).toHaveLength(0);
  });

  it("sin IP o sin user-agent del request no se reenvia (no se puede firmar al visitante)", async () => {
    const { calls, deps, settle } = setup();
    await handleBeacon(post({ events: [EVENT] }, { "x-vercel-forwarded-for": "" }), deps);
    await handleBeacon(post({ events: [EVENT] }, { "user-agent": "" }), deps);
    await settle();
    expect(calls).toHaveLength(0);
  });

  it("JSON roto, cuerpo vacio o demasiado grande → 204 sin reenviar", async () => {
    const { calls, deps, settle } = setup();
    for (const body of [
      "{roto",
      "",
      "null",
      JSON.stringify({ events: [], pad: "a".repeat(20_000) }),
    ]) {
      expect((await handleBeacon(post(body), deps)).status).toBe(204);
    }
    await settle();
    expect(calls).toHaveLength(0);
  });

  it("un pedido de otro origen se descarta", async () => {
    const { calls, deps, settle } = setup();
    await handleBeacon(post({ events: [EVENT] }, { "sec-fetch-site": "cross-site" }), deps);
    await settle();
    expect(calls).toHaveLength(0);
  });

  it("si la API falla, el beacon igual responde 204 y la falla no sale del sitio", async () => {
    const { deps, settle } = setup({ failSend: true });
    const res = await handleBeacon(post({ events: [EVENT] }), deps);
    expect(res.status).toBe(204);
    await expect(settle()).resolves.toBeDefined();
  });
});

describe("handleSearchBeacon: /api/e/s", () => {
  const SEARCH = {
    locale: "es",
    operation: "sale",
    locality: "crespo",
    currency: "USD",
    priceMin: 5_000_000,
    resultCount: 0,
  };

  it("reenvia la busqueda a /public/searches con la IP y el user-agent del request real", async () => {
    const { calls, deps, settle } = setup();
    const res = await handleSearchBeacon(post(SEARCH, {}, "https://inmo.example/api/e/s"), deps);
    expect(res.status).toBe(204);
    await settle();
    expect(calls[0]!.path).toBe("/public/searches");
    expect(calls[0]!.body).toEqual(SEARCH);
    expect(calls[0]!.visitor).toEqual({
      clientIp: "203.0.113.7",
      userAgent: "Mozilla/5.0 Real Visitor",
    });
  });

  it("rechaza texto libre y filtros fuera del contrato", async () => {
    const { calls, deps, settle } = setup();
    await handleSearchBeacon(post({ ...SEARCH, q: "casa con pileta" }), deps);
    await handleSearchBeacon(post({ ...SEARCH, locality: "Crespo Centro!" }), deps);
    await handleSearchBeacon(
      post({ ...SEARCH, neighborhood: "centro", locality: undefined }),
      deps,
    );
    await settle();
    expect(calls).toHaveLength(0);
  });

  it("fuera de produccion se descarta", async () => {
    const { calls, deps, settle } = setup({ enabled: false });
    await handleSearchBeacon(post(SEARCH), deps);
    await settle();
    expect(calls).toHaveLength(0);
  });
});
