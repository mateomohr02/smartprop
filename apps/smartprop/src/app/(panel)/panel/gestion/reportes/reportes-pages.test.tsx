// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import {
  activeContractRow,
  activeContractsReport,
  delinquencyReport,
  delinquencyRow,
  uuid,
} from "@/test/management-reports";

const mocks = vi.hoisted(() => ({
  loadDelinquency: vi.fn(),
  loadActiveContracts: vi.fn(),
  getSessionView: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/",
}));
vi.mock("@/lib/auth/session", () => ({ getSessionView: mocks.getSessionView }));
vi.mock("@/modules/management/reports/server/loaders", () => ({
  loadDelinquency: mocks.loadDelinquency,
  loadActiveContracts: mocks.loadActiveContracts,
}));

import ReportsLoading from "./loading";
import ReportsPage from "./page";

afterEach(() => vi.clearAllMocks());

const failed = (statusCode: number, code?: string) => ({ ok: false, statusCode, code });

async function renderPage(search: Record<string, string> = {}, role = "owner") {
  mocks.getSessionView.mockResolvedValue({ profile: { role } });
  return render(await ReportsPage({ searchParams: Promise.resolve(search) }));
}

describe("G13 · morosidad", () => {
  it("tabla con totales por moneda, enlace al contrato, paginación y descarga en la URL; accesible", async () => {
    mocks.loadDelinquency.mockResolvedValue({
      ok: true,
      data: delinquencyReport([delinquencyRow(1), delinquencyRow(2, { lastPaymentOn: null })], {
        total: 45,
        totalPages: 3,
      }),
    });
    const view = await renderPage({ reporte: "morosidad", dias: "30", moneda: "ARS" });
    expect(screen.getByRole("heading", { name: "Reportes", level: 1 })).toBeTruthy();
    expect(screen.getAllByRole("row")).toHaveLength(3);
    expect(screen.getByText("Nunca cobró")).toBeTruthy();
    // Totales de todo el conjunto, por moneda: 2 x $ 90.000,00 de capital.
    expect(screen.getByText("$ 180.000,00")).toBeTruthy();
    expect(screen.getByText("$ 190.000,00")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Ver el contrato 1" }).getAttribute("href")).toBe(
      `/panel/gestion/contratos/${uuid(1)}`,
    );
    expect(mocks.loadDelinquency).toHaveBeenCalledWith(
      "?minDays=30&currency=ARS",
      "/panel/gestion/reportes?reporte=morosidad&moneda=ARS&dias=30",
    );
    expect(screen.getByRole("link", { name: "Siguiente" }).getAttribute("href")).toBe(
      "/panel/gestion/reportes?reporte=morosidad&moneda=ARS&dias=30&pagina=2",
    );
    const csv = screen.getByRole("link", { name: "Descargar Morosidad en CSV" });
    expect(csv.getAttribute("href")).toBe(
      "/smartprop/panel/gestion/reportes/descargar?reporte=morosidad&moneda=ARS&dias=30",
    );
    expect(csv.hasAttribute("download")).toBe(true);
    // El nombre accesible es el texto visible (BUG-GM512-3: `label-content-name-mismatch`).
    expect(csv.hasAttribute("aria-label")).toBe(false);
    expect(csv.textContent).toBe("Descargar Morosidad en CSV");
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("móvil (375 px): tabla apilada, sin anchos fijos que desborden", async () => {
    mocks.loadDelinquency.mockResolvedValue({
      ok: true,
      data: delinquencyReport([delinquencyRow(1)]),
    });
    const view = await renderPage();
    const table = view.container.querySelector("table");
    expect(table?.className).toContain("stack-table");
    expect(table?.closest(".stack-wrap")).toBeTruthy();
    expect(view.container.innerHTML).not.toMatch(/\bw-\[\d+px\]|min-w-\[\d+px\]/);
    for (const cell of view.container.querySelectorAll("tbody td")) {
      expect(cell.getAttribute("data-label")).toBeTruthy();
    }
  });

  it("sin morosidad: estado vacío positivo y sin botón de descarga", async () => {
    mocks.loadDelinquency.mockResolvedValue({ ok: true, data: delinquencyReport([]) });
    await renderPage();
    expect(screen.getByText("No hay contratos en mora")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Descargar/ })).toBeNull();
  });

  it("vacío con filtros aplicados explica que no hay resultados y ofrece quitarlos", async () => {
    mocks.loadDelinquency.mockResolvedValue({ ok: true, data: delinquencyReport([]) });
    await renderPage({ dias: "400" });
    expect(screen.getByText("No hay resultados con esos filtros")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Quitar filtros" }).getAttribute("href")).toBe(
      "/panel/gestion/reportes?reporte=morosidad",
    );
  });

  it("filtros de la URL inválidos se ignoran (no llegan a la API)", async () => {
    mocks.loadDelinquency.mockResolvedValue({ ok: true, data: delinquencyReport([]) });
    await renderPage({ dias: "-5", fecha: "no-es-fecha", moneda: "EUR", pagina: "0" });
    expect(mocks.loadDelinquency.mock.calls[0]?.[0]).toBe("");
  });

  it("error de carga con reintento", async () => {
    mocks.loadDelinquency.mockResolvedValue(failed(500));
    await renderPage();
    expect(screen.getByRole("alert").textContent).toMatch(/No pudimos cargar los datos/);
    expect(screen.getByRole("link", { name: "Reintentar" }).getAttribute("href")).toBe(
      "/panel/gestion/reportes?reporte=morosidad",
    );
  });

  it("bloqueado por plan (FEATURE_NOT_AVAILABLE)", async () => {
    mocks.loadDelinquency.mockResolvedValue(failed(403, "FEATURE_NOT_AVAILABLE"));
    await renderPage();
    expect(screen.getByText("La gestión inmobiliaria no está habilitada")).toBeTruthy();
  });

  it("sin permiso: la API responde 403 y se explica", async () => {
    mocks.loadDelinquency.mockResolvedValue(failed(403, "FORBIDDEN"));
    await renderPage({}, "agent");
    expect(screen.getByText("No tenés permiso para ver esta pantalla")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Descargar/ })).toBeNull();
  });

  it("cargando", () => {
    render(<ReportsLoading />);
    expect(screen.getByRole("status").textContent).toBe("Cargando reportes");
  });
});

