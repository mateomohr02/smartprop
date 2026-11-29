// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { cleanJob, importId } from "@/test/management-imports";

const mocks = vi.hoisted(() => ({
  getSessionView: vi.fn(),
  loadPanelSession: vi.fn(),
  loadImportJob: vi.fn(),
}));

vi.mock("@/lib/auth/session", () => ({ getSessionView: mocks.getSessionView }));
vi.mock("@/modules/shell/server/loaders", () => ({
  loadPanelSession: mocks.loadPanelSession,
  sessionTimezone: () => "America/Argentina/Cordoba",
}));
vi.mock("@/modules/management/imports/server/loaders", () => ({
  loadImportJob: mocks.loadImportJob,
}));
vi.mock("@/modules/management/imports/actions/imports.actions", () => ({
  uploadImportAction: vi.fn(),
  getImportJobAction: vi.fn(),
  listImportRowErrorsAction: vi.fn(),
  confirmImportAction: vi.fn(),
  cancelImportAction: vi.fn(),
}));

import ImportLoading from "./loading";
import ImportPage from "./page";

afterEach(() => vi.clearAllMocks());

const failed = (statusCode: number, code?: string) => ({ ok: false, statusCode, code });

async function renderPage(search: Record<string, string> = {}, role = "owner") {
  mocks.getSessionView.mockResolvedValue({ profile: { role } });
  mocks.loadPanelSession.mockResolvedValue(null);
  return render(await ImportPage({ searchParams: Promise.resolve(search) }));
}

describe("G14 · pantalla de importacion", () => {
  it("dueño: titulo, pasos y las dos primeras tarjetas; accesible", async () => {
    const { container } = await renderPage();
    expect(
      screen.getByRole("heading", { name: "Importar desde una planilla", level: 1 }),
    ).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Pasos de la importación" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "1 · Descargá la plantilla" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "2 · Subí tu planilla" })).toBeTruthy();
    expect(mocks.loadImportJob).not.toHaveBeenCalled();
    expect(await seriousViolations(container)).toEqual([]);
  });

  it("el agente ve «No tenés permiso para ver esta pantalla» y no se lee nada de la API", async () => {
    await renderPage({ importacion: importId }, "agent");
    expect(screen.getByText("No tenés permiso para ver esta pantalla")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "1 · Descargá la plantilla" })).toBeNull();
    expect(mocks.loadImportJob).not.toHaveBeenCalled();
  });

  it("la API manda: un 403 al leer la importacion tambien explica el permiso", async () => {
    mocks.loadImportJob.mockResolvedValue(failed(403, "FORBIDDEN"));
    await renderPage({ importacion: importId });
    expect(screen.getByText("No tenés permiso para ver esta pantalla")).toBeTruthy();
  });

  it("con ?importacion= vuelve a la vista previa de esa importacion", async () => {
    mocks.loadImportJob.mockResolvedValue({ ok: true, data: cleanJob() });
    await renderPage({ importacion: importId });
    expect(mocks.loadImportJob).toHaveBeenCalledWith(
      importId,
      `/panel/gestion/importar?importacion=${importId}`,
    );
    expect(screen.getByRole("heading", { name: "3 · Revisá antes de confirmar" })).toBeTruthy();
  });

  it("un id que no es un UUID se ignora; uno de otra inmobiliaria (404) avisa y deja subir", async () => {
    await renderPage({ importacion: "no-es-un-id" });
    expect(mocks.loadImportJob).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "2 · Subí tu planilla" })).toBeTruthy();
    document.body.innerHTML = "";

    mocks.loadImportJob.mockResolvedValue(failed(404));
    await renderPage({ importacion: importId });
    expect(screen.getByText(/No encontramos esa importación/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "2 · Subí tu planilla" })).toBeTruthy();
  });

  it("modulo apagado y error de lectura son estados propios", async () => {
    mocks.loadImportJob.mockResolvedValue(failed(403, "FEATURE_NOT_AVAILABLE"));
    await renderPage({ importacion: importId });
    expect(screen.getByText("La gestión inmobiliaria no está habilitada")).toBeTruthy();
    document.body.innerHTML = "";

    mocks.loadImportJob.mockResolvedValue(failed(500));
    await renderPage({ importacion: importId });
    expect(screen.getByText("No pudimos cargar los datos")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Reintentar" })).toBeTruthy();
  });

  it("un aviso de descarga fallida se muestra arriba", async () => {
    await renderPage({ aviso: "red" });
    expect(screen.getByRole("alert").textContent).toMatch(
      /No pudimos conectarnos para bajar la plantilla/,
    );
  });

  it("cargando: region con nombre accesible", async () => {
    const { container } = render(<ImportLoading />);
    expect(screen.getByText("Cargando la importación")).toBeTruthy();
    expect(await seriousViolations(container)).toEqual([]);
  });
});
