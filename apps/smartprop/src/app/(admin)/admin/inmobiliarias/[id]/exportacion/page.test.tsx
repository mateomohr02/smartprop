// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { tenantDetail, uuid } from "@/test/admin";

const actions = vi.hoisted(() => ({ requestExportAction: vi.fn(), downloadExportAction: vi.fn() }));
const { loadTenant, loadExport, refresh, push } = vi.hoisted(() => ({
  loadTenant: vi.fn(),
  loadExport: vi.fn(),
  refresh: vi.fn(),
  push: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh }),
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/modules/admin/server/loaders", () => ({ loadTenant, loadExport }));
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

async function renderPage(search: Record<string, string> = {}) {
  loadTenant.mockResolvedValue({ ok: true, data: tenantDetail() });
  return render(
    await AdminExportPage({
      params: Promise.resolve({ id: uuid(1) }),
      searchParams: Promise.resolve(search),
    }),
  );
}

describe("exportación de datos (D25)", () => {
  it("sin pedido: solo el formulario para pedir, con todos los conjuntos marcados", async () => {
    const view = await renderPage();
    expect(
      screen.getByRole("heading", { name: /Exportación de datos · Inmobiliaria 1/, level: 1 }),
    ).toBeTruthy();
    expect(screen.getAllByRole("checkbox").every((c) => (c as HTMLInputElement).checked)).toBe(
      true,
    );
    expect(screen.queryByRole("button", { name: "Descargar" })).toBeNull();
    expect(loadExport).not.toHaveBeenCalled();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("pedir una exportación llama a la acción y sigue el pedido por la URL", async () => {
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
    expect(push).toHaveBeenCalledWith(
      `/admin/inmobiliarias/${uuid(1)}/exportacion?pedido=${uuid(70)}`,
    );
  });

  it("no deja pedir sin ningún conjunto y avisa si ya hay un pedido activo (409)", async () => {
    actions.requestExportAction.mockResolvedValue(
      failure({ kind: "conflict", statusCode: 409, code: "CONFLICT", message: "x" }),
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

  it("un pedido en proceso se actualiza a mano; uno fallido o vencido lo explica", async () => {
    loadExport.mockResolvedValue({
      ok: true,
      data: exportDto({ status: "processing", readyAt: null, expiresAt: null }),
    });
    const user = userEvent.setup();
    await renderPage({ pedido: uuid(70) });
    expect(screen.getByText("En proceso")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Actualizar estado" }));
    expect(refresh).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Descargar" })).toBeNull();
    loadExport.mockResolvedValue({ ok: true, data: exportDto({ status: "expired" }) });
    await renderPage({ pedido: uuid(70) });
    expect(screen.getByText(/El archivo venció/)).toBeTruthy();
  });

  it("un pedido inexistente o de otra inmobiliaria (404) se explica; un fallo de la API es un error con reintento", async () => {
    loadExport.mockResolvedValue({ ok: false, statusCode: 404 });
    await renderPage({ pedido: uuid(70) });
    expect(screen.getByText("No encontramos ese pedido de exportación")).toBeTruthy();
    loadExport.mockResolvedValue({ ok: false, statusCode: 503 });
    await renderPage({ pedido: uuid(70) });
    expect(screen.getAllByRole("alert").at(-1)?.textContent).toContain(
      "No pudimos cargar la exportación",
    );
    await renderPage({ pedido: "no-es-uuid" });
    expect(loadExport).toHaveBeenLastCalledWith(uuid(1), uuid(70), expect.any(String));
  });
});

describe("exportación · descarga con código 2FA en cada vez", () => {
  async function openDialog(user: ReturnType<typeof userEvent.setup>) {
    loadExport.mockResolvedValue({ ok: true, data: exportDto() });
    await renderPage({ pedido: uuid(70) });
    await user.click(screen.getByRole("button", { name: "Descargar" }));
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

  it("cada descarga vuelve a pedir el código: el dialogo se abre vacío otra vez", async () => {
    actions.downloadExportAction.mockResolvedValue({
      ok: true,
      data: { url: "https://storage.example.test/a.csv", expiresAt: "2026-11-13T13:20:00.000Z" },
    });
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    await user.type(within(dialog).getByLabelText("Código de verificación"), "123456");
    await user.click(within(dialog).getByRole("button", { name: "Obtener enlace" }));
    await screen.findByRole("link", { name: "Abrir la descarga" });
    await user.click(screen.getByRole("button", { name: "Descargar" }));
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

  it("límite de 3 descargas o archivo vencido (409): explica que hay que pedir otra", async () => {
    actions.downloadExportAction.mockResolvedValue(
      failure({ kind: "conflict", statusCode: 409, code: "CONFLICT", message: "x" }),
    );
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    await user.type(within(dialog).getByLabelText("Código de verificación"), "123456");
    await user.click(within(dialog).getByRole("button", { name: "Obtener enlace" }));
    expect(await screen.findByText(/máximo de 3 descargas o venció el archivo/)).toBeTruthy();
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
