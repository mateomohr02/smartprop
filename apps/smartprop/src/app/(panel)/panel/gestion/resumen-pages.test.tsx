// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { coverageDto, overviewDto, settingsDto } from "@/modules/management/overview/fixtures";

const mocks = vi.hoisted(() => ({
  loadOverview: vi.fn(),
  loadCoverage: vi.fn(),
  loadSettings: vi.fn(),
  loadPanelSession: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/",
}));
vi.mock("@/modules/management/overview/server/loaders", () => ({
  loadOverview: mocks.loadOverview,
}));
vi.mock("@/modules/management/cash/server/loaders", () => ({ loadCoverage: mocks.loadCoverage }));
vi.mock("@/modules/management/settings/server/loaders", () => ({
  loadSettings: mocks.loadSettings,
}));
vi.mock("@/modules/shell/server/loaders", () => ({ loadPanelSession: mocks.loadPanelSession }));
vi.mock("@/modules/management/settings/actions/settings.actions", () => ({
  updateSettingsAction: vi.fn(),
}));

import ManagementHome from "./page";
import OverviewLoading from "./loading";
import SettingsPage from "./configuracion/page";
import SettingsLoading from "./configuracion/loading";

afterEach(() => vi.clearAllMocks());

const failed = (statusCode: number, code?: string) => ({ ok: false, statusCode, code });

describe("G1 · resumen de la gestión (pantalla)", () => {
  it("lee el resumen y la cobertura y los muestra", async () => {
    mocks.loadOverview.mockResolvedValue({ ok: true, data: overviewDto() });
    mocks.loadCoverage.mockResolvedValue({ ok: true, data: coverageDto() });
    const view = render(await ManagementHome());
    expect(screen.getByRole("heading", { level: 1, name: "Resumen de gestión" })).toBeTruthy();
    expect(mocks.loadOverview).toHaveBeenCalledWith("/panel/gestion");
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("un agente (403) recibe la explicación de que no tiene permiso", async () => {
    mocks.loadOverview.mockResolvedValue(failed(403, "FORBIDDEN"));
    mocks.loadCoverage.mockResolvedValue(failed(403, "FORBIDDEN"));
    render(await ManagementHome());
    expect(screen.getByText("No tenés permiso para ver esta pantalla")).toBeTruthy();
  });

  it("sin la feature muestra el estado «sin feature»", async () => {
    mocks.loadOverview.mockResolvedValue(failed(403, "FEATURE_NOT_AVAILABLE"));
    mocks.loadCoverage.mockResolvedValue(failed(403, "FEATURE_NOT_AVAILABLE"));
    render(await ManagementHome());
    expect(screen.getByText("La gestión inmobiliaria no está habilitada")).toBeTruthy();
  });

  it("un fallo del servidor muestra el error con reintento", async () => {
    mocks.loadOverview.mockResolvedValue(failed(500));
    mocks.loadCoverage.mockResolvedValue(failed(500));
    render(await ManagementHome());
    expect(screen.getByRole("alert").textContent).toMatch(/No pudimos cargar el resumen/);
    expect(screen.getByRole("link", { name: "Reintentar" }).getAttribute("href")).toBe(
      "/panel/gestion",
    );
  });

  it("si solo falla la cobertura, el resumen se muestra igual", async () => {
    mocks.loadOverview.mockResolvedValue({ ok: true, data: overviewDto() });
    mocks.loadCoverage.mockResolvedValue(failed(500));
    render(await ManagementHome());
    expect(screen.getByText(/No pudimos leer la cobertura/)).toBeTruthy();
    expect(screen.getByText("Deuda vencida")).toBeTruthy();
  });

  it("estado cargando accesible", () => {
    render(<OverviewLoading />);
    expect(screen.getAllByRole("status").length).toBeGreaterThan(0);
  });
});

describe("G15 · configuración (pantalla)", () => {
  it("el dueño edita", async () => {
    mocks.loadSettings.mockResolvedValue({ ok: true, data: settingsDto() });
    mocks.loadPanelSession.mockResolvedValue({ role: "owner" });
    const view = render(await SettingsPage());
    expect(
      screen.getByRole("heading", { level: 1, name: "Configuración de la gestión" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Guardar la configuración" })).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("el administrador la ve de solo lectura", async () => {
    mocks.loadSettings.mockResolvedValue({ ok: true, data: settingsDto() });
    mocks.loadPanelSession.mockResolvedValue({ role: "admin" });
    render(await SettingsPage());
    expect(screen.queryByRole("button", { name: "Guardar la configuración" })).toBeNull();
    expect(screen.getByText(/Solo el dueño de la inmobiliaria puede cambiar/)).toBeTruthy();
  });

  it("si no se conoce la sesión, tampoco se ofrece guardar (la API igual decide)", async () => {
    mocks.loadSettings.mockResolvedValue({ ok: true, data: settingsDto() });
    mocks.loadPanelSession.mockResolvedValue(null);
    render(await SettingsPage());
    expect(screen.queryByRole("button", { name: "Guardar la configuración" })).toBeNull();
  });

  it("un agente (403) recibe la explicación; un 5xx, el error con reintento", async () => {
    mocks.loadPanelSession.mockResolvedValue({ role: "agent" });
    mocks.loadSettings.mockResolvedValue(failed(403, "FORBIDDEN"));
    const { unmount } = render(await SettingsPage());
    expect(screen.getByText("No tenés permiso para ver esta pantalla")).toBeTruthy();
    unmount();
    mocks.loadSettings.mockResolvedValue(failed(500));
    render(await SettingsPage());
    expect(screen.getByRole("alert").textContent).toMatch(/No pudimos cargar la configuración/);
  });

  it("estado cargando accesible", () => {
    render(<SettingsLoading />);
    expect(screen.getAllByRole("status").length).toBeGreaterThan(0);
  });
});
