// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { adjustmentDetail, adjustmentSummary, page, uuid } from "@/test/management-gm3";

const mocks = vi.hoisted(() => ({ loadAdjustments: vi.fn(), loadAdjustment: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/",
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/modules/management/adjustments/server/loaders", () => mocks);
vi.mock("@/modules/management/adjustments/actions/adjustments.actions", () => ({
  applyAdjustmentAction: vi.fn(),
  skipAdjustmentAction: vi.fn(),
  revertAdjustmentAction: vi.fn(),
}));

import AdjustmentsLoading from "./loading";
import AdjustmentNotFound from "./not-found";
import AdjustmentsPage from "./page";
import AdjustmentDetailLoading from "./[id]/loading";
import AdjustmentDetailPage from "./[id]/page";

afterEach(() => vi.clearAllMocks());

const failed = (statusCode: number, code?: string) => ({
  ok: false,
  statusCode,
  code,
  locked: false,
});

async function renderList(search: Record<string, string> = {}) {
  return render(await AdjustmentsPage({ searchParams: Promise.resolve(search) }));
}

describe("G7 · lista de ajustes", () => {
  it("con ajustes: filtros por estado, tabla y paginación", async () => {
    mocks.loadAdjustments.mockResolvedValue({
      ok: true,
      data: page(
        [adjustmentSummary(1), adjustmentSummary(2, { status: "pending_index", newAmount: null })],
        {
          total: 45,
          totalPages: 3,
        },
      ),
    });
    const view = await renderList();
    expect(screen.getByRole("heading", { name: "Ajustes de alquiler", level: 1 })).toBeTruthy();
    const filters = within(screen.getByRole("navigation", { name: "Estado del ajuste" }));
    expect(filters.getAllByRole("link").map((a) => a.textContent)).toEqual([
      "Todos",
      "Esperando el índice",
      "Propuesto",
      "Aplicado",
      "Omitido",
      "Revertido",
    ]);
    expect(filters.getByRole("link", { name: "Propuesto" }).getAttribute("href")).toBe(
      "/panel/gestion/ajustes?estado=proposed",
    );
    expect(screen.getAllByRole("row")).toHaveLength(3);
    expect(screen.getByRole("link", { name: "Siguiente" }).getAttribute("href")).toBe(
      "/panel/gestion/ajustes?pagina=2",
    );
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("el filtro por estado y por contrato llega a la API y se conserva en los enlaces", async () => {
    mocks.loadAdjustments.mockResolvedValue({ ok: true, data: page([adjustmentSummary(1)]) });
    await renderList({ estado: "proposed", contrato: uuid(1) });
    expect(mocks.loadAdjustments).toHaveBeenCalledWith(
      `?status=proposed&contractId=${uuid(1)}`,
      expect.any(String),
    );
    expect(screen.getByText(/Mostrando solo los ajustes de un contrato/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Aplicado" }).getAttribute("href")).toBe(
      `/panel/gestion/ajustes?estado=applied&contrato=${uuid(1)}`,
    );
    expect(screen.getByRole("link", { name: "Propuesto" }).getAttribute("aria-current")).toBe(
      "true",
    );
  });

  it("vacío sin filtros y sin resultados con un filtro", async () => {
    mocks.loadAdjustments.mockResolvedValue({ ok: true, data: page([]) });
    const empty = await renderList();
    expect(screen.getByText("Todavía no hay ajustes")).toBeTruthy();
    empty.unmount();
    await renderList({ estado: "applied" });
    expect(screen.getByText("No hay ajustes con ese estado")).toBeTruthy();
  });

  it("error, plan y permisos (el agente recibe 403 de la API)", async () => {
    mocks.loadAdjustments.mockResolvedValueOnce(failed(503));
    const error = await renderList();
    expect(screen.getByRole("alert").textContent).toContain("No pudimos cargar los ajustes");
    error.unmount();
    mocks.loadAdjustments.mockResolvedValueOnce(failed(403, "FEATURE_NOT_AVAILABLE"));
    const plan = await renderList();
    expect(
      screen.getByRole("heading", { name: "La gestión inmobiliaria no está habilitada" }),
    ).toBeTruthy();
    plan.unmount();
    mocks.loadAdjustments.mockResolvedValueOnce(failed(403));
    await renderList();
    expect(
      screen.getByRole("heading", { name: "No tenés permiso para ver esta pantalla" }),
    ).toBeTruthy();
  });

  it("cargando y no encontrado", () => {
    const loading = render(<AdjustmentsLoading />);
    expect(screen.getByRole("status").textContent).toBe("Cargando los ajustes");
    loading.unmount();
    const detail = render(<AdjustmentDetailLoading />);
    expect(screen.getByRole("status").textContent).toBe("Cargando el ajuste");
    detail.unmount();
    render(<AdjustmentNotFound />);
    expect(screen.getByRole("link", { name: "Volver a los ajustes" })).toBeTruthy();
  });
});

async function renderDetail(result: unknown, id = uuid(81)) {
  mocks.loadAdjustment.mockResolvedValue(result);
  return render(await AdjustmentDetailPage({ params: Promise.resolve({ id }) }));
}

describe("G7 · detalle del ajuste", () => {
  it("propuesto: vista previa, acciones y enlaces al contrato", async () => {
    const view = await renderDetail({ ok: true, data: adjustmentDetail() });
    expect(screen.getByRole("heading", { name: "San Martín 450, Paraná", level: 1 })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Vista previa" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Aplicar ajuste" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cargar monto manual" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Omitir ajuste" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Ver el contrato" }).getAttribute("href")).toBe(
      `/panel/gestion/contratos/${uuid(1)}`,
    );
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("estados de error: 404, plan, permisos y fallo de la API", async () => {
    await expect(renderDetail(failed(404))).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(renderDetail(failed(404), "no-es-uuid")).rejects.toThrow("NEXT_NOT_FOUND");
    const plan = await renderDetail(failed(403, "FEATURE_NOT_AVAILABLE"));
    expect(
      screen.getByRole("heading", { name: "La gestión inmobiliaria no está habilitada" }),
    ).toBeTruthy();
    plan.unmount();
    const perms = await renderDetail(failed(403));
    expect(
      screen.getByRole("heading", { name: "No tenés permiso para ver esta pantalla" }),
    ).toBeTruthy();
    perms.unmount();
    await renderDetail(failed(500));
    expect(screen.getByRole("alert").textContent).toContain("No pudimos cargar los datos");
  });
});
