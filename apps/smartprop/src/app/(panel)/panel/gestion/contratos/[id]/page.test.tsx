// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { cashAccount, documentDto, leaseDetail, uuid } from "@/test/management-leases";

const mocks = vi.hoisted(() => ({
  loadLease: vi.fn(),
  loadLeaseDocuments: vi.fn(),
  loadCashAccounts: vi.fn(),
  loadPanelSession: vi.fn(),
  getSessionView: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/lib/auth/session", () => ({ getSessionView: mocks.getSessionView }));
vi.mock("@/modules/shell/server/loaders", () => ({
  loadPanelSession: mocks.loadPanelSession,
  sessionTimezone: () => "America/Argentina/Cordoba",
}));
vi.mock("@/modules/management/leases/server/loaders", () => ({
  loadLease: mocks.loadLease,
  loadLeaseDocuments: mocks.loadLeaseDocuments,
  loadCashAccounts: mocks.loadCashAccounts,
}));
vi.mock("@/modules/management/leases/actions/lease.actions", () => ({
  activateLeaseAction: vi.fn(),
  terminateLeaseAction: vi.fn(),
  deleteLeaseAction: vi.fn(),
  receiveDepositAction: vi.fn(),
  returnDepositAction: vi.fn(),
}));
vi.mock("@/modules/management/documents/actions/documents.actions", () => ({
  uploadDocumentAction: vi.fn(),
  getDocumentLinkAction: vi.fn(),
  deleteDocumentAction: vi.fn(),
}));

import LeaseDetailLoading from "./loading";
import LeaseDetailPage from "./page";

afterEach(() => vi.clearAllMocks());

async function renderPage(role: "owner" | "admin" | "agent", lease = leaseDetail(), id = uuid(1)) {
  mocks.getSessionView.mockResolvedValue({ profile: { role } });
  mocks.loadPanelSession.mockResolvedValue(null);
  mocks.loadLease.mockResolvedValue({ ok: true, data: lease });
  mocks.loadLeaseDocuments.mockResolvedValue({ ok: true, data: [documentDto(1)] });
  mocks.loadCashAccounts.mockResolvedValue({ ok: true, data: [cashAccount(1)] });
  return render(await LeaseDetailPage({ params: Promise.resolve({ id }) }));
}

describe("G5 · ficha del contrato", () => {
  it("pestañas: Resumen (activa) y Cuotas; Ajustes solo para dueño y admin", async () => {
    const owner = await renderPage("owner");
    const nav = within(screen.getByRole("navigation", { name: "Secciones del contrato" }));
    expect(nav.getByRole("link", { name: "Resumen" }).getAttribute("aria-current")).toBe("page");
    expect(nav.getByRole("link", { name: "Cuotas" }).getAttribute("href")).toBe(
      `/panel/gestion/contratos/${uuid(1)}/cuotas`,
    );
    expect(nav.getByRole("link", { name: "Ajustes" })).toBeTruthy();
    owner.unmount();
    await renderPage("agent");
    expect(screen.queryByRole("link", { name: "Ajustes" })).toBeNull();
    expect(screen.getByRole("link", { name: "Cuotas" })).toBeTruthy();
  });

  it("borrador (dueño): datos, propietarios al firmar, acciones y documentos", async () => {
    const view = await renderPage(
      "owner",
      leaseDetail({
        guarantors: [{ id: uuid(8), name: "Pablo Ríos" }],
        lineTemplates: [
          {
            id: uuid(9),
            kind: "expenses",
            description: "Expensas",
            amount: null,
            fromPeriod: "2026-12-01",
            toPeriod: null,
            reimbursesExpenseId: null,
          },
        ],
        regime: "law27551",
        indexType: "icl",
        adjustEveryMonths: 12,
        lateFeeDailyBp: 10,
        lateFeeDestination: "agency",
      }),
    );
    expect(screen.getByRole("heading", { name: "San Martín 450, Paraná", level: 1 })).toBeTruthy();
    expect(screen.getByText("Borrador", { selector: "span" })).toBeTruthy();
    expect(screen.getByText(/Es un borrador/)).toBeTruthy();
    const owners = within(screen.getByRole("region", { name: "Propietarios al firmar" }));
    expect(owners.getByText("Luis Ferreyra")).toBeTruthy();
    expect(owners.getByText("60 %")).toBeTruthy();
    expect(owners.getByText("Marta Ferreyra")).toBeTruthy();
    expect(owners.getByText(/Se copiaron del inmueble/)).toBeTruthy();
    expect(screen.getByText("Pablo Ríos")).toBeTruthy();
    expect(screen.getByText("Ley 27.551 (ajuste anual por ICL)")).toBeTruthy();
    expect(screen.getByText("ICL")).toBeTruthy();
    expect(screen.getByText("0,1 % · A la inmobiliaria")).toBeTruthy();
    expect(screen.getByText("Monto variable (se carga cada mes) · desde dic 2026")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Activar contrato" })).toBeTruthy();
    expect(screen.getByText("contrato-1.pdf")).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("activo: propietarios fijos, rescindir y deposito recibido", async () => {
    await renderPage(
      "admin",
      leaseDetail({
        status: "active",
        activatedAt: "2026-11-01T15:00:00.000Z",
        firstInstallmentPeriod: "2026-12-01",
        depositAmount: 45_000_000,
        depositStatus: "held",
      }),
    );
    expect(screen.getByText(/Quedan fijos al activar el contrato/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Rescindir contrato" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Devolver depósito" })).toBeTruthy();
    expect(screen.getByText("01/11/2026 12:00")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Activar contrato" })).toBeNull();
  });

  it("el agente ve la ficha en lectura: sin activar, rescindir ni deposito; con documentos de contrato, sin borrar", async () => {
    await renderPage("agent", leaseDetail({ depositAmount: 45_000_000, depositStatus: "pending" }));
    expect(screen.getByRole("link", { name: "Seguir editando" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Activar contrato" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Eliminar borrador" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Registrar recepción|Devolver depósito/ }),
    ).toBeNull();
    // Documentos: los ve y puede subir (la API filtra por `kind`), pero no borra.
    expect(mocks.loadLeaseDocuments).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Elegir archivo" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Descargar / })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Eliminar / })).toBeNull();
    expect(mocks.loadCashAccounts).not.toHaveBeenCalled();
  });

  it("rescindido: muestra el motivo y la fecha", async () => {
    await renderPage(
      "owner",
      leaseDetail({
        status: "terminated",
        terminatedOn: "2026-11-20",
        terminationReason: "breach",
      }),
    );
    expect(screen.getByText("Incumplimiento")).toBeTruthy();
    expect(screen.getByText("20/11/2026")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Rescindir contrato" })).toBeNull();
  });

  it("un contrato de otra inmobiliaria (404) es «no encontrado», nunca 403", async () => {
    mocks.getSessionView.mockResolvedValue({ profile: { role: "owner" } });
    mocks.loadPanelSession.mockResolvedValue(null);
    mocks.loadLease.mockResolvedValue({
      ok: false,
      statusCode: 404,
      code: undefined,
      locked: false,
    });
    await expect(LeaseDetailPage({ params: Promise.resolve({ id: uuid(1) }) })).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );
  });

  it("un id que no es UUID es «no encontrado» sin consultar la API", async () => {
    await expect(LeaseDetailPage({ params: Promise.resolve({ id: "abc" }) })).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );
    expect(mocks.loadLease).not.toHaveBeenCalled();
  });

  it("error de la API: mensaje legible y reintento", async () => {
    mocks.getSessionView.mockResolvedValue({ profile: { role: "owner" } });
    mocks.loadPanelSession.mockResolvedValue(null);
    mocks.loadLease.mockResolvedValue({
      ok: false,
      statusCode: 500,
      code: undefined,
      locked: false,
    });
    render(await LeaseDetailPage({ params: Promise.resolve({ id: uuid(1) }) }));
    expect(screen.getByRole("alert").textContent).toContain("No pudimos cargar el contrato");
    expect(screen.getByRole("link", { name: "Reintentar" })).toBeTruthy();
  });

  it("bloqueado por plan: no muestra datos", async () => {
    mocks.getSessionView.mockResolvedValue({ profile: { role: "owner" } });
    mocks.loadPanelSession.mockResolvedValue(null);
    mocks.loadLease.mockResolvedValue({
      ok: false,
      statusCode: 403,
      code: "FEATURE_NOT_AVAILABLE",
      locked: true,
    });
    render(await LeaseDetailPage({ params: Promise.resolve({ id: uuid(1) }) }));
    expect(screen.getByText("La gestión de alquileres no está incluida en tu plan")).toBeTruthy();
  });

  it("cargando: region ocupada con un anuncio unico", () => {
    const { container } = render(<LeaseDetailLoading />);
    expect(container.querySelector('[aria-busy="true"]')).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Cargando el contrato…");
  });
});
