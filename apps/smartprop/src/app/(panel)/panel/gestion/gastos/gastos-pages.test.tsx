// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { expenseDto, expenseSummary, uuid } from "@/modules/management/expenses/fixtures";
import { seriousViolations } from "@/test/axe";
import { cashAccountDto } from "@/test/management-cash";

const mocks = vi.hoisted(() => ({
  loadExpenses: vi.fn(),
  loadExpense: vi.fn(),
  loadCashAccounts: vi.fn(),
  loadPanelSession: vi.fn(),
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
vi.mock("@/modules/management/expenses/server/loaders", () => ({
  loadExpenses: mocks.loadExpenses,
  loadExpense: mocks.loadExpense,
}));
vi.mock("@/modules/management/cash/server/loaders", () => ({
  loadCashAccounts: mocks.loadCashAccounts,
}));
vi.mock("@/modules/shell/server/loaders", () => ({
  loadPanelSession: mocks.loadPanelSession,
  sessionTimezone: () => "America/Argentina/Cordoba",
}));
vi.mock("@/modules/management/expenses/actions/expenses.actions", () => ({
  createExpenseAction: vi.fn(),
  payExpenseAction: vi.fn(),
  voidExpenseAction: vi.fn(),
  searchSuppliersAction: vi.fn(),
  listPropertyLeasesAction: vi.fn(),
}));
vi.mock("@/modules/management/leases/actions/lease.actions", () => ({
  searchManagedPropertiesAction: vi.fn(),
}));

import ExpensesLoading from "./loading";
import ExpensesPage from "./page";
import ExpensePage from "./[id]/page";
import ExpenseLoading from "./[id]/loading";
import ExpenseNotFound from "./[id]/not-found";
import NewExpenseLoading from "./nuevo/loading";
import NewExpensePage from "./nuevo/page";

afterEach(() => vi.clearAllMocks());

const failed = (statusCode: number, code?: string) => ({ ok: false, statusCode, code });
const paged = (items: unknown[], over: Record<string, unknown> = {}) => ({
  ok: true,
  data: { items, page: 1, pageSize: 20, total: items.length, totalPages: 1, ...over },
});

async function renderList(search: Record<string, string> = {}) {
  return render(await ExpensesPage({ searchParams: Promise.resolve(search) }));
}

describe("G9 · lista de gastos", () => {
  it("lista los gastos con el botón de alta; es accesible", async () => {
    mocks.loadExpenses.mockResolvedValue(paged([expenseSummary(1), expenseSummary(2)]));
    const view = await renderList();
    expect(screen.getByRole("heading", { name: "Gastos", level: 1 })).toBeTruthy();
    expect(screen.getAllByRole("row")).toHaveLength(3);
    expect(screen.getByRole("link", { name: "Registrar gasto" })).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("estado vacío", async () => {
    mocks.loadExpenses.mockResolvedValue(paged([]));
    await renderList();
    expect(screen.getByText("Todavía no registraste gastos")).toBeTruthy();
  });

  it("sin resultados con un filtro de estado", async () => {
    mocks.loadExpenses.mockResolvedValue(paged([]));
    await renderList({ estado: "paid" });
    expect(screen.getByText("No hay gastos con ese filtro")).toBeTruthy();
    expect(mocks.loadExpenses.mock.calls[0]![0]).toBe("?status=paid");
  });

  it("llega filtrado por inmueble desde otra pantalla y permite quitar el filtro", async () => {
    mocks.loadExpenses.mockResolvedValue(paged([expenseSummary(1)]));
    await renderList({ inmueble: uuid(2), proveedor: "no-es-un-id" });
    expect(mocks.loadExpenses.mock.calls[0]![0]).toBe(`?propertyId=${uuid(2)}`);
    expect(screen.getByRole("link", { name: "Ver todos los gastos" })).toBeTruthy();
  });

  it("bloqueado por plan (FEATURE_NOT_AVAILABLE)", async () => {
    mocks.loadExpenses.mockResolvedValue(failed(403, "FEATURE_NOT_AVAILABLE"));
    await renderList();
    expect(screen.getByText("La gestión inmobiliaria no está habilitada")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Registrar gasto" })).toBeNull();
  });

  it("un agente recibe 403: se explica, sin botón de alta", async () => {
    mocks.loadExpenses.mockResolvedValue(failed(403, "FORBIDDEN"));
    await renderList();
    expect(screen.getByText("No tenés permiso para ver esta pantalla")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Registrar gasto" })).toBeNull();
  });

  it("error de la API con reintento", async () => {
    mocks.loadExpenses.mockResolvedValue(failed(500));
    await renderList();
    expect(screen.getByRole("link", { name: "Reintentar" })).toBeTruthy();
  });

  it("estado cargando", async () => {
    const view = render(<ExpensesLoading />);
    expect(screen.getByText("Cargando gastos")).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });
});

describe("G9 · alta de gasto (pantalla)", () => {
  async function renderNew(role: "owner" | "admin" | "agent" = "owner") {
    mocks.getSessionView.mockResolvedValue({ profile: { role } });
    mocks.loadPanelSession.mockResolvedValue(null);
    return render(await NewExpensePage());
  }

  it("muestra el formulario con las cajas", async () => {
    mocks.loadCashAccounts.mockResolvedValue({ ok: true, data: [cashAccountDto(1)] });
    const view = await renderNew();
    expect(screen.getByRole("heading", { name: "Registrar gasto", level: 1 })).toBeTruthy();
    expect(screen.getByLabelText("Descripción")).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("si no se pueden leer las cajas el formulario sigue disponible", async () => {
    mocks.loadCashAccounts.mockResolvedValue(failed(500));
    await renderNew();
    expect(screen.getByLabelText("Descripción")).toBeTruthy();
  });

  it("un agente no ve el formulario", async () => {
    mocks.loadCashAccounts.mockResolvedValue(failed(403, "FORBIDDEN"));
    await renderNew("agent");
    expect(screen.getByText("No tenés permiso para ver esta pantalla")).toBeTruthy();
    expect(screen.queryByLabelText("Descripción")).toBeNull();
  });

  it("estado cargando", () => {
    render(<NewExpenseLoading />);
    expect(screen.getByText("Cargando gastos")).toBeTruthy();
  });
});

describe("G9 · ficha de un gasto (pantalla)", () => {
  async function renderDetail(id = uuid(11)) {
    mocks.loadPanelSession.mockResolvedValue(null);
    mocks.loadCashAccounts.mockResolvedValue({ ok: true, data: [cashAccountDto(1)] });
    return render(await ExpensePage({ params: Promise.resolve({ id }) }));
  }

  it("muestra la ficha con pagar y anular; es accesible", async () => {
    mocks.loadExpense.mockResolvedValue({ ok: true, data: expenseDto() });
    const view = await renderDetail();
    expect(screen.getByRole("button", { name: "Pagar" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Anular" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Partes por propietario" })).toBeTruthy();
    // El h1 identifica el gasto (no repite «Gastos»).
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      `Gasto: ${expenseDto().description}`,
    );
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("un gasto de otra inmobiliaria responde 404", async () => {
    mocks.loadExpense.mockResolvedValue(failed(404));
    await expect(renderDetail()).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("un id que no es un uuid responde 404 sin llamar a la API", async () => {
    await expect(renderDetail("no-es-un-id")).rejects.toThrow("NEXT_NOT_FOUND");
    expect(mocks.loadExpense).not.toHaveBeenCalled();
  });

  it("403 de un agente y error de la API", async () => {
    mocks.loadExpense.mockResolvedValue(failed(403, "FORBIDDEN"));
    await renderDetail();
    expect(screen.getByText("No tenés permiso para ver esta pantalla")).toBeTruthy();
  });

  it("error de la API con reintento", async () => {
    mocks.loadExpense.mockResolvedValue(failed(500));
    await renderDetail();
    expect(screen.getByRole("link", { name: "Reintentar" })).toBeTruthy();
  });

  it("estados cargando y no encontrado", () => {
    render(<ExpenseLoading />);
    expect(screen.getByText("Cargando gasto")).toBeTruthy();
    render(<ExpenseNotFound />);
    expect(screen.getByRole("link", { name: "Volver a gastos" })).toBeTruthy();
  });
});
