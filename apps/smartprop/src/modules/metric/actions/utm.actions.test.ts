import { afterEach, describe, expect, it, vi } from "vitest";

const { callAction } = vi.hoisted(() => ({ callAction: vi.fn() }));
vi.mock("@/lib/api/server/action-call", () => ({ callAction }));

import { createUtmLinkAction } from "./utm.actions";

const LISTING = "00000000-0000-4000-8000-000000000001";
const valid = { destination: { kind: "home" }, placement: "tiktok" };

afterEach(() => vi.clearAllMocks());

describe("createUtmLinkAction", () => {
  it("valida con el schema compartido antes de llamar a la API (el navegador no es confiable)", async () => {
    for (const input of [
      null,
      {},
      { ...valid, placement: "facebook" },
      { ...valid, campaign: "<script>" },
      { destination: { kind: "listing", listingId: "no-es-uuid" }, placement: "tiktok" },
    ]) {
      const result = await createUtmLinkAction(input);
      expect(result.ok).toBe(false);
    }
    expect(callAction).not.toHaveBeenCalled();
  });

  it("llama a POST /utm-links con el pedido validado; el tenant no viaja en el cuerpo", async () => {
    callAction.mockResolvedValue({
      ok: true,
      data: { url: "https://x.example/?utm_source=tiktok" },
    });
    const result = await createUtmLinkAction({
      destination: { kind: "listing", listingId: LISTING },
      placement: "tiktok",
      campaign: "Loteo-Norte",
      tenantId: "inyectado",
    });
    expect(result.ok).toBe(true);
    const [endpoint, options] = callAction.mock.calls[0] as [
      string,
      { method: string; body: unknown },
    ];
    expect(endpoint).toBe("/utm-links");
    expect(options.method).toBe("POST");
    expect(options.body).toEqual({
      destination: { kind: "listing", listingId: LISTING },
      placement: "tiktok",
      campaign: "loteo-norte",
    });
  });

  it.each([
    "javascript:alert(1)",
    "data:text/html,<script>1</script>",
    "ftp://x.example/",
    "no es una url",
  ])("una respuesta que no es un link web (%s) no llega a la pantalla", async (url) => {
    callAction.mockResolvedValue({ ok: true, data: { url } });
    const result = await createUtmLinkAction(valid);
    expect(result.ok).toBe(false);
  });

  it("los fallos de la API pasan tal cual (404 de una publicacion ajena, 403 por permisos)", async () => {
    const failure = {
      ok: false,
      kind: "not_found",
      statusCode: 404,
      message: "m",
      fieldErrors: [],
    };
    callAction.mockResolvedValue(failure);
    expect(await createUtmLinkAction(valid)).toEqual(failure);
  });
});
