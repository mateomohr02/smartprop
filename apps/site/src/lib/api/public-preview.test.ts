import { describe, expect, it, vi } from "vitest";
import { makeDraft, TOKEN } from "@/test-utils/preview-draft";
import { ApiContractError, ApiUnauthorizedError } from "./errors";

const TENANT = "3f1c9a52-8d7e-4b1a-9c2d-5e6f7a8b9c0d";
const fetchImpl = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();

// El cliente por defecto se arma con el entorno del servidor y el `fetch` global: se simulan los dos.
vi.stubEnv("API_URL", "https://api.example.com");
vi.stubEnv("TENANT_ID", TENANT);
vi.stubEnv("SITE_API_KEY", "k".repeat(40));
vi.stubGlobal("fetch", fetchImpl);

const { exchangePreviewToken } = await import("./public-preview");

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("exchangePreviewToken", () => {
  it("POST firmado a /public/site/preview con el token SOLO en el cuerpo (nunca en la URL)", async () => {
    fetchImpl.mockResolvedValueOnce(json({ status: "success", data: makeDraft() }));
    const draft = await exchangePreviewToken(TOKEN);
    expect(draft.preview).toBe(true);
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

  it("una respuesta que no cumple el contrato (sin preview: true) se rechaza", async () => {
    const { preview: _preview, ...notDraft } = makeDraft();
    fetchImpl.mockResolvedValueOnce(json({ status: "success", data: notDraft }));
    await expect(exchangePreviewToken(TOKEN)).rejects.toBeInstanceOf(ApiContractError);
  });

  it("un token con otra forma ni llega a la API", async () => {
    fetchImpl.mockClear();
    await expect(exchangePreviewToken("abc")).rejects.toThrow();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
