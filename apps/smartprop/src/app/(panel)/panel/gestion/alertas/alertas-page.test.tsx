// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { overdueAlert, page, proposedAlert, summaryDto } from "@/test/management-gm3";

const mocks = vi.hoisted(() => ({
  loadAlerts: vi.fn(),
  loadAlertSummary: vi.fn(),
  loadPanelSession: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/",
}));
vi.mock("@/modules/management/alerts/server/loaders", () => mocks);
vi.mock("@/modules/shell/server/loaders", () => ({
  loadPanelSession: mocks.loadPanelSession,
  sessionTimezone: () => "America/Argentina/Cordoba",
}));
vi.mock("@/modules/management/alerts/actions/alerts.actions", () => ({
  dismissAlertAction: vi.fn(),
}));

import AlertsLoading from "./loading";
import AlertsPage from "./page";

afterEach(() => vi.clearAllMocks());

const failed = (statusCode: number, code?: string) => ({
  ok: false,
  statusCode,
  code,
  locked: false,
});

async function renderPage(search: Record<string, string> = {}) {
  mocks.loadPanelSession.mockResolvedValue(null);
  return render(await AlertsPage({ searchParams: Promise.resolve(search) }));
}

describe("G12 · alertas", () => {
  it("resumen, filtros por estado y gravedad, y la lista", async () => {
    mocks.loadAlerts.mockResolvedValue({ ok: true, data: page([overdueAlert(), proposedAlert()]) });
    mocks.loadAlertSummary.mockResolvedValue({ ok: true, data: summaryDto() });
    const view = await renderPage();
    expect(screen.getByRole("heading", { name: "Alertas", level: 1 })).toBeTruthy();
    expect(screen.getByText("3 alertas abiertas")).toBeTruthy();
    const filters = within(screen.getAllByRole("search")[0]!);
    expect((filters.getByLabelText("Estado") as HTMLSelectElement).value).toBe("open");
    expect(filters.getByLabelText("Gravedad")).toBeTruthy();
    expect(filters.getByLabelText("Tipo")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Filtros/ })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /Descartar la alerta/ })).toHaveLength(2);
    expect(mocks.loadAlerts).toHaveBeenCalledWith("?status=open", "/panel/gestion/alertas");
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("los filtros de la URL llegan a la API", async () => {
    mocks.loadAlerts.mockResolvedValue({
      ok: true,
      data: page([{ ...overdueAlert(), status: "dismissed" as const }]),
    });
    mocks.loadAlertSummary.mockResolvedValue({ ok: true, data: summaryDto() });
    await renderPage({ estado: "dismissed", gravedad: "critical", tipo: "overdue" });
    expect(mocks.loadAlerts).toHaveBeenCalledWith(
      "?status=dismissed&severity=critical&type=overdue",
      expect.any(String),
    );
    // Una alerta descartada ya no se puede descartar.
    expect(screen.queryByRole("button", { name: /Descartar/ })).toBeNull();
  });

  it("vacío sin filtros: todo en orden; con filtros: permite quitarlos", async () => {
    mocks.loadAlerts.mockResolvedValue({ ok: true, data: page([]) });
    mocks.loadAlertSummary.mockResolvedValue({
      ok: true,
      data: summaryDto({ total: 0, bySeverity: { info: 0, warning: 0, critical: 0 } }),
    });
    const empty = await renderPage();
    expect(screen.getByText("No hay alertas abiertas", { selector: "p" })).toBeTruthy();
    empty.unmount();
    await renderPage({ gravedad: "critical" });
    expect(screen.getByText("No hay alertas con esos filtros")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Quitar los filtros" }).getAttribute("href")).toBe(
      "/panel/gestion/alertas",
    );
  });

  it("si falla el resumen, la lista igual se muestra", async () => {
    mocks.loadAlerts.mockResolvedValue({ ok: true, data: page([overdueAlert()]) });
    mocks.loadAlertSummary.mockResolvedValue(failed(500));
    await renderPage();
    expect(screen.queryByText("Resumen de alertas abiertas")).toBeNull();
    expect(screen.getByText("Cuotas vencidas", { selector: "h3" })).toBeTruthy();
  });

  it("error, plan bloqueado y permisos (el agente recibe 403 de la API)", async () => {
    mocks.loadAlertSummary.mockResolvedValue(failed(500));
    mocks.loadAlerts.mockResolvedValueOnce(failed(503));
    const error = await renderPage();
    expect(screen.getByRole("alert").textContent).toContain("No pudimos cargar las alertas");
    error.unmount();
    mocks.loadAlerts.mockResolvedValueOnce(failed(403, "FEATURE_NOT_AVAILABLE"));
    const plan = await renderPage();
    expect(
      screen.getByRole("heading", { name: "La gestión inmobiliaria no está habilitada" }),
    ).toBeTruthy();
    plan.unmount();
    mocks.loadAlerts.mockResolvedValueOnce(failed(403));
    await renderPage();
    expect(
      screen.getByRole("heading", { name: "No tenés permiso para ver esta pantalla" }),
    ).toBeTruthy();
  });

  it("cargando", () => {
    render(<AlertsLoading />);
    expect(screen.getByRole("status").textContent).toBe("Cargando las alertas");
  });
});
