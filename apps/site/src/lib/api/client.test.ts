import { PUBLIC_RESOURCE_TAGS, PublicSiteDtoSchema } from "@smartprop/shared/site";
import { describe, expect, it, vi } from "vitest";
import { createApiClient } from "./client";
import {
  ApiContractError,
  ApiError,
  ApiGoneError,
  ApiNotFoundError,
  ApiUnauthorizedError,
  ApiUnavailableError,
} from "./errors";
import { createHmacSigner, SITE_HEADERS } from "./signer";

const TENANT = "3f1c9a52-8d7e-4b1a-9c2d-5e6f7a8b9c0d";
const OTHER_TENANT = "7a0d1c3e-2b4f-4a6c-8e9d-0f1a2b3c4d5e";
const KEY = "super-secret-key-".repeat(3);

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const ok = (data: unknown) => json({ status: "success", data });

function setup(response: Response | Error) {
  const fetchImpl = vi.fn(async (_url: string, _init: RequestInit) => {
    if (response instanceof Error) throw response;
    return response;
  });
  const apiFetch = createApiClient({
    apiUrl: "https://api.example.com",
    tenantId: TENANT,
    signer: createHmacSigner({
      tenantId: TENANT,
      siteApiKey: KEY,
      now: () => 1_700_000_000_000,
      nonce: () => "abcdefghijklmnop",
    }),
    fetchImpl: fetchImpl as unknown as typeof fetch,
  });
  const lastCall = () => {
    const [url, init] = fetchImpl.mock.calls.at(-1) as [string, RequestInit & { next?: unknown }];
    return { url, init, headers: init.headers as Record<string, string> };
  };
  return { apiFetch, fetchImpl, lastCall };
}

