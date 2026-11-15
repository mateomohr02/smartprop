// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { tenantDetail, uuid } from "@/test/admin";

const actions = vi.hoisted(() => ({ requestExportAction: vi.fn(), downloadExportAction: vi.fn() }));
const { loadTenant, loadExports, refresh } = vi.hoisted(() => ({
  loadTenant: vi.fn(),
  loadExports: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh }),
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/modules/admin/server/loaders", () => ({ loadTenant, loadExports }));
vi.mock("@/modules/admin/actions/export.actions", () => actions);

import AdminExportPage from "./page";

afterEach(() => vi.clearAllMocks());

const exportDto = (over: Record<string, unknown> = {}) => ({
  id: uuid(70),
  status: "ready",
  datasets: ["properties", "leads"],
  format: "csv",
  requestedByRole: "superadmin",
  requestedAt: "2026-11-13T13:00:00.000Z",
  readyAt: "2026-11-13T13:05:00.000Z",
  expiresAt: "2026-11-20T13:05:00.000Z",
  downloadsRemaining: 3,
  downloadLimit: 3,
  ...over,
});

const failure = (over: Record<string, unknown>) => ({
  ok: false,
  kind: "unknown",
  statusCode: 500,
  message: "",
  fieldErrors: [],
  ...over,
});

async function renderPage(items: unknown[] = []) {
  loadTenant.mockResolvedValue({ ok: true, data: tenantDetail() });
  loadExports.mockResolvedValue({ ok: true, data: items });
  return render(await AdminExportPage({ params: Promise.resolve({ id: uuid(1) }) }));
}

describe("exportación de datos (D25) · pedidos", () => {
  it("sin pedidos: lo dice y deja pedir, con todos los conjuntos marcados", async () => {
    const view = await renderPage();
    expect(
      screen.getByRole("heading", { name: /Exportación de datos · Inmobiliaria 1/, level: 1 }),
    ).toBeTruthy();
    expect(screen.getByText("Todavía no hay pedidos de exportación.")).toBeTruthy();
    expect(screen.getAllByRole("checkbox").every((c) => (c as HTMLInputElement).checked)).toBe(
      true,
    );
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("lista los pedidos con su estado y las descargas que quedan", async () => {
    await renderPage([
      exportDto({ id: uuid(71), downloadsRemaining: 2 }),
      exportDto({
        id: uuid(72),
        status: "processing",
        readyAt: null,
        expiresAt: null,
        requestedAt: "2026-11-12T10:00:00.000Z",
      }),
      exportDto({ id: uuid(73), status: "expired", requestedAt: "2026-11-11T10:00:00.000Z" }),
      exportDto({ id: uuid(74), status: "failed", requestedAt: "2026-11-10T10:00:00.000Z" }),
    ]);
    expect(screen.getByText("Quedan 2 descargas de 3")).toBeTruthy();
    expect(screen.getByText("En proceso")).toBeTruthy();
    expect(screen.getByText(/todavía se está preparando/)).toBeTruthy();
    expect(screen.getByText(/El archivo venció/)).toBeTruthy();
    expect(screen.getByText(/La exportación falló/)).toBeTruthy();
    // Solo el pedido listo ofrece descargar.
    expect(screen.getAllByRole("button", { name: /^Descargar:/ })).toHaveLength(1);
  });

  it("con 0 descargas restantes la descarga queda deshabilitada y se explica", async () => {
    await renderPage([exportDto({ downloadsRemaining: 0 })]);
    expect(screen.getByRole("button", { name: /^Descargar:/ }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByText("Quedan 0 descargas de 3")).toBeTruthy();
    expect(screen.getByText(/Se alcanzó el máximo de descargas/)).toBeTruthy();
  });

  it("pedir una exportación llama a la acción y refresca la lista", async () => {
    actions.requestExportAction.mockResolvedValue({
      ok: true,
      data: exportDto({ status: "requested" }),
    });
    const user = userEvent.setup();
    await renderPage();
    await user.click(screen.getByRole("checkbox", { name: "Notas del blog" }));
    await user.click(screen.getByRole("button", { name: "Pedir exportación" }));
    expect(actions.requestExportAction).toHaveBeenCalledWith(uuid(1), {
      datasets: ["properties", "listings", "leads"],
      format: "csv",
    });
    expect(await screen.findByText(/Exportación pedida/)).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it("no deja pedir sin ningún conjunto; EXPORT_ALREADY_ACTIVE se explica por su código", async () => {
    actions.requestExportAction.mockResolvedValue(
      failure({ kind: "conflict", statusCode: 409, code: "EXPORT_ALREADY_ACTIVE", message: "x" }),
    );
    const user = userEvent.setup();
    await renderPage();
    for (const name of ["Propiedades", "Publicaciones", "Leads", "Notas del blog"]) {
      await user.click(screen.getByRole("checkbox", { name }));
    }
    await user.click(screen.getByRole("button", { name: "Pedir exportación" }));
    expect(await screen.findByText("Elegí al menos un conjunto de datos")).toBeTruthy();
    expect(actions.requestExportAction).not.toHaveBeenCalled();
    await user.click(screen.getByRole("checkbox", { name: "Propiedades" }));
    await user.click(screen.getByRole("button", { name: "Pedir exportación" }));
    expect(await screen.findByText(/Ya hay una exportación en curso o lista/)).toBeTruthy();
  });

  it("una inmobiliaria que ya no admite exportaciones (INVALID_TRANSITION) lo dice", async () => {
    actions.requestExportAction.mockResolvedValue(
      failure({ kind: "conflict", statusCode: 409, code: "INVALID_TRANSITION", message: "x" }),
    );
    const user = userEvent.setup();
    await renderPage();
    await user.click(screen.getByRole("button", { name: "Pedir exportación" }));
    expect(await screen.findByText(/ya no admite exportaciones/)).toBeTruthy();
  });

  it("fallo al cargar los pedidos: error con reintento", async () => {
    loadTenant.mockResolvedValue({ ok: true, data: tenantDetail() });
    loadExports.mockResolvedValue({ ok: false, statusCode: 503 });
    render(await AdminExportPage({ params: Promise.resolve({ id: uuid(1) }) }));
    expect(screen.getByRole("alert").textContent).toContain("No pudimos cargar la exportación");
  });
});

describe("exportación · descarga con código 2FA en cada vez", () => {
  async function openDialog(user: ReturnType<typeof userEvent.setup>) {
    await renderPage([exportDto()]);
    await user.click(screen.getByRole("button", { name: /^Descargar:/ }));
    return screen.getByRole("dialog");
  }

  it("pide el código, valida 6 dígitos y llama a la acción con { code }; muestra el enlace https que vence", async () => {
    actions.downloadExportAction.mockResolvedValue({
      ok: true,
      data: {
        url: "https://storage.example.test/export.csv?sig=abc",
        expiresAt: "2026-11-13T13:20:00.000Z",
      },
    });
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    await user.type(within(dialog).getByLabelText("Código de verificación"), "12");
    await user.click(within(dialog).getByRole("button", { name: "Obtener enlace" }));
    expect(await within(dialog).findByText("El código debe tener 6 dígitos")).toBeTruthy();
    expect(actions.downloadExportAction).not.toHaveBeenCalled();
    await user.clear(within(dialog).getByLabelText("Código de verificación"));
    await user.type(within(dialog).getByLabelText("Código de verificación"), "123456");
    await user.click(within(dialog).getByRole("button", { name: "Obtener enlace" }));
    expect(actions.downloadExportAction).toHaveBeenCalledWith(uuid(1), uuid(70), {
      code: "123456",
    });
    const open = await screen.findByRole("link", { name: "Abrir la descarga" });
    expect(open.getAttribute("href")).toBe("https://storage.example.test/export.csv?sig=abc");
    expect(open.getAttribute("rel")).toBe("noopener noreferrer");
    expect(open.getAttribute("target")).toBe("_blank");
    expect(refresh).toHaveBeenCalled();
  });

  it("cada descarga vuelve a pedir el código: el diálogo se abre vacío otra vez", async () => {
    actions.downloadExportAction.mockResolvedValue({
      ok: true,
      data: { url: "https://storage.example.test/a.csv", expiresAt: "2026-11-13T13:20:00.000Z" },
    });
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    await user.type(within(dialog).getByLabelText("Código de verificación"), "123456");
    await user.click(within(dialog).getByRole("button", { name: "Obtener enlace" }));
    await screen.findByRole("link", { name: "Abrir la descarga" });
    await user.click(screen.getByRole("button", { name: /^Descargar:/ }));
    expect((screen.getByLabelText("Código de verificación") as HTMLInputElement).value).toBe("");
  });

  it("código incorrecto o reutilizado (403): lo dice en el campo y no muestra ningún enlace", async () => {
    actions.downloadExportAction.mockResolvedValue(
      failure({ kind: "forbidden", statusCode: 403, message: "x" }),
    );
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    await user.type(within(dialog).getByLabelText("Código de verificación"), "123456");
    await user.click(within(dialog).getByRole("button", { name: "Obtener enlace" }));
    expect(await within(dialog).findByText(/El código es incorrecto o ya se usó/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Abrir la descarga" })).toBeNull();
  });

  it("EXPORT_DOWNLOAD_LIMIT_REACHED y el 409 genérico (vencido) tienen mensajes distintos", async () => {
    actions.downloadExportAction.mockResolvedValueOnce(
      failure({
        kind: "conflict",
        statusCode: 409,
        code: "EXPORT_DOWNLOAD_LIMIT_REACHED",
        message: "x",
      }),
    );
    const user = userEvent.setup();
    let dialog = await openDialog(user);
    await user.type(within(dialog).getByLabelText("Código de verificación"), "123456");
    await user.click(within(dialog).getByRole("button", { name: "Obtener enlace" }));
    expect(
      await screen.findByText(/Se alcanzó el máximo de descargas de este pedido/),
    ).toBeTruthy();
    expect(refresh).toHaveBeenCalled();

    actions.downloadExportAction.mockResolvedValueOnce(
      failure({ kind: "conflict", statusCode: 409, code: "CONFLICT", message: "x" }),
    );
    await user.click(screen.getByRole("button", { name: /^Descargar:/ }));
    dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText("Código de verificación"), "654321");
    await user.click(within(dialog).getByRole("button", { name: "Obtener enlace" }));
    expect(await screen.findByText(/venció el archivo o dejó de estar lista/)).toBeTruthy();
  });

  it("demasiados intentos (429): lo dice", async () => {
    actions.downloadExportAction.mockResolvedValue(
      failure({ kind: "rate_limited", statusCode: 429, message: "x" }),
    );
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    await user.type(within(dialog).getByLabelText("Código de verificación"), "123456");
    await user.click(within(dialog).getByRole("button", { name: "Obtener enlace" }));
    expect(await within(dialog).findByText(/Demasiados intentos de código/)).toBeTruthy();
  });
});
