// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listItem } from "@/test/leads";
import { seriousViolations } from "@/test/axe";
import { BASE, failed, leadMetrics, ok, overview, PREMIUM, unmet } from "@/test/metrics";

const mocks = vi.hoisted(() => ({
  getSessionView: vi.fn(),
  loadOverview: vi.fn(),
  loadLeadMetrics: vi.fn(),
  loadUnmet: vi.fn(),
  loadLeads: vi.fn(),
  loadListings: vi.fn(),
  loadPanelSession: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/auth/session", () => ({ getSessionView: mocks.getSessionView }));
vi.mock("@/modules/metric/server/loaders", () => ({
  loadOverview: mocks.loadOverview,
  loadLeadMetrics: mocks.loadLeadMetrics,
  loadUnmet: mocks.loadUnmet,
}));
vi.mock("@/modules/lead/server/loaders", () => ({ loadLeads: mocks.loadLeads }));
vi.mock("@/modules/property/server/loaders", () => ({ loadListings: mocks.loadListings }));
vi.mock("@/modules/shell/server/loaders", () => ({
  loadPanelSession: mocks.loadPanelSession,
  sessionTimezone: (session: { tenant: { timezone: string } | null } | null) =>
    session?.tenant?.timezone,
}));

import HomeError from "./error";
import HomeLoading from "./loading";
import PanelHomePage from "./page";

const paged = (items: unknown[], total = items.length) =>
  ok({ items, page: 1, pageSize: 5, total, totalPages: total === 0 ? 0 : 1 });

function mockData() {
  mocks.getSessionView.mockResolvedValue({
    profile: { name: "Mateo Mohr", role: "owner" },
  });
  // La zona sale de `GET /session`, no de la cookie de perfil.
  mocks.loadPanelSession.mockResolvedValue({
    userId: "00000000-0000-4000-8000-000000000099",
    role: "owner",
    tenantId: "00000000-0000-4000-8000-000000000005",
    tenant: { timezone: "America/Argentina/Cordoba" },
  });
  mocks.loadOverview.mockResolvedValue(ok(overview({ access: PREMIUM })));
  mocks.loadLeadMetrics.mockResolvedValue(ok(leadMetrics()));
  mocks.loadUnmet.mockResolvedValue(ok(unmet()));
  mocks.loadLeads.mockResolvedValue(paged([listItem(1), listItem(2, { status: "contacted" })]));
  mocks.loadListings.mockResolvedValue(paged([{}], 12));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-14T15:00:00.000Z"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

async function renderPage(search: Record<string, string> = {}) {
  return render(await PanelHomePage({ searchParams: Promise.resolve(search) }));
}

describe("P1 · inicio con datos", () => {
  it("saludo, KPIs de 7 dias, grafico con tabla, top 5 de busquedas, ultimas consultas y accesos", async () => {
    mockData();
    const view = await renderPage();
    expect(screen.getByRole("heading", { name: "Hola, Mateo", level: 1 })).toBeTruthy();

    const kpis = view.container.querySelector(".grid")?.textContent ?? "";
    expect(kpis).toContain("12");
    expect(kpis).toContain("Publicaciones activas");
    expect(kpis).toContain("5.120");
    expect(kpis).toContain("Visitas (7 días)");
    expect(kpis).toContain("41");
    expect(kpis).toContain("4 h");
    expect(kpis).toContain("1.ª respuesta (prom.)");

    const visitas = screen.getByRole("region", { name: "Visitas" });
    expect(within(visitas).getByRole("img")).toBeTruthy();
    expect(within(visitas).getByText("Ver los datos en una tabla")).toBeTruthy();

    const busquedas = screen.getByRole("region", { name: "Lo que buscan y no tenés (top 5)" });
    expect(
      within(busquedas).getByText(/Alquiler · Departamento · 2 dormitorios · Centro/),
    ).toBeTruthy();
    expect(
      within(busquedas).getByRole("link", { name: "Ver el detalle" }).getAttribute("href"),
    ).toBe("/panel/metricas#demanda");

    const consultas = screen.getByRole("region", { name: "Últimas consultas" });
    expect(within(consultas).getByRole("link", { name: "Contacto 1" })).toBeTruthy();
    expect(within(consultas).getByText("Contactado")).toBeTruthy();
    expect(within(consultas).getAllByText("Google · Búsqueda orgánica")).toHaveLength(2);

    const accesos = screen.getByRole("navigation", { name: "Accesos" });
    expect(within(accesos).getAllByRole("link")).toHaveLength(4);
    expect(screen.getByText(/en tiempo real, incluido el día de hoy/)).toBeTruthy();
    expect(screen.queryByText(/demora/)).toBeNull();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("pide los 7 dias por preset y el grafico por rango calculado con la zona del tenant (14 dias, diario)", async () => {
    mockData();
    await renderPage();
    expect(mocks.loadOverview).toHaveBeenCalledWith("preset=last_7_days", "day", "/panel");
    expect(mocks.loadOverview).toHaveBeenCalledWith(
      "from=2026-11-01&to=2026-11-14",
      "day",
      "/panel",
    );
    expect(mocks.loadUnmet).toHaveBeenCalledWith("preset=last_30_days", 1, 5, "/panel");
  });

  it("el dia de hoy se corta en la zona del tenant, no en UTC (23:30 en Cordoba ya es el dia siguiente en UTC)", async () => {
    mockData();
    vi.setSystemTime(new Date("2026-11-15T02:30:00.000Z")); // 23:30 del 14 en Cordoba
    await renderPage();
    expect(mocks.loadOverview).toHaveBeenCalledWith(
      "from=2026-11-01&to=2026-11-14",
      "day",
      "/panel",
    );
  });

  it.each([
    ["week", "from=2026-08-23&to=2026-11-14"],
    ["month", "from=2025-11-15&to=2026-11-14"],
  ] as const)(
    "granularidad %s: rango mas largo para el grafico y el selector la marca",
    async (granularidad, range) => {
      mockData();
      await renderPage({ granularidad });
      expect(mocks.loadOverview).toHaveBeenCalledWith(
        range,
        granularidad,
        `/panel?granularidad=${granularidad}`,
      );
      const nav = screen.getByRole("navigation", { name: "Agrupar las visitas por" });
      const current = within(nav)
        .getAllByRole("link")
        .filter((l) => l.getAttribute("aria-current") === "true");
      expect(current).toHaveLength(1);
    },
  );

  it("granularidad invalida: se ignora", async () => {
    mockData();
    await renderPage({ granularidad: "<script>" });
    expect(mocks.loadOverview).toHaveBeenCalledWith("preset=last_7_days", "day", "/panel");
  });
});

describe("P1 · estados", () => {
  it("inmobiliaria recien creada: sin publicaciones, visitas ni consultas, invita a cargar y a crear un link", async () => {
    mockData();
    mocks.loadOverview.mockResolvedValue(
      ok(overview({ totals: { pageViews: 0, uniqueVisitors: 0, leads: 0 }, series: [] })),
    );
    mocks.loadLeads.mockResolvedValue(paged([]));
    mocks.loadListings.mockResolvedValue(paged([], 0));
    const view = await renderPage();
    expect(screen.getByText("Todavía no hay datos")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Cargar propiedad" }).getAttribute("href")).toBe(
      "/panel/propiedades/nueva",
    );
    expect(
      screen.getByRole("link", { name: "Crear link para Instagram" }).getAttribute("href"),
    ).toBe("/panel/links");
    expect(screen.queryByRole("region", { name: "Visitas" })).toBeNull();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("con publicaciones pero sin visitas todavia: muestra los KPIs en cero, no el estado vacio", async () => {
    mockData();
    mocks.loadOverview.mockResolvedValue(
      ok(overview({ totals: { pageViews: 0, uniqueVisitors: 0, leads: 0 }, series: [] })),
    );
    await renderPage();
    expect(screen.queryByText("Todavía no hay datos")).toBeNull();
    expect(screen.getByRole("region", { name: "Visitas" })).toBeTruthy();
  });

  it("plan Base: la 1.a respuesta llega en null y se explica; la busqueda detalle ofrece otro plan", async () => {
    mockData();
    mocks.loadOverview.mockResolvedValue(ok(overview({ access: BASE })));
    mocks.loadLeadMetrics.mockResolvedValue(ok(leadMetrics({ firstResponse: null, access: BASE })));
    const view = await renderPage();
    expect(screen.getByText("No incluido en tu plan")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Ver el detalle (otro plan)" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(view.container.textContent).not.toMatch(/null|undefined|NaN/);
  });

  it("sin respuestas todavia: 'Sin datos todavia' y no un cero", async () => {
    mockData();
    mocks.loadLeadMetrics.mockResolvedValue(
      ok(
        leadMetrics({
          firstResponse: { sampleSize: 0, averageSeconds: null, medianSeconds: null },
        }),
      ),
    );
    await renderPage();
    expect(screen.getByText("Sin datos todavía")).toBeTruthy();
  });

  it("cada tarjeta carga por separado: si el grafico falla, el resto sigue y el error es en espanol", async () => {
    mockData();
    mocks.loadOverview.mockImplementation((query: string) =>
      Promise.resolve(query.startsWith("from=") ? failed(503) : ok(overview({ access: PREMIUM }))),
    );
    mocks.loadUnmet.mockResolvedValue(failed(500));
    await renderPage();
    const alerts = screen.getAllByRole("alert");
    expect(alerts).toHaveLength(2);
    for (const alert of alerts) {
      expect(alert.textContent).toContain("No pudimos cargar esta sección");
      expect(alert.textContent).not.toMatch(/50\d|Error|undefined/);
    }
    expect(screen.getByRole("link", { name: "Contacto 1" })).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "Reintentar" })).toHaveLength(2);
  });

  it("sin consultas todavia (pero con publicaciones): lo dice", async () => {
    mockData();
    mocks.loadLeads.mockResolvedValue(paged([]));
    await renderPage();
    expect(screen.getByText("Todavía no recibiste consultas.")).toBeTruthy();
  });

  it("cargando: esqueleto anunciado una sola vez", () => {
    render(<HomeLoading />);
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByRole("status").textContent).toBe("Cargando métricas…");
  });

  it("error inesperado de render: sin detalle tecnico", () => {
    render(<HomeError error={new Error("secreto")} reset={() => {}} />);
    expect(screen.getByRole("alert").textContent).not.toContain("secreto");
  });
});