describe("apiFetch: firma y destino", () => {
  it("antepone el prefijo, firma el request y devuelve data", async () => {
    const { apiFetch, lastCall } = setup(ok({ hola: 1 }));
    await expect(apiFetch("/public/site")).resolves.toEqual({ hola: 1 });
    const { url, headers } = lastCall();
    expect(url).toBe("https://api.example.com/api/v1/public/site");
    expect(headers[SITE_HEADERS.tenantId]).toBe(TENANT);
    expect(headers[SITE_HEADERS.timestamp]).toBe("1700000000");
    expect(headers[SITE_HEADERS.signature]).toMatch(/^[0-9a-f]{64}$/);
  });

  it("firma la URL con la query tal cual viaja (claves ordenadas, sin undefined)", async () => {
    const { apiFetch, lastCall } = setup(ok(null));
    await apiFetch("/public/listings", { query: { page: 2, locale: "es", q: undefined } });
    const { url, headers } = lastCall();
    expect(url).toBe("https://api.example.com/api/v1/public/listings?locale=es&page=2");
    // Firma verificable: la misma URL firmada con el mismo reloj/nonce da la misma firma.
    const expected = createHmacSigner({
      tenantId: TENANT,
      siteApiKey: KEY,
      now: () => 1_700_000_000_000,
      nonce: () => "abcdefghijklmnop",
    }).sign({ method: "GET", url: "/api/v1/public/listings?locale=es&page=2", body: "" });
    expect(headers[SITE_HEADERS.signature]).toBe(expected[SITE_HEADERS.signature]);
  });

  it("serializa el cuerpo y lo incluye en lo firmado", async () => {
    const { apiFetch, lastCall } = setup(ok(null));
    await apiFetch("/public/leads", { method: "POST", body: { a: 1 } });
    const { init, headers } = lastCall();
    expect(init.body).toBe('{"a":1}');
    expect(headers["Content-Type"]).toBe("application/json");
    const expected = createHmacSigner({
      tenantId: TENANT,
      siteApiKey: KEY,
      now: () => 1_700_000_000_000,
      nonce: () => "abcdefghijklmnop",
    }).sign({ method: "POST", url: "/api/v1/public/leads", body: '{"a":1}' });
    expect(headers[SITE_HEADERS.signature]).toBe(expected[SITE_HEADERS.signature]);
  });

  it("el tenant NUNCA va en la query ni se acepta como parametro", async () => {
    const { apiFetch, fetchImpl } = setup(ok(null));
    for (const key of ["tenantId", "tenant_id", "TenantId", "tenant"]) {
      await expect(
        apiFetch("/public/listings", { query: { [key]: OTHER_TENANT } }),
      ).rejects.toThrow("tenant");
    }
    expect(fetchImpl).not.toHaveBeenCalled();
    await apiFetch("/public/listings");
    // El unico lugar donde viaja es el header firmado, tomado del entorno del servidor.
    expect(fetchImpl.mock.calls[0]?.[0]).not.toContain(TENANT);
  });

  it("no manda cabeceras que dejen decidir el tenant al llamador", async () => {
    const { apiFetch, lastCall } = setup(ok(null));
    await apiFetch("/public/site");
    const names = Object.keys(lastCall().headers).map((n) => n.toLowerCase());
    expect(names).not.toContain("x-tenant-id");
    expect(names).not.toContain("authorization");
  });

  it.each([
    ["//otro-host.example/x"],
    ["public/site"],
    ["/public/../admin"],
    ["/public/site?tenantId=x"],
    ["/public/site#frag"],
    ["/public/a b"],
    ["https://evil.example/x"],
  ])("rechaza la ruta %s", async (path) => {
    const { apiFetch, fetchImpl } = setup(ok(null));
    await expect(apiFetch(path)).rejects.toThrow("Ruta de la API invalida");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("acepta un segmento codificado con encodeURIComponent", async () => {
    const { apiFetch, lastCall } = setup(ok(null));
    await apiFetch(`/public/listings/es/${encodeURIComponent("casa ñandú ?#")}`);
    expect(lastCall().url).toContain("/public/listings/es/casa%20%C3%B1and%C3%BA%20%3F%23");
  });

  it("no sigue redirecciones y usa timeout", async () => {
    const { apiFetch, lastCall } = setup(ok(null));
    await apiFetch("/public/site");
    expect(lastCall().init.redirect).toBe("error");
    expect(lastCall().init.signal).toBeInstanceOf(AbortSignal);
  });
});

describe("apiFetch: tags de cache", () => {
  it("pasa los tags y la revalidacion a next", async () => {
    const { apiFetch, lastCall } = setup(ok(null));
    await apiFetch("/public/site", {
      tags: PUBLIC_RESOURCE_TAGS.site(TENANT),
      revalidate: 3600,
    });
    expect(lastCall().init.next).toEqual({ tags: [`tenant:${TENANT}:site`], revalidate: 3600 });
  });

  it("acepta el tag de detalle de una publicacion", async () => {
    const { apiFetch, lastCall } = setup(ok(null));
    const listing = "11111111-2222-4333-8444-555555555555";
    await apiFetch("/x", { tags: PUBLIC_RESOURCE_TAGS.listingDetail(listing) });
    expect(lastCall().init.next).toEqual({ tags: [`listing:${listing}`] });
  });

  it.each([
    [`tenant:${OTHER_TENANT}:site`],
    [`tenant:${TENANT}:properties`],
    ["tenant:x:site"],
    ["cualquier-cosa"],
  ])("rechaza el tag %s", async (tag) => {
    const { apiFetch, fetchImpl } = setup(ok(null));
    await expect(apiFetch("/x", { tags: [tag] })).rejects.toThrow("Tag de cache");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("apiFetch: errores tipados", () => {
  it("404 -> ApiNotFoundError con el code de la API", async () => {
    const { apiFetch } = setup(json({ status: "fail", message: "x", code: "NOT_FOUND" }, 404));
    const error = await apiFetch("/x").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiNotFoundError);
    expect(error).toMatchObject({ kind: "not_found", httpStatus: 404, code: "NOT_FOUND" });
  });

  it("410 -> ApiGoneError", async () => {
    const { apiFetch } = setup(json({ status: "fail", message: "x", code: "LISTING_GONE" }, 410));
    const error = await apiFetch("/x").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiGoneError);
    expect(error).toMatchObject({ kind: "gone", httpStatus: 410, code: "LISTING_GONE" });
  });

  it.each([401, 403])("%i -> ApiUnauthorizedError (error de configuracion)", async (status) => {
    const { apiFetch } = setup(json({ status: "fail", message: "secreto" }, status));
    const error = await apiFetch("/x").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiUnauthorizedError);
    expect((error as Error).message).not.toContain("secreto");
  });

  it.each([429, 500, 502, 503])("%i -> ApiUnavailableError", async (status) => {
    const { apiFetch } = setup(json({ status: "error", message: "x" }, status));
    await expect(apiFetch("/x")).rejects.toBeInstanceOf(ApiUnavailableError);
  });

  it("otro 4xx -> ApiError client_error", async () => {
    const { apiFetch } = setup(
      json({ status: "fail", message: "x", code: "VALIDATION_ERROR" }, 422),
    );
    const error = await apiFetch("/x").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      kind: "client_error",
      httpStatus: 422,
      code: "VALIDATION_ERROR",
    });
  });

  it("error de red o timeout -> ApiUnavailableError sin detalles", async () => {
    const { apiFetch } = setup(new Error(`ECONNREFUSED ${KEY}`));
    const error = await apiFetch("/x").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiUnavailableError);
    expect((error as Error).message).not.toContain(KEY);
  });

  it("cuerpo que no es el sobre de exito -> ApiContractError", async () => {
    for (const body of [{ nada: 1 }, { status: "fail", message: "x" }, "no-json"]) {
      const { apiFetch } = setup(
        typeof body === "string" ? new Response(body, { status: 200 }) : json(body),
      );
      await expect(apiFetch("/x")).rejects.toBeInstanceOf(ApiContractError);
    }
  });

  it("valida data contra el schema de shared", async () => {
    const { apiFetch } = setup(ok({ version: "no-es-un-numero" }));
    await expect(apiFetch("/public/site", { schema: PublicSiteDtoSchema })).rejects.toBeInstanceOf(
      ApiContractError,
    );
  });

  it("ningun error expone la clave, la firma ni la URL", async () => {
    const { apiFetch } = setup(json({ status: "error", message: "x" }, 500));
    const error = (await apiFetch("/public/site").catch((e: unknown) => e)) as Error;
    for (const text of [error.message, JSON.stringify(error), String(error.stack)]) {
      expect(text).not.toContain(KEY);
      expect(text).not.toContain("x-sp-signature");
      expect(text).not.toContain("api.example.com");
    }
  });
});

