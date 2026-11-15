// @vitest-environment jsdom
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { uuid } from "@/test/metrics";

const { createUtmLinkAction } = vi.hoisted(() => ({ createUtmLinkAction: vi.fn() }));
vi.mock("../actions/utm.actions", () => ({ createUtmLinkAction }));

import { UtmGenerator } from "./utm-generator";

const listings = [
  { id: uuid(1), title: "Casa 3 dorm. con pileta" },
  { id: uuid(2), title: null },
];

afterEach(() => vi.clearAllMocks());

const params = () =>
  within(screen.getByRole("region", { name: "Parámetros que se agregan" }))
    .getAllByRole("row")
    .slice(1)
    .map((row) => row.textContent);

describe("P7 · generador de links con UTM", () => {
  it("estado inicial: destino, lugar y campana con su ayuda, y los parametros de la bio de Instagram", async () => {
    const view = render(<UtmGenerator listings={listings} />);
    expect(screen.getByLabelText("Destino")).toBeTruthy();
    expect(screen.getByLabelText("¿Dónde lo vas a compartir?")).toBeTruthy();
    expect(screen.getByLabelText("Campaña (opcional)")).toBeTruthy();
    const options = within(screen.getByLabelText("Destino"))
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(options).toEqual([
      "Home del sitio",
      "Casa 3 dorm. con pileta",
      "Publicación sin título",
    ]);
    expect(params()).toEqual(["utm_sourceinstagram", "utm_mediumsocial", "utm_contentbio"]);
    expect(screen.getByText(/aparecer como "directo"/)).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("la vista previa de parametros sigue al lugar y a la campana (mismo generador que la API)", async () => {
    const user = userEvent.setup();
    render(<UtmGenerator listings={listings} />);
    await user.selectOptions(screen.getByLabelText("¿Dónde lo vas a compartir?"), "tiktok");
    await user.type(screen.getByLabelText("Campaña (opcional)"), "Loteo-Norte");
    expect(params()).toEqual(["utm_sourcetiktok", "utm_mediumsocial", "utm_campaignloteo-norte"]);
    // Una campana invalida no entra a la vista previa.
    await user.clear(screen.getByLabelText("Campaña (opcional)"));
    await user.type(screen.getByLabelText("Campaña (opcional)"), "con espacio");
    expect(params()).toEqual(["utm_sourcetiktok", "utm_mediumsocial"]);
  });

  it("campana invalida: error en el campo, no se llama a la API", async () => {
    const user = userEvent.setup();
    render(<UtmGenerator listings={listings} />);
    await user.type(screen.getByLabelText("Campaña (opcional)"), "<script>alert(1)</script>");
    await user.click(screen.getByRole("button", { name: "Generar link" }));
    const campaign = screen.getByLabelText("Campaña (opcional)");
    await waitFor(() => expect(campaign.getAttribute("aria-invalid")).toBe("true"));
    expect(screen.getByText(/La campaña solo admite letras, números, guiones/)).toBeTruthy();
    expect(createUtmLinkAction).not.toHaveBeenCalled();
  });

  it("genera el link: manda el pedido de shared, lo muestra como texto y permite copiarlo", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const url =
      "https://inmobiliariamohr.com.ar/venta/casa?utm_source=instagram&utm_medium=social&utm_content=bio";
    createUtmLinkAction.mockResolvedValue({ ok: true, data: { url } });
    render(<UtmGenerator listings={listings} />);
    await user.selectOptions(screen.getByLabelText("Destino"), uuid(1));
    await user.type(screen.getByLabelText("Campaña (opcional)"), "loteo-norte");
    await user.click(screen.getByRole("button", { name: "Generar link" }));

    await waitFor(() => expect(screen.getByTestId("utm-url").textContent).toBe(url));
    expect(createUtmLinkAction).toHaveBeenCalledWith({
      destination: { kind: "listing", listingId: uuid(1) },
      placement: "instagram_bio",
      campaign: "loteo-norte",
    });
    await user.click(screen.getByRole("button", { name: "Copiar" }));
    expect(writeText).toHaveBeenCalledWith(url);
    expect(await screen.findByText("Link copiado.")).toBeTruthy();
  });

  it("home sin campana: el pedido no lleva campana", async () => {
    const user = userEvent.setup();
    createUtmLinkAction.mockResolvedValue({
      ok: true,
      data: { url: "https://x.example/?utm_source=instagram" },
    });
    render(<UtmGenerator listings={[]} />);
    expect(screen.getByText(/Todavía no tenés publicaciones activas/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Generar link" }));
    await waitFor(() => expect(createUtmLinkAction).toHaveBeenCalledTimes(1));
    expect(createUtmLinkAction).toHaveBeenCalledWith({
      destination: { kind: "home" },
      placement: "instagram_bio",
    });
  });

  it("el link del servidor es texto: un valor con HTML no se interpreta ni se vuelve enlace", async () => {
    const user = userEvent.setup();
    const attack = 'https://x.example/?utm_campaign=<img src=x onerror="alert(1)">';
    createUtmLinkAction.mockResolvedValue({ ok: true, data: { url: attack } });
    const view = render(<UtmGenerator listings={listings} />);
    await user.click(screen.getByRole("button", { name: "Generar link" }));
    await waitFor(() => expect(screen.getByTestId("utm-url").textContent).toBe(attack));
    expect(view.container.querySelector("img")).toBeNull();
    expect(screen.getByTestId("utm-url").querySelector("a")).toBeNull();
    expect(view.container.querySelector("a")).toBeNull();
  });

  it("no se pudo copiar: lo dice y deja el link para copiarlo a mano", async () => {
    const user = userEvent.setup();
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn().mockRejectedValue(new Error("denegado")) },
      configurable: true,
    });
    createUtmLinkAction.mockResolvedValue({ ok: true, data: { url: "https://x.example/" } });
    render(<UtmGenerator listings={listings} />);
    await user.click(screen.getByRole("button", { name: "Generar link" }));
    await user.click(await screen.findByRole("button", { name: "Copiar" }));
    expect(await screen.findByText(/No pudimos copiar/)).toBeTruthy();
    expect(screen.getByTestId("utm-url").textContent).toBe("https://x.example/");
  });

  it.each([
    ["not_found", 404, "No pudimos generar el link para ese destino"],
    ["forbidden", 403, "No tenés permiso"],
    ["rate_limited", 429, "demasiados pedidos"],
    ["unavailable", 503, "No pudimos conectarnos"],
    ["unknown", 500, "error inesperado"],
  ] as const)(
    "error %s: aviso en espanol, sin codigos ni detalle tecnico",
    async (kind, statusCode, text) => {
      const user = userEvent.setup();
      createUtmLinkAction.mockResolvedValue({
        ok: false,
        kind,
        statusCode,
        message: "Not Found: POST /utm-links stack trace",
        fieldErrors: [],
      });
      render(<UtmGenerator listings={listings} />);
      await user.click(screen.getByRole("button", { name: "Generar link" }));
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain("No pudimos generar el link");
      expect(alert.textContent).toContain(text);
      expect(alert.textContent).not.toMatch(/stack|Not Found|404|500|503/);
      expect(screen.queryByTestId("utm-url")).toBeNull();
    },
  );

  it.each([
    ["sin dominio", "El sitio todavía no tiene dominio propio: no se puede armar el link."],
    ["publicacion no publicada", "Solo se pueden armar links de publicaciones publicadas."],
    ["sitio sin publicar", "El sitio todavía no está publicado."],
  ])("409 (%s): muestra el motivo en español y el paso siguiente", async (_name, message) => {
    const user = userEvent.setup();
    createUtmLinkAction.mockResolvedValue({
      ok: false,
      kind: "conflict",
      statusCode: 409,
      code: "CONFLICT",
      message,
      fieldErrors: [],
    });
    render(<UtmGenerator listings={listings} />);
    await user.click(screen.getByRole("button", { name: "Generar link" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("No pudimos generar el link");
    expect(alert.textContent).toContain(message);
    expect(alert.textContent).toContain("Revisá el estado del sitio");
    expect(alert.textContent).not.toMatch(/409|CONFLICT/);
    expect(screen.queryByTestId("utm-url")).toBeNull();
  });

  it("409 con un mensaje que no es un texto de usuario: aviso general, sin rastros tecnicos", async () => {
    const user = userEvent.setup();
    createUtmLinkAction.mockResolvedValue({
      ok: false,
      kind: "conflict",
      statusCode: 409,
      message: "<script>alert(1)</script> Error: undefined at stack",
      fieldErrors: [],
    });
    const view = render(<UtmGenerator listings={listings} />);
    await user.click(screen.getByRole("button", { name: "Generar link" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Todavía no se puede armar este link");
    expect(alert.textContent).not.toMatch(/script|stack|undefined/);
    expect(view.container.querySelector("script")).toBeNull();
  });

  it("mientras genera: boton deshabilitado con 'Generando…'; al fallar de nuevo no queda el link anterior", async () => {
    const user = userEvent.setup();
    let release: (value: unknown) => void = () => undefined;
    createUtmLinkAction.mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve;
      }),
    );
    render(<UtmGenerator listings={listings} />);
    await user.click(screen.getByRole("button", { name: "Generar link" }));
    expect(
      (await screen.findByRole("button", { name: "Generando…" })).hasAttribute("disabled"),
    ).toBe(true);
    await act(async () => release({ ok: true, data: { url: "https://x.example/" } }));
    await screen.findByTestId("utm-url");
    createUtmLinkAction.mockResolvedValue({
      ok: false,
      kind: "unavailable",
      statusCode: 503,
      message: "x",
      fieldErrors: [],
    });
    await user.click(screen.getByRole("button", { name: "Generar link" }));
    await screen.findByRole("alert");
    expect(screen.queryByTestId("utm-url")).toBeNull();
  });

  it("error 422 de la API sobre la campana: se muestra en el campo", async () => {
    const user = userEvent.setup();
    createUtmLinkAction.mockResolvedValue({
      ok: false,
      kind: "validation",
      statusCode: 422,
      message: "x",
      fieldErrors: [{ field: "campaign", message: "La campaña no es válida" }],
    });
    render(<UtmGenerator listings={listings} />);
    await user.click(screen.getByRole("button", { name: "Generar link" }));
    expect(await screen.findByText("La campaña no es válida")).toBeTruthy();
  });
});
