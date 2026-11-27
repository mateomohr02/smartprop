// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import { leaseSummary } from "@/test/management-leases";

const { loadLeases } = vi.hoisted(() => ({ loadLeases: vi.fn() }));

vi.mock("@/modules/management/leases/server/loaders", () => ({ loadLeases }));

import LeasesError from "./error";
import LeasesLoading from "./loading";
import LeaseNotFound from "./not-found";
import LeasesPage from "./page";

const list = (items: unknown[], total = items.length) => ({
  ok: true,
  data: { items, page: 1, pageSize: 20, total, totalPages: total === 0 ? 0 : 1 },
});

afterEach(() => vi.clearAllMocks());

async function renderPage(search: Record<string, string> = {}) {
  return render(await LeasesPage({ searchParams: Promise.resolve(search) }));
}

describe("G4 · lista de contratos, estados", () => {
  it("con contratos: tabla, filtros, estados y enlace a la ficha", async () => {
    loadLeases.mockResolvedValue(
      list([
        leaseSummary(1),
        leaseSummary(2, { status: "draft", indexType: "none" }),
        leaseSummary(3, { status: "terminated", terminatedOn: "2026-06-30" }),
      ]),
    );
    const view = await renderPage();
    expect(screen.getByRole("heading", { name: "Contratos", level: 1 })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Calle 1 100" }).getAttribute("href")).toBe(
      "/panel/gestion/contratos/00000000-0000-4000-8000-000000000001",
    );
    expect(screen.getByText("Vigente", { selector: "span" })).toBeTruthy();
    expect(screen.getByText("Borrador", { selector: "span" })).toBeTruthy();
    expect(screen.getByText("Rescindido", { selector: "span" })).toBeTruthy();
    expect(screen.getAllByText("$ 300.000,00").length).toBe(3);
    // La vigencia de uno rescindido termina el dia de la rescision.
    expect(screen.getByText("01/01/2026 hasta 30/06/2026")).toBeTruthy();
    expect(screen.getByRole("search")).toBeTruthy();
    expect(screen.getByText(/3 contratos/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Nuevo contrato" }).getAttribute("href")).toBe(
      "/panel/gestion/contratos/nuevo",
    );
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("la tabla pasa a tarjetas en el celular: cada celda lleva su rotulo", async () => {
    loadLeases.mockResolvedValue(list([leaseSummary(1)]));
    const view = await renderPage();
    expect(view.container.querySelector(".stack-table")).toBeTruthy();
    const labels = [...view.container.querySelectorAll("td")].map((td) =>
      td.getAttribute("data-label"),
    );
    expect(labels).toEqual(["Inquilino", "Vigencia", "Alquiler", "Estado"]);
  });

  it("vacio: invita a cargar el primero y no muestra los filtros", async () => {
    loadLeases.mockResolvedValue(list([]));
    await renderPage();
    expect(screen.getByText("Todavía no cargaste contratos")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Cargar el primer contrato" })).toBeTruthy();
    expect(screen.queryByRole("search")).toBeNull();
  });

  it("filtros sin resultados: lo dice y deja quitar los filtros", async () => {
    loadLeases.mockResolvedValue(list([]));
    await renderPage({ estado: "draft", q: "xyz" });
    expect(screen.getByText("No hay contratos con esos filtros")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Quitar filtros" })).toBeTruthy();
    expect(loadLeases).toHaveBeenCalledWith(
      "?q=xyz&status=draft",
      "/panel/gestion/contratos?q=xyz&estado=draft",
    );
  });

  it("error de la API: mensaje legible y reintento", async () => {
    loadLeases.mockResolvedValue({ ok: false, statusCode: 500, code: undefined, locked: false });
    await renderPage();
    expect(screen.getByRole("alert").textContent).toContain("No pudimos cargar los contratos");
    expect(screen.getByRole("link", { name: "Reintentar" })).toBeTruthy();
  });

  it("bloqueado por plan (403 FEATURE_NOT_AVAILABLE): no ofrece cargar contratos", async () => {
    loadLeases.mockResolvedValue({
      ok: false,
      statusCode: 403,
      code: "FEATURE_NOT_AVAILABLE",
      locked: true,
    });
    await renderPage();
    expect(screen.getByText("La gestión de alquileres no está incluida en tu plan")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Nuevo contrato" })).toBeNull();
  });

  it("paginacion: conserva los filtros en los enlaces", async () => {
    loadLeases.mockResolvedValue({
      ok: true,
      data: { items: [leaseSummary(1)], page: 2, pageSize: 20, total: 45, totalPages: 3 },
    });
    await renderPage({ estado: "active", pagina: "2" });
    expect(screen.getByRole("link", { name: "Anterior" }).getAttribute("href")).toBe(
      "/panel/gestion/contratos?estado=active",
    );
    expect(screen.getByRole("link", { name: "Siguiente" }).getAttribute("href")).toBe(
      "/panel/gestion/contratos?estado=active&pagina=3",
    );
  });
});

describe("G4 · estados de carga, error y no encontrado", () => {
  it("cargando: region ocupada con un anuncio unico", () => {
    const { container } = render(<LeasesLoading />);
    expect(container.querySelector('[aria-busy="true"]')).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Cargando contratos…");
  });

  it("error inesperado: no muestra el detalle", () => {
    render(<LeasesError error={new Error("dato personal: Ana")} reset={() => undefined} />);
    expect(screen.getByRole("alert").textContent).not.toContain("Ana");
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeTruthy();
  });

  it("no encontrado: no distingue entre inexistente y de otra inmobiliaria", () => {
    render(<LeaseNotFound />);
    expect(
      screen.getByRole("heading", { name: "No encontramos este contrato", level: 1 }),
    ).toBeTruthy();
  });
});