describe("X-Cache-Tags (M4-02)", () => {
  const LISTING = "11111111-2222-4333-8444-555555555555";
  const withTags = (status: number, tags: string, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "x-cache-tags": tags } });

  it("404 y 410 llevan los tags del tenant para que una reactivacion invalide la pagina", async () => {
    const listings = `tenant:${TENANT}:listings`;
    for (const [status, Cls] of [
      [404, ApiNotFoundError],
      [410, ApiGoneError],
    ] as const) {
      const { apiFetch } = setup(withTags(status, listings, { status: "fail", message: "x" }));
      const error = await apiFetch("/x").catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Cls);
      expect((error as ApiError).cacheTags).toEqual([listings]);
    }
  });

  it("descarta tags de otro tenant, invalidos y repetidos", async () => {
    const raw = [
      `tenant:${OTHER_TENANT}:listings`,
      "basura",
      `listing:${LISTING}`,
      `listing:${LISTING}`,
      `tenant:${TENANT}:site`,
    ].join(", ");
    const { apiFetch } = setup(withTags(404, raw, { status: "fail", message: "x" }));
    const error = (await apiFetch("/x").catch((e: unknown) => e)) as ApiError;
    expect(error.cacheTags).toEqual([`listing:${LISTING}`, `tenant:${TENANT}:site`]);
  });

  it("en 2xx se entregan por onCacheTags", async () => {
    const { apiFetch } = setup(
      withTags(200, `listing:${LISTING}`, { status: "success", data: null }),
    );
    const seen: string[][] = [];
    await apiFetch("/x", { onCacheTags: (t) => seen.push(t) });
    expect(seen).toEqual([[`listing:${LISTING}`]]);
  });

  it("sin header no hay tags", async () => {
    const { apiFetch } = setup(json({ status: "fail", message: "x" }, 404));
    expect(((await apiFetch("/x").catch((e: unknown) => e)) as ApiError).cacheTags).toEqual([]);
  });
});

