// @vitest-environment jsdom
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  OWNER,
  SETTLEMENT_ID,
  issuedSettlement,
  pendingOwner,
  settlementDetail,
  summary,
  uuid,
} from "@/modules/management/settlements/fixtures";
import { seriousViolations } from "@/test/axe";

const mocks = vi.hoisted(() => ({
  loadSettlements: vi.fn(),
  loadSettlement: vi.fn(),
  loadOwnerPending: vi.fn(),
  loadPeople: vi.fn(),
  loadCashAccounts: vi.fn(),
  loadPanelSession: vi.fn(),
  getSessionView: vi.fn(),
  createSettlementAction: vi.fn(),
}));
const push = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh: vi.fn() }),
  usePathname: () => "/",
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/lib/auth/session", () => ({ getSessionView: mocks.getSessionView }));
vi.mock("@/modules/shell/server/loaders", () => ({
  loadPanelSession: mocks.loadPanelSession,
  sessionTimezone: () => "America/Argentina/Cordoba",
}));
vi.mock("@/modules/management/settlements/server/loaders", () => ({
  loadSettlements: mocks.loadSettlements,
  loadSettlement: mocks.loadSettlement,
  loadOwnerPending: mocks.loadOwnerPending,
}));
vi.mock("@/modules/management/people/server/loaders", () => ({ loadPeople: mocks.loadPeople }));
vi.mock("@/modules/management/cash/server/loaders", () => ({
  loadCashAccounts: mocks.loadCashAccounts,
}));
vi.mock("@/modules/management/settlements/actions/settlements.actions", () => ({
  createSettlementAction: mocks.createSettlementAction,
  setExclusionsAction: vi.fn(),
  issueSettlementAction: vi.fn(),
  paySettlementAction: vi.fn(),
  voidSettlementAction: vi.fn(),
  reverseSettlementPaymentAction: vi.fn(),
  resendSettlementEmailAction: vi.fn(),
  getSettlementPdfLinkAction: vi.fn(),
}));

import SettlementsLoading from "./loading";
import SettlementNotFound from "./not-found";
import SettlementsPage from "./page";
import NewSettlementPage from "./nueva/page";
import SettlementDetailPage from "./[id]/page";
import SettlementDetailLoading from "./[id]/loading";

afterEach(() => vi.clearAllMocks());

const failed = (statusCode: number, code?: string) => ({ ok: false, statusCode, code });
const ok = <T,>(data: T) => ({ ok: true, data });
const page = (items: unknown[], over: Record<string, unknown> = {}) =>
  ok({ items, page: 1, pageSize: 20, total: items.length, totalPages: 1, ...over });

function as(role: "owner" | "admin" | "agent") {
  mocks.getSessionView.mockResolvedValue({ profile: { role } });
  mocks.loadPanelSession.mockResolvedValue(null);
}

