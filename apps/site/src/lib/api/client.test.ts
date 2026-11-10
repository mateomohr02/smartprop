import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { ApiError, createApiClient } from "./client";
import { createStubSigner, type RequestSigner, type SigningInput } from "./signer";

const TENANT = "3f1c9a52-8d7e-4b1a-9c2d-5e6f7a8b9c0d";
const KEY = "super-secret-key-".repeat(3);

function setup(response: Response | Error, signer?: RequestSigner) {
  const fetchImpl = vi.fn(async () => {
    if (response instanceof Error) throw response;
    return response;
  });
  const sign = vi.fn((_input: SigningInput) => ({ "X-Signature": "firma-de-prueba" }));
  const apiFetch = createApiClient({
    apiUrl: "https://api.example.com",
    tenantId: TENANT,
    signer: signer ?? { sign },
    fetchImpl: fetchImpl as unknown as typeof fetch,
    now: () => 1_700_000_000_000,
  });
  return { apiFetch, fetchImpl, sign };
}

const ok = (data: unknown) =>
  new Response(JSON.stringify({ status: "success", data }), { status: 200 });

describe("apiFetch", () => {
  it("agrega prefijo, TENANT_ID del servidor y la firma, y devuelve data", async () => {
    const { apiFetch, fetchImpl, sign } = setup(ok({ hola: 1 }));
    const data = await apiFetch<{ hola: number }>("/public/ping", { revalidate: 60 });
    expect(data).toEqual({ hola: 1 });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.example.com/api/v1/public/ping");
    const headers = init.headers as Record<string, string>;
    expect(headers["X-Tenant-Id"]).toBe(TENANT);
    expect(headers["X-Signature"]).toBe("firma-de-prueba");
    expect(sign).toHaveBeenCalledWith({
      method: "GET",
      path: "/api/v1/public/ping",
      body: "",
      tenantId: TENANT,
      timestamp: 1_700_000_000_000,
    });
  });

  it("serializa el body y lo incluye en lo firmado", async () => {
    const { apiFetch, fetchImpl, sign } = setup(ok(null));
    await apiFetch("/public/leads", { method: "POST", body: { a: 1 } });
    const init = (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.body).toBe('{"a":1}');
    expect(sign.mock.calls[0]?.[0]).toMatchObject({ method: "POST", body: '{"a":1}' });
  });

  it("rechaza tags que no son del tenant del servidor", async () => {
    const { apiFetch, fetchImpl } = setup(ok(null));
    await expect(apiFetch("/x", { tags: ["tenant:otro:properties"] })).rejects.toThrow("tags");
    expect(fetchImpl).not.toHaveBeenCalled();
    await expect(apiFetch("/x", { tags: [`tenant:${TENANT}:properties`] })).resolves.toBeNull();
  });

  it("convierte respuestas no-2xx y errores de red en ApiError sin datos sensibles", async () => {
    const notFound = setup(new Response("{}", { status: 404 }));
    await expect(notFound.apiFetch("/x")).rejects.toMatchObject({ httpStatus: 404 });
    const network = setup(new Error(`fallo con ${KEY}`));
    const err = await network.apiFetch("/x").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).message).not.toContain(KEY);
  });

  it("rutas sin barra inicial son un error de programacion", async () => {
    const { apiFetch } = setup(ok(null));
    await expect(apiFetch("sin-barra")).rejects.toThrow("empezar");
  });
});

describe("firma HMAC (stub M0)", () => {
  it("el stub falla cerrado: no se envia ningun request sin firma", async () => {
    const { apiFetch, fetchImpl } = setup(ok(null), createStubSigner());
    await expect(apiFetch("/x")).rejects.toThrow("no implementada");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("la clave HMAC no se expone", () => {
  it("el cliente y el firmador son server-only y no leen SITE_API_KEY", () => {
    for (const file of ["client.ts", "signer.ts"]) {
      const src = readFileSync(new URL(`./${file}`, import.meta.url), "utf8");
      expect(src).toContain('import "server-only"');
      expect(src).not.toContain("SITE_API_KEY");
    }
  });
});
