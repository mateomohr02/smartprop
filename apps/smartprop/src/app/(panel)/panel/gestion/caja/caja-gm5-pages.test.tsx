// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cashBoxes,
  coverage,
  coverageCurrency,
  deficitCurrency,
  transferDto,
} from "@/modules/management/cash/transfer-fixtures";
import { seriousViolations } from "@/test/axe";

const mocks = vi.hoisted(() => ({
  loadCashAccounts: vi.fn(),
  loadCashTransfers: vi.fn(),
  loadCoverage: vi.fn(),
  loadPanelSession: vi.fn(),
  getSessionView: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/",
}));
vi.mock("@/lib/auth/session", () => ({ getSessionView: mocks.getSessionView }));
vi.mock("@/modules/management/cash/server/loaders", () => ({
  loadCashAccounts: mocks.loadCashAccounts,
  loadCashTransfers: mocks.loadCashTransfers,
  loadCoverage: mocks.loadCoverage,
}));
vi.mock("@/modules/shell/server/loaders", () => ({
  loadPanelSession: mocks.loadPanelSession,
  sessionTimezone: () => "America/Argentina/Cordoba",
}));
vi.mock("@/modules/management/cash/actions/transfers.actions", () => ({
  createCashTransferAction: vi.fn(),
  reverseCashTransferAction: vi.fn(),
}));

import CoverageLoading from "./cobertura/loading";
import CoveragePage from "./cobertura/page";
import TransfersLoading from "./traspasos/loading";
import TransfersPage from "./traspasos/page";

afterEach(() => vi.clearAllMocks());

const failed = (statusCode: number, code?: string) => ({ ok: false, statusCode, code });
const paged = (items: unknown[]) => ({
  ok: true,
  data: { items, page: 1, pageSize: 20, total: items.length, totalPages: 1 },
});

async function renderTransfers(role: "owner" | "admin" | "agent" = "owner", search = {}) {
  mocks.getSessionView.mockResolvedValue({ profile: { role } });
  mocks.loadPanelSession.mockResolvedValue(null);
  return render(await TransfersPage({ searchParams: Promise.resolve(search) }));
}

describe("G10 · pantalla de traspasos", () => {
  function happy() {
    mocks.loadCashAccounts.mockResolvedValue({ ok: true, data: cashBoxes() });
    mocks.loadCoverage.mockResolvedValue({ ok: true, data: coverage(coverageCurrency()) });
    mocks.loadCashTransfers.mockResolvedValue(paged([transferDto(1)]));
  }

  it("lista los traspasos con las secciones de caja; es accesible", async () => {
    happy();
    const view = await renderTransfers();
    expect(screen.getByRole("heading", { name: "Traspasos entre cajas", level: 1 })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Traspasos" }).getAttribute("aria-current")).toBe(
      "true",
    );
    expect(screen.getByRole("link", { name: "Cobertura de terceros" })).toBeTruthy();
    expect(screen.getAllByRole("row")).toHaveLength(2);
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("el rango de fechas al revés se avisa y no se aplica", async () => {
    happy();
    await renderTransfers("owner", { desde: "2026-11-20", hasta: "2026-11-01" });
    expect(screen.getByText(/no puede ser posterior/)).toBeTruthy();
    expect(mocks.loadCashTransfers.mock.calls[0]![0]).toBe("");
  });

  it("estado vacío", async () => {
    happy();
    mocks.loadCashTransfers.mockResolvedValue(paged([]));
    await renderTransfers();
    expect(screen.getByText("Todavía no hiciste traspasos")).toBeTruthy();
  });

  it("si la cobertura falla la pantalla sigue funcionando", async () => {
    happy();
    mocks.loadCoverage.mockResolvedValue(failed(500));
    await renderTransfers();
    expect(screen.getByRole("button", { name: "Retirar fondos propios" })).toBeTruthy();
  });

  it("bloqueado por plan", async () => {
    happy();
    mocks.loadCashTransfers.mockResolvedValue(failed(403, "FEATURE_NOT_AVAILABLE"));
    await renderTransfers();
    expect(screen.getByText("La gestión inmobiliaria no está habilitada")).toBeTruthy();
  });

  it("un agente recibe 403 y no ve botones", async () => {
    happy();
    mocks.loadCashTransfers.mockResolvedValue(failed(403, "FORBIDDEN"));
    await renderTransfers("agent");
    expect(screen.getByText("No tenés permiso para ver esta pantalla")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Nuevo traspaso" })).toBeNull();
  });

  it("error de la API con reintento", async () => {
    happy();
    mocks.loadCashTransfers.mockResolvedValue(failed(500));
    await renderTransfers();
    expect(screen.getByRole("link", { name: "Reintentar" })).toBeTruthy();
  });

  it("estado cargando", async () => {
    const view = render(<TransfersLoading />);
    expect(screen.getByText("Cargando traspasos")).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });
});

describe("G10 · pantalla de cobertura", () => {
  async function renderCoverage(role: "owner" | "admin" | "agent" = "owner") {
    mocks.getSessionView.mockResolvedValue({ profile: { role } });
    return render(await CoveragePage());
  }

  it("muestra la cobertura por moneda; es accesible", async () => {
    mocks.loadCoverage.mockResolvedValue({ ok: true, data: coverage(coverageCurrency()) });
    const view = await renderCoverage();
    expect(
      screen.getByRole("heading", { name: "Cobertura de fondos de terceros", level: 1 }),
    ).toBeTruthy();
    expect(screen.getByRole("region", { name: "Cobertura en ARS" })).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("con déficit lo muestra", async () => {
    mocks.loadCoverage.mockResolvedValue({ ok: true, data: coverage(deficitCurrency()) });
    await renderCoverage();
    expect(screen.getByText("Faltan fondos de terceros")).toBeTruthy();
  });

  it("estado vacío", async () => {
    mocks.loadCoverage.mockResolvedValue({ ok: true, data: coverage() });
    await renderCoverage();
    expect(screen.getByText("No hay fondos de terceros para cubrir")).toBeTruthy();
  });

  it("bloqueado por plan, sin permiso y error", async () => {
    mocks.loadCoverage.mockResolvedValue(failed(403, "FEATURE_NOT_AVAILABLE"));
    const first = await renderCoverage();
    expect(screen.getByText("La gestión inmobiliaria no está habilitada")).toBeTruthy();
    first.unmount();
    mocks.loadCoverage.mockResolvedValue(failed(403, "FORBIDDEN"));
    const second = await renderCoverage("agent");
    expect(screen.getByText("No tenés permiso para ver esta pantalla")).toBeTruthy();
    second.unmount();
    mocks.loadCoverage.mockResolvedValue(failed(500));
    await renderCoverage();
    expect(screen.getByRole("link", { name: "Reintentar" })).toBeTruthy();
  });

  it("estado cargando", () => {
    render(<CoverageLoading />);
    expect(screen.getByText("Cargando cobertura")).toBeTruthy();
  });
});
