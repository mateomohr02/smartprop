// @vitest-environment jsdom
import type { AdminIndexSeriesDto } from "@smartprop/shared";
import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";

const { loadIndexSeries } = vi.hoisted(() => ({ loadIndexSeries: vi.fn() }));
vi.mock("@/modules/management/indexes/server/loaders", () => ({ loadIndexSeries }));
vi.mock("@/modules/management/indexes/actions/indexes.actions", () => ({
  saveIndexValueAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import IndexesLoading from "./loading";
import AdminIndexesPage from "./page";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-27T15:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

const ok = (data: AdminIndexSeriesDto) => ({ ok: true as const, data });
const search = (params: Record<string, string> = {}) => Promise.resolve(params);

describe("B5 · pantalla de indices", () => {
  it("pide la serie ICL de los ultimos 24 meses por defecto y muestra ultimo valor del proveedor y faltantes", async () => {
    loadIndexSeries.mockResolvedValue(
      ok({
        series: "icl",
        lastProviderValueDate: "2026-11-24",
        values: [
          {
            series: "icl",
            valueDate: "2026-11-26",
            valueE6: 8_123_456,
            source: "provider",
            updatedAt: "2026-11-27T10:00:00.000Z",
            loadedBy: null,
          },
        ],
      }),
    );
    const view = render(await AdminIndexesPage({ searchParams: search() }));
    expect(loadIndexSeries).toHaveBeenCalledWith(
      "icl",
      { from: "2024-11-27", to: undefined },
      "/admin/indices?serie=icl",
    );
    expect(screen.getByRole("heading", { name: "Índices" })).toBeTruthy();
    expect(screen.getByText("Último valor del proveedor: 24/11/2026")).toBeTruthy();
    expect(screen.getByText("8,123456")).toBeTruthy();
    expect(screen.getByText(/valores faltantes vencidos/)).toBeTruthy();
    // El selector de serie marca la actual y conserva el rango.
    const nav = screen.getByRole("navigation", { name: "Serie del índice" });
    expect(within(nav).getByRole("link", { name: "ICL" }).getAttribute("aria-current")).toBe(
      "page",
    );
    expect(within(nav).getByRole("link", { name: "IPC" }).getAttribute("href")).toBe(
      "/admin/indices?serie=ipc",
    );
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("toma la serie y el rango de la URL", async () => {
    loadIndexSeries.mockResolvedValue(
      ok({ series: "ipc", values: [], lastProviderValueDate: null }),
    );
    render(
      await AdminIndexesPage({
        searchParams: search({ serie: "ipc", desde: "2026-06-01", hasta: "2026-09-30" }),
      }),
    );
    expect(loadIndexSeries).toHaveBeenCalledWith(
      "ipc",
      { from: "2026-06-01", to: "2026-09-30" },
      "/admin/indices?serie=ipc&desde=2026-06-01&hasta=2026-09-30",
    );
    expect(
      screen.getByText("El proveedor todavía no trajo ningún valor de esta serie."),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "Quitar rango" })).toBeTruthy();
    // Sin valores, el estado vacio ofrece cargar uno.
    expect(screen.getByText("Todavía no hay valores en este rango")).toBeTruthy();
  });

  it("si la API falla muestra el error con reintento, sin detalles tecnicos", async () => {
    loadIndexSeries.mockResolvedValue({ ok: false, statusCode: 500 });
    render(await AdminIndexesPage({ searchParams: search() }));
    const alert = screen.getByRole("alert");
    expect(within(alert).getByText("No pudimos cargar los índices")).toBeTruthy();
    expect(within(alert).getByRole("link", { name: "Reintentar" }).getAttribute("href")).toBe(
      "/admin/indices?serie=icl",
    );
    expect(screen.queryByRole("button", { name: "Cargar valor" })).toBeNull();
  });

  it("avisa cuando la API devolvio el tope de filas", async () => {
    const values = Array.from({ length: 1000 }, (_, i) => ({
      series: "icl" as const,
      valueDate: new Date(Date.UTC(2026, 10, 26) - i * 86_400_000).toISOString().slice(0, 10),
      valueE6: 8_000_000 + i,
      source: "provider" as const,
      updatedAt: "2026-11-27T10:00:00.000Z",
      loadedBy: null,
    }));
    loadIndexSeries.mockResolvedValue(
      ok({ series: "icl", values, lastProviderValueDate: "2026-11-26" }),
    );
    render(await AdminIndexesPage({ searchParams: search() }));
    expect(screen.getByText(/Se muestran los 1000 valores más recientes/)).toBeTruthy();
  });

  it("el estado cargando anuncia la carga una sola vez", () => {
    render(<IndexesLoading />);
    expect(screen.getByRole("status").textContent).toBe("Cargando…");
  });
});
