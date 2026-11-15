import { describe, expect, it, vi } from "vitest";
import { makeDraft, makeExchange, SESSION_ID, TOKEN } from "@/test-utils/preview-draft";
import { ApiContractError, ApiNotFoundError, ApiUnauthorizedError } from "./errors";

const TENANT = "3f1c9a52-8d7e-4b1a-9c2d-5e6f7a8b9c0d";
const fetchImpl = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();

// El cliente por defecto se arma con el entorno del servidor y el `fetch` global: se simulan los dos.
vi.stubEnv("API_URL", "https://api.example.com");
vi.stubEnv("TENANT_ID", TENANT);
vi.stubEnv("SITE_API_KEY", "k".repeat(40));
vi.stubGlobal("fetch", fetchImpl);

const { exchangePreviewToken, fetchPreviewSession, revokePreviewSession } =
  await import("./public-preview");

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("exchangePreviewToken", () => {
  it("POST firmado a /public/site/preview con el token SOLO en el cuerpo (nunca en la URL)", async () => {
    fetchImpl.mockResolvedValueOnce(json({ status: "success", data: makeExchange() }));
    const draft = await exchangePreviewToken(TOKEN);
    expect(draft.preview).toBe(true);
    expect(draft.sessionId).toBe(SESSION_ID);
    const [url, init] = fetchImpl.mock.calls.at(-1) ?? ["", {}];
    expect(url).toBe("https://api.example.com/api/v1/public/site/preview");
    expect(url).not.toContain(TOKEN);
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ token: TOKEN });
    const headers = init.headers as Record<string, string>;
    // La firma HMAC del sitio fija el tenant: el cuerpo no lo lleva.
    expect(headers["x-sp-tenant-id"]).toBe(TENANT);
    expect(headers["x-sp-signature"]).toMatch(/^[0-9a-f]{64}$/);
    expect(String(init.body)).not.toContain(TENANT);
    expect(Object.values(headers).join(" ")).not.toContain(TOKEN);
  });

  it("la API responde 401: ApiUnauthorizedError sin el token en el mensaje", async () => {
    fetchImpl.mockResolvedValueOnce(json({ status: "fail", code: "UNAUTHORIZED" }, 401));
    const error = await exchangePreviewToken(TOKEN).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiUnauthorizedError);
    expect((error as Error).message).not.toContain(TOKEN);
  });

  it("una respuesta sin sessionId (contrato viejo) se rechaza", async () => {
    fetchImpl.mockResolvedValueOnce(json({ status: "success", data: makeDraft() }));
    await expect(exchangePreviewToken(TOKEN)).rejects.toBeInstanceOf(ApiContractError);
  });

  it("una respuesta que no cumple el contrato (sin preview: true) se rechaza", async () => {
    const { preview: _preview, ...notDraft } = makeExchange();
    fetchImpl.mockResolvedValueOnce(json({ status: "success", data: notDraft }));
    await expect(exchangePreviewToken(TOKEN)).rejects.toBeInstanceOf(ApiContractError);
  });

  it("un token con otra forma ni llega a la API", async () => {
    fetchImpl.mockClear();
    await expect(exchangePreviewToken("abc")).rejects.toThrow();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("fetchPreviewSession", () => {
  it("GET firmado a /public/site/preview/:sessionId, sin cache y sin tags", async () => {
    fetchImpl.mockResolvedValueOnce(json({ status: "success", data: makeDraft() }));
    const draft = await fetchPreviewSession(SESSION_ID);
    expect(draft.preview).toBe(true);
    const [url, init] = fetchImpl.mock.calls.at(-1) ?? ["", {}];
    expect(url).toBe(`https://api.example.com/api/v1/public/site/preview/${SESSION_ID}`);
    expect(init.method).toBe("GET");
    expect(init.cache).toBe("no-store");
    const next = (init as { next?: { tags?: string[]; revalidate?: unknown } }).next ?? {};
    expect(next.tags).toBeUndefined();
    expect(next.revalidate).toBeUndefined();
    const headers = init.headers as Record<string, string>;
    expect(headers["x-sp-tenant-id"]).toBe(TENANT);
    expect(headers["x-sp-signature"]).toMatch(/^[0-9a-f]{64}$/);
  });

  it("sesion inexistente, vencida o de otro tenant: 404 (ApiNotFoundError) sin el id en el mensaje", async () => {
    fetchImpl.mockResolvedValueOnce(json({ status: "fail", code: "NOT_FOUND" }, 404));
    const error = await fetchPreviewSession(SESSION_ID).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiNotFoundError);
    expect((error as Error).message).not.toContain(SESSION_ID);
  });

  it("un sessionId con otra forma (traversal, caracteres ajenos) ni llega a la API", async () => {
    fetchImpl.mockClear();
    for (const bad of [
      "abc",
      "../".repeat(20),
      `${"a".repeat(43)}?x=1`,
      `${"a".repeat(43)}/../site`,
    ]) {
      await expect(fetchPreviewSession(bad)).rejects.toThrow();
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("revokePreviewSession", () => {
  it("DELETE firmado a /public/site/preview/:sessionId, sin cache; 204 es true", async () => {
    fetchImpl.mockResolvedValueOnce(new Response(null, { status: 204 }));
    expect(await revokePreviewSession(SESSION_ID)).toBe(true);
    const [url, init] = fetchImpl.mock.calls.at(-1) ?? ["", {}];
    expect(url).toBe(`https://api.example.com/api/v1/public/site/preview/${SESSION_ID}`);
    expect(init.method).toBe("DELETE");
    expect(init.cache).toBe("no-store");
    expect(init.body).toBeUndefined();
    const headers = init.headers as Record<string, string>;
    expect(headers["x-sp-tenant-id"]).toBe(TENANT);
    expect(headers["x-sp-signature"]).toMatch(/^[0-9a-f]{64}$/);
  });

  it("404, error del servidor o falla de red: false, nunca lanza", async () => {
    fetchImpl.mockResolvedValueOnce(json({ status: "fail", code: "NOT_FOUND" }, 404));
    expect(await revokePreviewSession(SESSION_ID)).toBe(false);
    fetchImpl.mockResolvedValueOnce(new Response(null, { status: 503 }));
    expect(await revokePreviewSession(SESSION_ID)).toBe(false);
    fetchImpl.mockRejectedValueOnce(new Error(`red ${SESSION_ID}`));
    expect(await revokePreviewSession(SESSION_ID)).toBe(false);
  });

  it("un id con otra forma ni llega a la API", async () => {
    fetchImpl.mockClear();
    expect(await revokePreviewSession("../x")).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
