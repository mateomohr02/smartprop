// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { leaseDetail } from "@/test/management-leases";
import {
  draftInstallment,
  installmentDetail,
  installmentSummary,
  page,
  uuid,
} from "@/test/management-gm3";

const mocks = vi.hoisted(() => ({
  loadLease: vi.fn(),
  loadInstallments: vi.fn(),
  loadInstallment: vi.fn(),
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
vi.mock("@/modules/management/leases/server/loaders", () => ({ loadLease: mocks.loadLease }));
vi.mock("@/modules/management/installments/server/loaders", () => ({
  loadInstallments: mocks.loadInstallments,
  loadInstallment: mocks.loadInstallment,
}));
vi.mock("@/modules/management/installments/actions/installments.actions", () => ({
  replaceInstallmentLinesAction: vi.fn(),
  issueInstallmentAction: vi.fn(),
  discardInstallmentAction: vi.fn(),
}));

import InstallmentsLoading from "./loading";
import LeaseInstallmentsPage from "./page";
import InstallmentDetailLoading from "./[installmentId]/loading";
import InstallmentNotFound from "./[installmentId]/not-found";
import InstallmentDetailPage from "./[installmentId]/page";

afterEach(() => vi.clearAllMocks());

const failed = (statusCode: number, code?: string) => ({
  ok: false,
  statusCode,
  code,
  locked: code === "FEATURE_NOT_AVAILABLE",
});

async function renderList(
  role: "owner" | "admin" | "agent" = "owner",
  search: Record<string, string> = {},
  id = uuid(1),
) {
  mocks.getSessionView.mockResolvedValue({ profile: { role } });
  return render(
    await LeaseInstallmentsPage({
      params: Promise.resolve({ id }),
      searchParams: Promise.resolve(search),
    }),
  );
}

describe("G5 · pestaña Cuotas", () => {
  it("lista las cuotas con la ficha, las pestañas, el filtro y el aviso de borradores", async () => {
    mocks.loadLease.mockResolvedValue({ ok: true, data: leaseDetail({ status: "active" }) });
    mocks.loadInstallments.mockResolvedValue({
      ok: true,
      data: page([
        installmentSummary(1, { isOverdue: true, daysOverdue: 4 }),
        installmentSummary(2, { status: "draft", reviewReason: "variable_amount" }),
      ]),
    });
    const view = await renderList();
    expect(screen.getByRole("heading", { name: "San Martín 450, Paraná", level: 1 })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Cuotas" }).getAttribute("aria-current")).toBe("page");
    expect(
      screen.getByText("Hay 1 cuota en borrador: completala para poder emitirla."),
    ).toBeTruthy();
    expect(screen.getByText("Vencida hace 4 días")).toBeTruthy();
    const filters = within(screen.getByRole("navigation", { name: "Estado de la cuota" }));
    expect(filters.getByRole("link", { name: "Todas" }).getAttribute("aria-current")).toBe("true");
    expect(filters.getByRole("link", { name: "Borrador" }).getAttribute("href")).toBe(
      `/panel/gestion/contratos/${uuid(1)}/cuotas?estado=draft`,
    );
    expect(mocks.loadInstallments).toHaveBeenCalledWith(
      `?contractId=${uuid(1)}`,
      expect.any(String),
    );
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("el filtro viaja en la URL y llega a la API", async () => {
    mocks.loadLease.mockResolvedValue({ ok: true, data: leaseDetail({ status: "active" }) });
    mocks.loadInstallments.mockResolvedValue({ ok: true, data: page([installmentSummary(1)]) });
    await renderList("admin", { estado: "issued", pagina: "2" });
    expect(mocks.loadInstallments).toHaveBeenCalledWith(
      `?contractId=${uuid(1)}&status=issued&page=2`,
      expect.any(String),
    );
  });

  it("vacío: un contrato en borrador explica que las cuotas salen al activarlo", async () => {
    mocks.loadLease.mockResolvedValue({ ok: true, data: leaseDetail() });
    mocks.loadInstallments.mockResolvedValue({ ok: true, data: page([]) });
    await renderList();
    expect(screen.getByText("Todavía no hay cuotas")).toBeTruthy();
    expect(screen.getByText(/Activá el contrato para empezar/)).toBeTruthy();
  });

  it("sin resultados con un filtro: lo dice y deja cambiar el filtro", async () => {
    mocks.loadLease.mockResolvedValue({ ok: true, data: leaseDetail({ status: "active" }) });
    mocks.loadInstallments.mockResolvedValue({ ok: true, data: page([]) });
    await renderList("owner", { estado: "paid" });
    expect(screen.getByText("No hay cuotas con ese estado")).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Estado de la cuota" })).toBeTruthy();
  });

  it("error de la API: estado de error con reintento, sin detalle técnico", async () => {
    mocks.loadLease.mockResolvedValue({ ok: true, data: leaseDetail({ status: "active" }) });
    mocks.loadInstallments.mockResolvedValue(failed(503));
    await renderList();
    expect(screen.getByRole("alert").textContent).toContain("No pudimos cargar las cuotas");
    expect(screen.getByRole("link", { name: "Reintentar" })).toBeTruthy();
  });

  it("error al leer el contrato: pantalla de error con reintento", async () => {
    mocks.loadLease.mockResolvedValue(failed(500));
    mocks.loadInstallments.mockResolvedValue(failed(500));
    await renderList();
    expect(screen.getByRole("alert").textContent).toContain("No pudimos cargar los datos");
  });

  it("bloqueado por plan: no se muestra la lista", async () => {
    mocks.loadLease.mockResolvedValue(failed(403, "FEATURE_NOT_AVAILABLE"));
    mocks.loadInstallments.mockResolvedValue(failed(403, "FEATURE_NOT_AVAILABLE"));
    await renderList();
    expect(screen.getByText("La gestión no está disponible")).toBeTruthy();
  });

  it("contrato ajeno o inexistente: 404, nunca 403", async () => {
    mocks.loadLease.mockResolvedValue(failed(404));
    mocks.loadInstallments.mockResolvedValue(failed(404));
    await expect(renderList()).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(renderList("owner", {}, "no-es-uuid")).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("el agente ve las cuotas pero la pestaña Ajustes no le aparece", async () => {
    mocks.loadLease.mockResolvedValue({ ok: true, data: leaseDetail({ status: "active" }) });
    mocks.loadInstallments.mockResolvedValue({ ok: true, data: page([installmentSummary(1)]) });
    await renderList("agent");
    expect(screen.queryByRole("link", { name: "Ajustes" })).toBeNull();
    expect(screen.getByRole("link", { name: "Cuotas" })).toBeTruthy();
  });

  it("cargando y no encontrado", () => {
    const loading = render(<InstallmentsLoading />);
    expect(screen.getByRole("status").textContent).toBe("Cargando las cuotas");
    loading.unmount();
    const detail = render(<InstallmentDetailLoading />);
    expect(screen.getByRole("status").textContent).toBe("Cargando la cuota");
    detail.unmount();
    render(<InstallmentNotFound />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "No encontramos lo que buscás",
    );
  });
});

async function renderDetail(
  role: "owner" | "admin" | "agent",
  installment: unknown,
  ids = { id: uuid(1), installmentId: uuid(21) },
) {
  mocks.getSessionView.mockResolvedValue({ profile: { role } });
  mocks.loadPanelSession.mockResolvedValue(null);
  mocks.loadInstallment.mockResolvedValue(installment);
  return render(await InstallmentDetailPage({ params: Promise.resolve(ids) }));
}

describe("G5 · detalle de una cuota", () => {
  it("borrador (dueño): motivo, editor de líneas y acciones", async () => {
    const view = await renderDetail("owner", { ok: true, data: draftInstallment() });
    expect(screen.getByRole("heading", { name: "Cuota de nov 2026", level: 1 })).toBeTruthy();
    expect(screen.getByText("Falta cargar un monto variable")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Editar las líneas" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Guardar las líneas" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Emitir cuota" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Descartar borrador" })).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("agente: edita las líneas del borrador pero no emite ni descarta", async () => {
    await renderDetail("agent", { ok: true, data: draftInstallment() });
    expect(screen.getByRole("button", { name: "Guardar las líneas" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Emitir cuota" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Descartar borrador" })).toBeNull();
  });

  it("emitida: líneas en solo lectura, sin editor ni acciones", async () => {
    await renderDetail("owner", { ok: true, data: installmentDetail(1) });
    expect(screen.getByRole("heading", { name: "Líneas de la cuota" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Editar las líneas" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Emitir cuota" })).toBeNull();
  });

  it("estados de error: 404, plan, permisos y fallo de la API", async () => {
    await expect(renderDetail("owner", failed(404))).rejects.toThrow("NEXT_NOT_FOUND");
    // La cuota de otro contrato se trata como inexistente.
    await expect(
      renderDetail("owner", { ok: true, data: installmentDetail(1, { contractId: uuid(9) }) }),
    ).rejects.toThrow("NEXT_NOT_FOUND");
    const plan = await renderDetail("owner", failed(403, "FEATURE_NOT_AVAILABLE"));
    expect(
      screen.getByRole("heading", { name: "La gestión inmobiliaria no está habilitada" }),
    ).toBeTruthy();
    plan.unmount();
    const perms = await renderDetail("agent", failed(403));
    expect(
      screen.getByRole("heading", { name: "No tenés permiso para ver esta pantalla" }),
    ).toBeTruthy();
    perms.unmount();
    await renderDetail("owner", failed(500));
    expect(screen.getByRole("alert").textContent).toContain("No pudimos cargar los datos");
  });
});
