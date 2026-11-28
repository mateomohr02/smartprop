// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { cashAccountDto, ledgerLine, uuid } from "@/test/management-cash";

const mocks = vi.hoisted(() => ({
  loadCashAccounts: vi.fn(),
  loadCashMovements: vi.fn(),
  getSessionView: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/",
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/lib/auth/session", () => ({ getSessionView: mocks.getSessionView }));
vi.mock("@/modules/management/cash/server/loaders", () => ({
  loadCashAccounts: mocks.loadCashAccounts,
  loadCashMovements: mocks.loadCashMovements,
}));
vi.mock("@/modules/management/cash/actions/cash.actions", () => ({
  createCashAccountAction: vi.fn(),
  updateCashAccountAction: vi.fn(),
}));

import CashBoxLoading from "./loading";
import CashBoxPage from "./page";
import CashMovementsLoading from "./[id]/loading";
import CashAccountNotFound from "./[id]/not-found";
import CashMovementsPage from "./[id]/page";

afterEach(() => vi.clearAllMocks());

const failed = (statusCode: number, code?: string) => ({ ok: false, statusCode, code });
const paged = (items: unknown[], over: Record<string, unknown> = {}) => ({
  ok: true,
  data: { items, page: 1, pageSize: 20, total: items.length, totalPages: 1, ...over },
});

async function renderBox(role: "owner" | "admin" | "agent" = "owner") {
  mocks.getSessionView.mockResolvedValue({ profile: { role } });
  return render(await CashBoxPage());
}

describe("G10 · pantalla de caja y bancos", () => {
  it("lista las cajas con saldo y el botón de alta; es accesible", async () => {
    mocks.loadCashAccounts.mockResolvedValue({
      ok: true,
      data: [cashAccountDto(1), cashAccountDto(2)],
    });
    const view = await renderBox();
    expect(screen.getByRole("heading", { name: "Caja y bancos", level: 1 })).toBeTruthy();
    expect(screen.getAllByRole("row")).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Nueva caja" })).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("estado vacío", async () => {
    mocks.loadCashAccounts.mockResolvedValue({ ok: true, data: [] });
    await renderBox();
    expect(screen.getByText("Todavía no cargaste cajas")).toBeTruthy();
  });

  it("bloqueado por plan (FEATURE_NOT_AVAILABLE)", async () => {
    mocks.loadCashAccounts.mockResolvedValue(failed(403, "FEATURE_NOT_AVAILABLE"));
    await renderBox();
    expect(screen.getByText("La gestión inmobiliaria no está habilitada")).toBeTruthy();
  });

  it("un agente recibe 403 de la API: se explica, sin botones", async () => {
    mocks.loadCashAccounts.mockResolvedValue(failed(403, "FORBIDDEN"));
    await renderBox("agent");
    expect(screen.getByText("No tenés permiso para ver esta pantalla")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Nueva caja" })).toBeNull();
  });

  it("error de carga con reintento", async () => {
    mocks.loadCashAccounts.mockResolvedValue(failed(500));
    await renderBox();
    expect(screen.getByRole("alert").textContent).toMatch(/No pudimos cargar los datos/);
    expect(screen.getByRole("link", { name: "Reintentar" }).getAttribute("href")).toBe(
      "/panel/gestion/caja",
    );
  });

  it("cargando", () => {
    render(<CashBoxLoading />);
    expect(screen.getByRole("status").textContent).toBe("Cargando cajas y bancos");
  });
});

async function renderMovements(search: Record<string, string> = {}, id = uuid(1)) {
  return render(
    await CashMovementsPage({
      params: Promise.resolve({ id }),
      searchParams: Promise.resolve(search),
    }),
  );
}

describe("G10 · movimientos de una caja", () => {
  it("tabla con entradas y salidas, saldo de la caja y paginación en la URL", async () => {
    mocks.loadCashAccounts.mockResolvedValue({
      ok: true,
      data: [cashAccountDto(1, { name: "Caja de oficina", balance: 3_000_000 })],
    });
    mocks.loadCashMovements.mockResolvedValue(
      paged(
        [
          ledgerLine(1, { direction: "debit", amount: 5_000_000 }),
          ledgerLine(2, { direction: "credit", amount: 2_000_000, kind: "deposit_returned" }),
        ],
        { total: 45, totalPages: 3 },
      ),
    );
    const view = await renderMovements({ desde: "2026-11-01" });
    expect(
      screen.getByRole("heading", { name: "Movimientos de Caja de oficina", level: 1 }),
    ).toBeTruthy();
    expect(screen.getByText("$ 30.000,00")).toBeTruthy();
    expect(screen.getAllByRole("row")).toHaveLength(3);
    expect(screen.getByText("Cobro de alquiler")).toBeTruthy();
    expect(screen.getByText("Depósito en garantía devuelto")).toBeTruthy();
    expect(mocks.loadCashMovements).toHaveBeenCalledWith(
      uuid(1),
      "?from=2026-11-01",
      `/panel/gestion/caja/${uuid(1)}?desde=2026-11-01`,
    );
    expect(screen.getByRole("link", { name: "Siguiente" }).getAttribute("href")).toBe(
      `/panel/gestion/caja/${uuid(1)}?desde=2026-11-01&pagina=2`,
    );
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("vacío y vacío con filtro", async () => {
    mocks.loadCashAccounts.mockResolvedValue({ ok: true, data: [cashAccountDto(1)] });
    mocks.loadCashMovements.mockResolvedValue(paged([], { totalPages: 0 }));
    const { unmount } = await renderMovements();
    expect(screen.getByText("Esta caja todavía no tiene movimientos")).toBeTruthy();
    unmount();
    await renderMovements({ hasta: "2026-11-30" });
    expect(screen.getByText("No hay movimientos en esas fechas")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Quitar filtro" })).toBeTruthy();
  });

  it("un rango al revés avisa y no filtra", async () => {
    mocks.loadCashAccounts.mockResolvedValue({ ok: true, data: [cashAccountDto(1)] });
    mocks.loadCashMovements.mockResolvedValue(paged([ledgerLine(1)]));
    await renderMovements({ desde: "2026-12-01", hasta: "2026-11-01" });
    expect(screen.getByText(/no puede ser posterior/)).toBeTruthy();
    expect(mocks.loadCashMovements.mock.calls[0]![1]).toBe("");
  });

  it("una caja de otra inmobiliaria o un id inválido: no encontrado, nunca 403", async () => {
    mocks.loadCashAccounts.mockResolvedValue({ ok: true, data: [cashAccountDto(1)] });
    mocks.loadCashMovements.mockResolvedValue(failed(404));
    await expect(renderMovements({}, uuid(9))).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(renderMovements({}, "no-es-un-id")).rejects.toThrow("NEXT_NOT_FOUND");
    mocks.loadCashMovements.mockResolvedValue(paged([]));
    await expect(renderMovements({}, uuid(9))).rejects.toThrow("NEXT_NOT_FOUND");
    render(<CashAccountNotFound />);
    expect(screen.getByRole("link", { name: "Volver a Caja y bancos" })).toBeTruthy();
  });

  it("403 de rol, bloqueado por plan, error y cargando", async () => {
    mocks.loadCashAccounts.mockResolvedValue(failed(403, "FORBIDDEN"));
    mocks.loadCashMovements.mockResolvedValue(failed(403, "FORBIDDEN"));
    const { unmount } = await renderMovements();
    expect(screen.getByText("No tenés permiso para ver esta pantalla")).toBeTruthy();
    unmount();

    mocks.loadCashAccounts.mockResolvedValue(failed(403, "FEATURE_NOT_AVAILABLE"));
    mocks.loadCashMovements.mockResolvedValue(failed(403, "FEATURE_NOT_AVAILABLE"));
    const second = await renderMovements();
    expect(screen.getByText("La gestión inmobiliaria no está habilitada")).toBeTruthy();
    second.unmount();

    mocks.loadCashAccounts.mockResolvedValue(failed(500));
    mocks.loadCashMovements.mockResolvedValue(failed(500));
    const third = await renderMovements();
    expect(screen.getByRole("alert")).toBeTruthy();
    third.unmount();

    render(<CashMovementsLoading />);
    expect(screen.getByRole("status").textContent).toBe("Cargando movimientos");
  });
});
