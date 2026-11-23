// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { listItem, uuid } from "@/test/leads";
import { seriousViolations } from "@/test/axe";

const { loadLeads, loadListingOptions, loadUserLookup, loadPanelSession } = vi.hoisted(() => ({
  loadLeads: vi.fn(),
  loadListingOptions: vi.fn(),
  loadUserLookup: vi.fn(),
  loadPanelSession: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/panel/x",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/modules/lead/server/loaders", () => ({ loadLeads, loadListingOptions, loadUserLookup }));
vi.mock("@/modules/shell/server/loaders", () => ({
  loadPanelSession,
  sessionTimezone: (session: { tenant: { timezone: string } | null } | null) =>
    session?.tenant?.timezone,
}));
vi.mock("@/modules/lead/actions/lead.actions", () => ({ createManualLeadAction: vi.fn() }));

import LeadsLoading from "./loading";
import LeadNotFound from "./not-found";
import LeadsPage from "./page";

const page = (items: unknown[], total = items.length) => ({
  ok: true,
  data: { items, page: 1, pageSize: 20, total, totalPages: total === 0 ? 0 : 1 },
});

const listing = (n: number, status = "published") => ({
  id: uuid(n),
  title: `Casa ${n}`,
  status,
});

afterEach(() => vi.clearAllMocks());

async function renderPage(search: Record<string, string> = {}, users: unknown[] = []) {
  loadPanelSession.mockResolvedValue({
    userId: uuid(99),
    role: "agent",
    tenantId: uuid(5),
    tenant: { timezone: "America/Argentina/Cordoba" },
  });
  loadUserLookup.mockResolvedValue(users);
  loadListingOptions.mockResolvedValue([listing(71), listing(72, "draft")]);
  return render(await LeadsPage({ searchParams: Promise.resolve(search) }));
}

describe("P4 · estados de la pantalla", () => {
  it("con leads: tabla, filtros, paginacion y boton de carga manual", async () => {
    loadLeads.mockResolvedValue(
      page([listItem(1), listItem(2, { seenAt: "2026-11-13T15:00:00.000Z" })]),
    );
    const view = await renderPage();
    expect(screen.getByRole("heading", { name: "Leads", level: 1 })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Contacto 1" })).toBeTruthy();
    expect(screen.getByRole("search")).toBeTruthy();
    expect(screen.getByText("2 leads", { exact: false })).toBeTruthy();
    expect(screen.getByRole("button", { name: "+ Cargar consulta" })).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("vacio: invita a cargar una consulta y no muestra los filtros", async () => {
    loadLeads.mockResolvedValue(page([]));
    await renderPage();
    expect(screen.getByText("Todavía no recibiste consultas")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cargar consulta" })).toBeTruthy();
    expect(screen.queryByRole("search")).toBeNull();
  });

  it("sin resultados con filtros: lo dice y deja quitar los filtros", async () => {
    loadLeads.mockResolvedValue(page([]));
    await renderPage({ estado: "lost", q: "laura" });
    expect(screen.getByText("No hay leads con esos filtros")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Quitar filtros" })).toBeTruthy();
    expect(loadLeads).toHaveBeenCalledWith(
      "?q=laura&status=lost",
      "/panel/leads?q=laura&estado=lost",
    );
  });

  it("filtrado por publicacion (desde la columna Leads de P2): muestra el filtro y permite quitarlo", async () => {
    loadLeads.mockResolvedValue(page([listItem(1)]));
    await renderPage({ publicacion: uuid(71) });
    expect(loadLeads).toHaveBeenCalledWith(
      `?listingId=${uuid(71)}`,
      `/panel/leads?publicacion=${uuid(71)}`,
    );
    expect(screen.getByText("Publicación: Casa 71")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Ver todas las publicaciones" }).getAttribute("href"),
    ).toBe("/panel/leads");
  });

  it("error de la API: mensaje en español y reintentar, sin detalles tecnicos", async () => {
    loadLeads.mockResolvedValue({ ok: false, statusCode: 503 });
    await renderPage();
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("No pudimos cargar tus leads");
    expect(screen.getByRole("link", { name: "Reintentar" }).getAttribute("href")).toBe(
      "/panel/leads",
    );
    expect(alert.textContent).not.toMatch(/503|Error|undefined/);
  });

  it("la URL es entrada no confiable: parametros invalidos se ignoran; rango invertido se avisa", async () => {
    loadLeads.mockResolvedValue(page([listItem(1)]));
    await renderPage({
      estado: "<script>",
      pagina: "-3",
      desde: "2026-11-13",
      hasta: "2026-11-01",
    });
    expect(loadLeads).toHaveBeenCalledWith("", "/panel/leads");
    expect(screen.getByRole("alert").textContent).toContain(
      "La fecha inicial no puede ser posterior",
    );
  });

  it("las publicaciones en borrador no se ofrecen en la carga manual", async () => {
    loadLeads.mockResolvedValue(page([listItem(1)]));
    await renderPage();
    await userEvent.setup().click(screen.getByRole("button", { name: "+ Cargar consulta" }));
    const options = within(screen.getByLabelText("Propiedad (opcional)"))
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(options).toEqual(["—", "Casa 71"]);
  });

  it("el filtro 'Asignado' y la carga manual ofrecen a todos los compañeros (lookup), tambien al agente", async () => {
    loadLeads.mockResolvedValue(page([listItem(1)]));
    await renderPage({}, [
      { id: uuid(98), name: "Laura Gómez" },
      { id: uuid(99), name: "Ana Pérez" },
    ]);
    const filter = within(screen.getByLabelText("Asignado")).getAllByRole("option");
    expect(filter.map((o) => o.textContent)).toEqual(
      expect.arrayContaining(["Laura Gómez", "Ana Pérez"]),
    );
    expect((filter.find((o) => o.textContent === "Laura Gómez") as HTMLOptionElement).value).toBe(
      uuid(98),
    );
    expect(loadUserLookup).toHaveBeenCalledWith("/panel/leads");
  });

  it("cargando: esqueleto anunciado una sola vez", () => {
    render(<LeadsLoading />);
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByRole("status").textContent).toBe("Cargando leads…");
  });

  it("recurso ajeno o inexistente: 'No encontramos este lead', sin distinguir los casos", () => {
    render(<LeadNotFound />);
    expect(screen.getByRole("heading", { name: "No encontramos este lead" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Volver a leads" }).getAttribute("href")).toBe(
      "/panel/leads",
    );
  });
});