describe("apiFetch.send (M5-04, M6-04): formularios y eventos", () => {
  const visitor = { clientIp: "203.0.113.7", userAgent: "Mozilla/5.0 Test" };

  it("firma y manda la IP y el user-agent del visitante en headers", async () => {
    const { apiFetch, lastCall } = setup(new Response(null, { status: 204 }));
    await apiFetch.send("/public/events", { method: "POST", body: { events: [] }, visitor });
    const { headers, url } = lastCall();
    expect(url).toBe("https://api.example.com/api/v1/public/events");
    expect(headers[SITE_HEADERS.clientIp]).toBe("203.0.113.7");
    expect(headers[SITE_HEADERS.userAgent]).toBe("Mozilla/5.0 Test");
    expect(headers[SITE_HEADERS.tenantId]).toBe(TENANT);
    expect(headers[SITE_HEADERS.signature]).toMatch(/^[0-9a-f]{64}$/);
  });

  it("sin visitante no hay cabeceras de IP ni de user-agent (el resto de las rutas no cambia)", async () => {
    const { apiFetch, lastCall } = setup(ok(null));
    await apiFetch("/public/site");
    expect(lastCall().headers[SITE_HEADERS.clientIp]).toBeUndefined();
    expect(lastCall().headers[SITE_HEADERS.userAgent]).toBeUndefined();
  });

  it("la firma cubre la IP: la misma peticion con otra IP firma distinto", async () => {
    const a = setup(new Response(null, { status: 204 }));
    await a.apiFetch.send("/public/leads", { method: "POST", body: {}, visitor });
    const b = setup(new Response(null, { status: 204 }));
    await b.apiFetch.send("/public/leads", {
      method: "POST",
      body: {},
      visitor: { ...visitor, clientIp: "203.0.113.8" },
    });
    expect(a.lastCall().headers[SITE_HEADERS.signature]).not.toBe(
      b.lastCall().headers[SITE_HEADERS.signature],
    );
  });

  it("201, 200 y 204 → respuesta con el estado, sin lanzar", async () => {
    for (const status of [200, 201]) {
      const { apiFetch } = setup(json({ status: "success" }, status));
      await expect(apiFetch.send("/public/leads", { method: "POST", visitor })).resolves.toEqual({
        kind: "response",
        httpStatus: status,
      });
    }
    const { apiFetch } = setup(new Response(null, { status: 204 }));
    await expect(apiFetch.send("/public/events", { method: "POST", visitor })).resolves.toEqual({
      kind: "response",
      httpStatus: 204,
    });
  });

  it("429 → Retry-After en segundos (sin lanzar)", async () => {
    const { apiFetch } = setup(
      new Response(JSON.stringify({ status: "fail", message: "x" }), {
        status: 429,
        headers: { "retry-after": "42" },
      }),
    );
    await expect(apiFetch.send("/public/leads", { method: "POST", visitor })).resolves.toEqual({
      kind: "response",
      httpStatus: 429,
      retryAfterSeconds: 42,
    });
  });

  it("429 sin Retry-After o con uno invalido → sin segundos", async () => {
    for (const header of [undefined, "abc", "0", "-5"]) {
      const { apiFetch } = setup(
        new Response("{}", { status: 429, headers: header ? { "retry-after": header } : {} }),
      );
      await expect(apiFetch.send("/x", { method: "POST", visitor })).resolves.toEqual({
        kind: "response",
        httpStatus: 429,
      });
    }
  });

  it("422 → errores por campo del sobre de la API; otro cuerpo → sin lista", async () => {
    const withErrors = setup(
      json(
        {
          status: "fail",
          message: "x",
          errors: [{ field: "consentTextVersion", message: "mala", code: "X" }],
        },
        422,
      ),
    );
    await expect(
      withErrors.apiFetch.send("/public/leads", { method: "POST", visitor }),
    ).resolves.toEqual({
      kind: "response",
      httpStatus: 422,
      fieldErrors: [{ field: "consentTextVersion", message: "mala", code: "X" }],
    });
    const junk = setup(json({ status: "fail", errors: "no-es-lista" }, 422));
    await expect(junk.apiFetch.send("/x", { method: "POST", visitor })).resolves.toEqual({
      kind: "response",
      httpStatus: 422,
    });
  });

  it("503, 401 y 404 se devuelven como estado (el llamador decide)", async () => {
    for (const status of [503, 401, 404]) {
      const { apiFetch } = setup(json({ status: "error", message: "interno" }, status));
      await expect(apiFetch.send("/x", { method: "POST", visitor })).resolves.toEqual({
        kind: "response",
        httpStatus: status,
      });
    }
  });

  it("red caida o timeout → network_error", async () => {
    const { apiFetch } = setup(new Error("ECONNREFUSED https://api.example.com secreto"));
    await expect(apiFetch.send("/x", { method: "POST", visitor })).resolves.toEqual({
      kind: "network_error",
    });
  });

  it("sigue rechazando rutas inseguras y el tenant en la query", async () => {
    const { apiFetch } = setup(new Response(null, { status: 204 }));
    await expect(apiFetch.send("//otro-host/x", { method: "POST" })).rejects.toThrow(
      "Ruta de la API invalida",
    );
    await expect(
      apiFetch.send("/x", { method: "POST", query: { tenantId: TENANT } }),
    ).rejects.toThrow("tenant");
  });
});
