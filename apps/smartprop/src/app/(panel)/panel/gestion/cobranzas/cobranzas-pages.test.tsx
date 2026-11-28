// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { leaseDetail, leaseSummary } from "@/test/management-leases";
import {
  bankAccount,
  contractDebt,
  page,
  paymentDetail,
  paymentSummary,
  uuid,
} from "@/modules/management/collections/fixtures";

const mocks = vi.hoisted(() => ({
  loadPayments: vi.fn(),
  loadPayment: vi.fn(),
  loadContractDebt: vi.fn(),
  loadLease: vi.fn(),
  loadLeases: vi.fn(),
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
vi.mock("@/modules/shell/server/loaders", () => ({
  loadPanelSession: mocks.loadPanelSession,
  sessionTimezone: () => "America/Argentina/Cordoba",
}));
vi.mock("@/modules/management/collections/server/loaders", () => ({
  loadPayments: mocks.loadPayments,
  loadPayment: mocks.loadPayment,
  loadContractDebt: mocks.loadContractDebt,
}));
vi.mock("@/modules/management/leases/server/loaders", () => ({
  loadLease: mocks.loadLease,
  loadLeases: mocks.loadLeases,
  loadCashAccounts: mocks.loadCashAccounts,
}));
vi.mock("@/modules/management/collections/actions/collections.actions", () => ({
  createPaymentAction: vi.fn(),
  reversePaymentAction: vi.fn(),
  getReceiptLinkAction: vi.fn(),
}));

import LeasePaymentsPage from "../contratos/[id]/cobros/page";
import PaymentDetailPage from "./[id]/page";
import NewCollectionPage from "./nuevo/page";
import CollectionsPage from "./page";

afterEach(() => vi.clearAllMocks());

const failed = (statusCode: number, code?: string) => ({
  ok: false,
  statusCode,
  code,
  locked: code === "FEATURE_NOT_AVAILABLE",
});
const ok = <T,>(data: T) => ({ ok: true, data });

function as(role: "owner" | "admin" | "agent") {
  mocks.getSessionView.mockResolvedValue({ profile: { role } });
}

describe("G6 · lista de cobranzas", () => {
  it("lista los cobros con el boton de registrar y el filtro por estado", async () => {
    as("owner");
    mocks.loadPayments.mockResolvedValue(ok(page([paymentSummary(1), paymentSummary(2)])));
    const view = render(await CollectionsPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByRole("heading", { name: "Cobranzas", level: 1 })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Registrar cobro" }).getAttribute("href")).toBe(
      "/panel/gestion/cobranzas/nuevo",
    );
    expect(screen.getByRole("link", { name: "Revertido" })).toBeTruthy();
    expect(screen.getByText("R 0001-00000122")).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("vacio: invita a registrar el primero", async () => {
    as("owner");
    mocks.loadPayments.mockResolvedValue(ok(page([])));
    render(await CollectionsPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByText("Todavía no registraste cobros")).toBeTruthy();
  });

  it("filtro sin resultados y error de carga con reintento", async () => {
    as("owner");
    mocks.loadPayments.mockResolvedValue(ok(page([])));
    const first = render(
      await CollectionsPage({ searchParams: Promise.resolve({ estado: "reversed" }) }),
    );
    expect(screen.getByText("No hay cobros con ese filtro")).toBeTruthy();
    first.unmount();

    mocks.loadPayments.mockResolvedValue(failed(503));
    render(await CollectionsPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByRole("alert").textContent).toContain("No pudimos cargar los cobros");
    expect(screen.getByRole("link", { name: "Reintentar" })).toBeTruthy();
  });

  it("un agente sin agentsCanCollect (403) ve la explicacion y no el boton de cobrar", async () => {
    as("agent");
    mocks.loadPayments.mockResolvedValue(failed(403, "FORBIDDEN"));
    render(await CollectionsPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByText("Tu inmobiliaria no habilitó a los agentes para cobrar")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Registrar cobro" })).toBeNull();
  });

  it("modulo bloqueado por plan", async () => {
    as("owner");
    mocks.loadPayments.mockResolvedValue(failed(403, "FEATURE_NOT_AVAILABLE"));
    render(await CollectionsPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByText("La gestión inmobiliaria no está habilitada")).toBeTruthy();
  });
});

describe("G6 · registrar cobro", () => {
  const search = (contrato?: string) =>
    Promise.resolve(contrato ? { contrato } : ({} as Record<string, string>));

  it("sin contrato elegido ofrece los contratos (menos los borradores)", async () => {
    as("owner");
    mocks.loadLeases.mockResolvedValue(
      ok(page([leaseSummary(1), leaseSummary(2, { status: "draft" }), leaseSummary(3)])),
    );
    render(await NewCollectionPage({ searchParams: search() }));
    const links = screen.getAllByRole("link", { name: /N\.º/ });
    expect(links).toHaveLength(2);
    expect(links[0]!.getAttribute("href")).toBe(
      `/panel/gestion/cobranzas/nuevo?contrato=${uuid(1)}`,
    );
  });

  it("con el contrato elegido muestra la deuda y el formulario", async () => {
    as("owner");
    mocks.loadLease.mockResolvedValue(ok(leaseDetail({ status: "active" })));
    mocks.loadContractDebt.mockResolvedValue(ok(contractDebt()));
    mocks.loadCashAccounts.mockResolvedValue(ok([bankAccount(1)]));
    mocks.loadPanelSession.mockResolvedValue({});
    const view = render(await NewCollectionPage({ searchParams: search(uuid(1)) }));
    expect(screen.getByRole("heading", { name: "Registrar cobro", level: 1 })).toBeTruthy();
    expect(screen.getByText("Vencida hace 10 días")).toBeTruthy();
    expect(screen.getByLabelText("Monto")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Revisar y cobrar" })).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("contrato sin deuda, borrador y contrato ajeno", async () => {
    as("owner");
    mocks.loadPanelSession.mockResolvedValue({});
    mocks.loadCashAccounts.mockResolvedValue(ok([]));
    mocks.loadLease.mockResolvedValue(ok(leaseDetail({ status: "active" })));
    mocks.loadContractDebt.mockResolvedValue(ok(contractDebt([])));
    const first = render(await NewCollectionPage({ searchParams: search(uuid(1)) }));
    expect(screen.getByText("No hay nada para cobrar")).toBeTruthy();
    first.unmount();

    mocks.loadLease.mockResolvedValue(ok(leaseDetail({ status: "draft" })));
    const second = render(await NewCollectionPage({ searchParams: search(uuid(1)) }));
    expect(screen.getByText("El contrato todavía es un borrador")).toBeTruthy();
    second.unmount();

    mocks.loadLease.mockResolvedValue(failed(404));
    render(await NewCollectionPage({ searchParams: search(uuid(1)) }));
    expect(screen.getByText("No encontramos lo que buscás")).toBeTruthy();
  });

  it("el agente sin agentsCanCollect no llega al formulario", async () => {
    as("agent");
    mocks.loadPayments.mockResolvedValue(failed(403, "FORBIDDEN"));
    render(await NewCollectionPage({ searchParams: search(uuid(1)) }));
    expect(screen.getByText("Tu inmobiliaria no habilitó a los agentes para cobrar")).toBeTruthy();
    expect(screen.queryByLabelText("Monto")).toBeNull();
    expect(mocks.loadContractDebt).not.toHaveBeenCalled();
  });

  it("el agente habilitado cobra", async () => {
    as("agent");
    mocks.loadPayments.mockResolvedValue(ok(page([])));
    mocks.loadLease.mockResolvedValue(ok(leaseDetail({ status: "active" })));
    mocks.loadContractDebt.mockResolvedValue(ok(contractDebt()));
    mocks.loadCashAccounts.mockResolvedValue(ok([bankAccount(1)]));
    mocks.loadPanelSession.mockResolvedValue({});
    render(await NewCollectionPage({ searchParams: search(uuid(1)) }));
    expect(screen.getByLabelText("Monto")).toBeTruthy();
  });
});

describe("G6 · detalle de un cobro", () => {
  const params = (id = uuid(101)) => ({ params: Promise.resolve({ id }) });

  it("muestra el cobro con su recibo", async () => {
    as("owner");
    mocks.loadPanelSession.mockResolvedValue({});
    mocks.loadPayment.mockResolvedValue(ok(paymentDetail(1)));
    render(await PaymentDetailPage(params()));
    expect(screen.getByRole("heading", { name: "Cobro del 20/08/2026", level: 1 })).toBeTruthy();
    expect(screen.getByText("R 0001-00000121")).toBeTruthy();
  });

  it("404 y 403 de agente", async () => {
    as("owner");
    mocks.loadPanelSession.mockResolvedValue({});
    mocks.loadPayment.mockResolvedValue(failed(404));
    await expect(PaymentDetailPage(params())).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(PaymentDetailPage(params("no-es-uuid"))).rejects.toThrow("NEXT_NOT_FOUND");

    as("agent");
    mocks.loadPayment.mockResolvedValue(failed(403, "FORBIDDEN"));
    render(await PaymentDetailPage(params()));
    expect(screen.getByText("Tu inmobiliaria no habilitó a los agentes para cobrar")).toBeTruthy();
  });
});

describe("G5 · pestaña Cobros del contrato", () => {
  const props = (id = uuid(1)) => ({
    params: Promise.resolve({ id }),
    searchParams: Promise.resolve({}),
  });

  it("muestra la ficha, las pestañas con Cobros activa, la deuda y los cobros", async () => {
    as("owner");
    mocks.loadLease.mockResolvedValue(ok(leaseDetail({ status: "active" })));
    mocks.loadContractDebt.mockResolvedValue(ok(contractDebt()));
    mocks.loadPayments.mockResolvedValue(ok(page([paymentSummary(1)])));
    const view = render(await LeasePaymentsPage(props()));
    expect(screen.getByRole("link", { name: "Cobros" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "Cobros" }).getAttribute("href")).toBe(
      `/panel/gestion/contratos/${uuid(1)}/cobros`,
    );
    expect(screen.getByRole("heading", { name: "Deuda a hoy" })).toBeTruthy();
    expect(screen.getByText("Vencida hace 10 días")).toBeTruthy();
    expect(screen.getByText("R 0001-00000121")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Registrar cobro" }).getAttribute("href")).toBe(
      `/panel/gestion/cobranzas/nuevo?contrato=${uuid(1)}`,
    );
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("sin deuda ni cobros: estados vacios", async () => {
    as("owner");
    mocks.loadLease.mockResolvedValue(ok(leaseDetail({ status: "active" })));
    mocks.loadContractDebt.mockResolvedValue(ok(contractDebt([])));
    mocks.loadPayments.mockResolvedValue(ok(page([])));
    render(await LeasePaymentsPage(props()));
    expect(screen.getByText("Este contrato no tiene deuda a hoy.")).toBeTruthy();
    expect(screen.getByText("Este contrato todavía no tiene cobros.")).toBeTruthy();
  });

  it("un agente sin agentsCanCollect ve la explicacion; un contrato ajeno es 404", async () => {
    as("agent");
    mocks.loadLease.mockResolvedValue(ok(leaseDetail({ status: "active" })));
    mocks.loadContractDebt.mockResolvedValue(ok(contractDebt()));
    mocks.loadPayments.mockResolvedValue(failed(403, "FORBIDDEN"));
    const view = render(await LeasePaymentsPage(props()));
    const main = within(view.container);
    expect(main.getByText("Tu inmobiliaria no habilitó a los agentes para cobrar")).toBeTruthy();
    expect(main.queryByText("Deuda a hoy")).toBeNull();
    view.unmount();

    mocks.loadLease.mockResolvedValue(failed(404));
    await expect(LeasePaymentsPage(props())).rejects.toThrow("NEXT_NOT_FOUND");
  });
});