describe("G13 · contratos vigentes", () => {
  it("tabla con propietarios y porcentajes, totales por moneda y descarga; accesible", async () => {
    mocks.loadActiveContracts.mockResolvedValue({
      ok: true,
      data: activeContractsReport([activeContractRow(1), activeContractRow(2)]),
    });
    const view = await renderPage({ reporte: "contratos" });
    expect(screen.getAllByRole("row")).toHaveLength(3);
    expect(screen.getAllByText("Dueña Uno (60 %) · Dueño Dos (40 %)")).toHaveLength(2);
    expect(screen.getAllByText("ICL")).toHaveLength(2);
    expect(screen.getByText("$ 900.000,00")).toBeTruthy();
    expect(mocks.loadActiveContracts).toHaveBeenCalledWith(
      "",
      "/panel/gestion/reportes?reporte=contratos",
    );
    expect(
      screen
        .getByRole("link", { name: "Descargar Contratos vigentes en CSV" })
        .getAttribute("href"),
    ).toBe("/smartprop/panel/gestion/reportes/descargar?reporte=contratos");
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("filtra por moneda desde la URL y marca la opción activa", async () => {
    mocks.loadActiveContracts.mockResolvedValue({
      ok: true,
      data: activeContractsReport([]),
    });
    await renderPage({ reporte: "contratos", moneda: "USD" });
    expect(mocks.loadActiveContracts.mock.calls[0]?.[0]).toBe("?currency=USD");
    const nav = screen.getByRole("navigation", { name: "Moneda" });
    expect(
      within(nav).getByRole("link", { name: "Dólares (USD)" }).getAttribute("aria-current"),
    ).toBe("true");
    expect(screen.getByText("No hay contratos en esa moneda")).toBeTruthy();
  });

  it("vacío sin filtros", async () => {
    mocks.loadActiveContracts.mockResolvedValue({ ok: true, data: activeContractsReport([]) });
    await renderPage({ reporte: "contratos" });
    expect(screen.getByText("No hay contratos vigentes")).toBeTruthy();
  });

  it("error de carga", async () => {
    mocks.loadActiveContracts.mockResolvedValue(failed(502));
    await renderPage({ reporte: "contratos" });
    expect(screen.getByRole("alert").textContent).toMatch(/No pudimos cargar los datos/);
  });
});

describe("G13 · libro diario", () => {
  it("formulario GET a la descarga, con fechas y el tope de 366 días; no llama a la API; accesible", async () => {
    const view = await renderPage({ reporte: "libro", desde: "2026-09-01", hasta: "2026-09-30" });
    const form = screen.getByRole("form", { name: "Descargar el libro diario" });
    expect(form.getAttribute("method")).toBe("get");
    expect(form.getAttribute("action")).toBe("/smartprop/panel/gestion/reportes/descargar");
    expect((screen.getByLabelText("Desde") as HTMLInputElement).value).toBe("2026-09-01");
    expect((screen.getByLabelText("Hasta") as HTMLInputElement).value).toBe("2026-09-30");
    expect(screen.getByText(/366 días/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Descargar libro diario (CSV)" })).toBeTruthy();
    expect(mocks.loadDelinquency).not.toHaveBeenCalled();
    expect(mocks.loadActiveContracts).not.toHaveBeenCalled();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("al volver de una descarga rechazada por el rango, muestra el motivo del schema", async () => {
    await renderPage({
      reporte: "libro",
      desde: "2025-01-01",
      hasta: "2026-11-01",
      aviso: "rango",
    });
    const alerts = screen.getAllByRole("alert").map((a) => a.textContent);
    expect(alerts).toContain("El rango no puede superar los 366 días");
    expect(alerts).toContain(
      "El rango elegido no es válido. Revisá las fechas e intentá de nuevo.",
    );
  });

  it("rango al revés: avisa que «desde» no puede ser posterior a «hasta»", async () => {
    await renderPage({
      reporte: "libro",
      desde: "2026-10-01",
      hasta: "2026-09-01",
      aviso: "rango",
    });
    expect(screen.getAllByRole("alert").map((a) => a.textContent)).toContain(
      "La fecha «desde» no puede ser posterior a «hasta»",
    );
  });

  it.each([
    ["limite", /máximo de descargas del libro diario por hora/],
    ["permiso", /No tenés permiso para descargar/],
    ["plan", /no está habilitada/],
    ["falla", /No pudimos preparar el archivo/],
    ["red", /No pudimos conectarnos/],
  ])("aviso «%s» de una descarga fallida", async (aviso, text) => {
    const view = await renderPage({ reporte: "libro", aviso });
    expect(view.container.textContent).toMatch(text);
  });

  it("un aviso desconocido en la URL se ignora", async () => {
    await renderPage({ reporte: "libro", aviso: "<script>" });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("un agente ve la explicación de permiso (la API igual rechaza la descarga)", async () => {
    await renderPage({ reporte: "libro" }, "agent");
    expect(screen.getByText("No tenés permiso para ver esta pantalla")).toBeTruthy();
  });

  it("las pestañas marcan el reporte actual", async () => {
    await renderPage({ reporte: "libro" });
    const tabs = screen.getByRole("navigation", { name: "Reportes" });
    expect(
      within(tabs).getByRole("link", { name: "Libro diario" }).getAttribute("aria-current"),
    ).toBe("true");
    expect(within(tabs).getByRole("link", { name: "Morosidad" }).getAttribute("href")).toBe(
      "/panel/gestion/reportes?reporte=morosidad",
    );
  });
});