describe("G8 · lista de liquidaciones", () => {
  it("lista las liquidaciones con estado, neto y el botón de crear; es accesible", async () => {
    as("owner");
    mocks.loadSettlements.mockResolvedValue(
      page([
        summary(1, { status: "paid", paidOn: "2026-11-18", emailedAt: "2026-11-16T13:00:00.000Z" }),
        summary(2, { status: "draft", number: null, issuedOn: null }),
        summary(3, { netAmount: -2_000_000 }),
      ]),
    );
    const view = render(await SettlementsPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByRole("heading", { name: "Liquidaciones", level: 1 })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Nueva liquidación" }).getAttribute("href")).toBe(
      "/panel/gestion/liquidaciones/nueva",
    );
    expect(screen.getAllByRole("row")).toHaveLength(4);
    expect(
      screen
        .getByRole("link", { name: "Ver Borrador de liquidación de Lucía Fernández" })
        .getAttribute("href"),
    ).toBe(`/panel/gestion/liquidaciones/${uuid(2)}`);
    const table = within(screen.getByRole("table"));
    expect(table.getByText("Pagada")).toBeTruthy();
    expect(table.getByText("Enviado")).toBeTruthy();
    expect(screen.getByText("-$ 20.000,00")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Anulada" })).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("pasa el filtro de estado y de propietario a la API", async () => {
    as("owner");
    mocks.loadSettlements.mockResolvedValue(page([summary(1)]));
    render(
      await SettlementsPage({
        searchParams: Promise.resolve({ estado: "issued", propietario: OWNER.id, pagina: "2" }),
      }),
    );
    expect(mocks.loadSettlements).toHaveBeenCalledWith(
      `?ownerPersonId=${OWNER.id}&status=issued&page=2`,
      expect.any(String),
    );
    expect(screen.getByRole("link", { name: "Ver todas" })).toBeTruthy();
  });

  it("vacío, sin resultados, error, sin permiso y bloqueado por plan", async () => {
    as("owner");
    mocks.loadSettlements.mockResolvedValue(page([]));
    const empty = render(await SettlementsPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByText("Todavía no hay liquidaciones")).toBeTruthy();
    empty.unmount();

    const none = render(
      await SettlementsPage({ searchParams: Promise.resolve({ estado: "void" }) }),
    );
    expect(screen.getByText("No hay liquidaciones con ese filtro")).toBeTruthy();
    none.unmount();

    mocks.loadSettlements.mockResolvedValue(failed(503));
    const broken = render(await SettlementsPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByRole("alert").textContent).toContain("No pudimos cargar las liquidaciones");
    expect(screen.getByRole("link", { name: "Reintentar" })).toBeTruthy();
    broken.unmount();

    as("agent");
    mocks.loadSettlements.mockResolvedValue(failed(403, "FORBIDDEN"));
    const forbidden = render(await SettlementsPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByText("No tenés permiso para ver esta pantalla")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Nueva liquidación" })).toBeNull();
    forbidden.unmount();

    as("owner");
    mocks.loadSettlements.mockResolvedValue(failed(403, "FEATURE_NOT_AVAILABLE"));
    render(await SettlementsPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByText("La gestión inmobiliaria no está habilitada")).toBeTruthy();
  });

  it("estado cargando accesible", () => {
    const view = render(<SettlementsLoading />);
    expect(screen.getByRole("status")).toBeTruthy();
    view.unmount();
    render(<SettlementDetailLoading />);
    expect(screen.getByRole("status")).toBeTruthy();
  });
});

describe("G8 · nueva liquidación y pendiente por propietario", () => {
  const owners = ok({
    items: [{ id: OWNER.id, name: OWNER.name, roles: ["owner"] }],
    page: 1,
    pageSize: 100,
    total: 1,
    totalPages: 1,
  });

  it("sin propietario elegido muestra el formulario y no consulta lo pendiente", async () => {
    as("owner");
    mocks.loadPeople.mockResolvedValue(owners);
    const view = render(await NewSettlementPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByRole("heading", { name: "Nueva liquidación", level: 1 })).toBeTruthy();
    expect(screen.getByLabelText("Propietario")).toBeTruthy();
    expect((screen.getByLabelText("Fecha de corte") as HTMLInputElement).value).toMatch(
      /^\d{4}-\d{2}-\d{2}$/,
    );
    expect(mocks.loadOwnerPending).not.toHaveBeenCalled();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("con propietario muestra cobros, gastos, arrastre y neto estimado; marca lo que queda fuera del corte", async () => {
    as("owner");
    mocks.loadPeople.mockResolvedValue(owners);
    mocks.loadOwnerPending.mockResolvedValue(ok(pendingOwner()));
    const view = render(
      await NewSettlementPage({
        searchParams: Promise.resolve({
          propietario: OWNER.id,
          moneda: "ARS",
          corte: "2026-11-15",
        }),
      }),
    );
    expect(mocks.loadOwnerPending).toHaveBeenCalledWith(
      OWNER.id,
      "ARS",
      "2026-11-15",
      expect.any(String),
    );
    expect(screen.getByRole("region", { name: /Pendiente de liquidar/ })).toBeTruthy();
    expect(screen.getByText("$ 464.750,00")).toBeTruthy();
    expect(screen.getByText("Fuera de la fecha de corte")).toBeTruthy();
    expect(screen.getByText("Arreglo de cerradura")).toBeTruthy();
    expect(screen.getByText("Resultado negativo de Liquidación 3")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Crear borrador" })).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("crear el borrador abre su detalle", async () => {
    as("owner");
    mocks.loadPeople.mockResolvedValue(owners);
    mocks.loadOwnerPending.mockResolvedValue(ok(pendingOwner()));
    mocks.createSettlementAction.mockResolvedValue(ok(settlementDetail()));
    const user = userEvent.setup();
    render(
      await NewSettlementPage({
        searchParams: Promise.resolve({ propietario: OWNER.id, corte: "2026-11-15" }),
      }),
    );
    await user.click(screen.getByRole("button", { name: "Crear borrador" }));
    await waitFor(() =>
      expect(mocks.createSettlementAction).toHaveBeenCalledWith({
        ownerPersonId: OWNER.id,
        currency: "ARS",
        cutoffDate: "2026-11-15",
      }),
    );
    expect(push).toHaveBeenCalledWith(`/panel/gestion/liquidaciones/${SETTLEMENT_ID}`);
  });

  it("NOTHING_TO_LIQUIDATE se muestra y no navega", async () => {
    as("owner");
    mocks.loadPeople.mockResolvedValue(owners);
    mocks.loadOwnerPending.mockResolvedValue(ok(pendingOwner()));
    mocks.createSettlementAction.mockResolvedValue({
      ok: false,
      kind: "validation",
      statusCode: 422,
      code: "NOTHING_TO_LIQUIDATE",
      message: "x",
      fieldErrors: [],
    });
    const user = userEvent.setup();
    render(await NewSettlementPage({ searchParams: Promise.resolve({ propietario: OWNER.id }) }));
    await user.click(screen.getByRole("button", { name: "Crear borrador" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "No hay cobros ni gastos para liquidar",
    );
    expect(push).not.toHaveBeenCalled();
  });

  it("con un borrador abierto ofrece seguirlo en vez de crear otro", async () => {
    as("owner");
    mocks.loadPeople.mockResolvedValue(owners);
    mocks.loadOwnerPending.mockResolvedValue(
      ok(pendingOwner({ draftSettlementId: SETTLEMENT_ID })),
    );
    render(await NewSettlementPage({ searchParams: Promise.resolve({ propietario: OWNER.id }) }));
    expect(screen.queryByRole("button", { name: "Crear borrador" })).toBeNull();
    expect(screen.getByRole("link", { name: "Seguir con el borrador" }).getAttribute("href")).toBe(
      `/panel/gestion/liquidaciones/${SETTLEMENT_ID}`,
    );
  });

  it("sin nada pendiente, estado vacío", async () => {
    as("owner");
    mocks.loadPeople.mockResolvedValue(owners);
    mocks.loadOwnerPending.mockResolvedValue(
      ok(pendingOwner({ payments: [], expenses: [], carryovers: [], estimatedNet: 0 })),
    );
    render(await NewSettlementPage({ searchParams: Promise.resolve({ propietario: OWNER.id }) }));
    expect(screen.getByText("No hay nada pendiente")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Crear borrador" })).toBeNull();
  });

  it("propietario de otra inmobiliaria (404), error, sin permiso y sin propietarios", async () => {
    as("owner");
    mocks.loadPeople.mockResolvedValue(owners);
    mocks.loadOwnerPending.mockResolvedValue(failed(404));
    const a = render(
      await NewSettlementPage({ searchParams: Promise.resolve({ propietario: OWNER.id }) }),
    );
    expect(screen.getByText(/No encontramos al propietario/)).toBeTruthy();
    a.unmount();

    mocks.loadOwnerPending.mockResolvedValue(failed(503));
    const b = render(
      await NewSettlementPage({ searchParams: Promise.resolve({ propietario: OWNER.id }) }),
    );
    expect(screen.getByRole("link", { name: "Reintentar" })).toBeTruthy();
    b.unmount();

    mocks.loadPeople.mockResolvedValue(failed(403, "FORBIDDEN"));
    const c = render(await NewSettlementPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByText("No tenés permiso para ver esta pantalla")).toBeTruthy();
    c.unmount();

    mocks.loadPeople.mockResolvedValue(page([]));
    render(await NewSettlementPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByText(/Todavía no hay personas con rol propietario/)).toBeTruthy();
  });

  it("un agente ve «No tenés permiso» de entrada, sin el formulario (BUG-GM512-1)", async () => {
    as("agent");
    mocks.loadPeople.mockResolvedValue(owners);
    render(await NewSettlementPage({ searchParams: Promise.resolve({}) }));
    expect(
      screen.getByRole("heading", { name: "No tenés permiso para ver esta pantalla", level: 1 }),
    ).toBeTruthy();
    expect(screen.queryByLabelText("Propietario")).toBeNull();
    expect(screen.queryByRole("button", { name: "Ver lo pendiente" })).toBeNull();
    expect(mocks.loadOwnerPending).not.toHaveBeenCalled();
  });

  it("fecha de corte inválida en la URL: avisa y no consulta", async () => {
    as("owner");
    mocks.loadPeople.mockResolvedValue(owners);
    render(
      await NewSettlementPage({
        searchParams: Promise.resolve({ propietario: OWNER.id, corte: "2026-02-31" }),
      }),
    );
    expect(mocks.loadOwnerPending).not.toHaveBeenCalled();
    expect(screen.getByText("Revisá la fecha de corte: tiene que ser un día válido.")).toBeTruthy();
  });
});

describe("G8 · detalle", () => {
  const params = (id: string) => Promise.resolve({ id });

  it("emitida: título con número y propietario, enlace de vuelta, lee las cajas para pagar", async () => {
    as("owner");
    mocks.loadSettlement.mockResolvedValue(ok(issuedSettlement()));
    mocks.loadCashAccounts.mockResolvedValue(ok([]));
    const view = render(await SettlementDetailPage({ params: params(SETTLEMENT_ID) }));
    expect(
      screen.getByRole("heading", { name: "Liquidación 7 · Lucía Fernández", level: 1 }),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "Liquidaciones" }).getAttribute("href")).toBe(
      "/panel/gestion/liquidaciones",
    );
    expect(mocks.loadCashAccounts).toHaveBeenCalled();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("un borrador no lee las cajas", async () => {
    as("owner");
    mocks.loadSettlement.mockResolvedValue(ok(settlementDetail()));
    render(await SettlementDetailPage({ params: params(SETTLEMENT_ID) }));
    expect(mocks.loadCashAccounts).not.toHaveBeenCalled();
    expect(
      screen.getByText("Borrador de liquidación · Lucía Fernández", { exact: false }),
    ).toBeTruthy();
  });

  it("id inválido y liquidación de otra inmobiliaria responden 404", async () => {
    as("owner");
    await expect(SettlementDetailPage({ params: params("no-uuid") })).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );
    mocks.loadSettlement.mockResolvedValue(failed(404));
    await expect(SettlementDetailPage({ params: params(SETTLEMENT_ID) })).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );
    render(<SettlementNotFound />);
    expect(screen.getByRole("link", { name: "Volver a las liquidaciones" })).toBeTruthy();
  });

  it("error de carga, sin permiso y bloqueado por plan", async () => {
    as("owner");
    mocks.loadSettlement.mockResolvedValue(failed(503));
    const a = render(await SettlementDetailPage({ params: params(SETTLEMENT_ID) }));
    expect(screen.getByRole("alert")).toBeTruthy();
    a.unmount();
    mocks.loadSettlement.mockResolvedValue(failed(403, "FORBIDDEN"));
    const b = render(await SettlementDetailPage({ params: params(SETTLEMENT_ID) }));
    expect(screen.getByText("No tenés permiso para ver esta pantalla")).toBeTruthy();
    b.unmount();
    mocks.loadSettlement.mockResolvedValue(failed(403, "FEATURE_NOT_AVAILABLE"));
    render(await SettlementDetailPage({ params: params(SETTLEMENT_ID) }));
    expect(screen.getByText("La gestión inmobiliaria no está habilitada")).toBeTruthy();
  });
});
