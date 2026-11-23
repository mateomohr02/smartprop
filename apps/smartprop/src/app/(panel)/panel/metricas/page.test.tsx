// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import {
  BASE,
  failed,
  funnel,
  geo,
  leadMetrics,
  locked,
  ok,
  overview,
  PREMIUM,
  rejections,
  traffic,
  unmet,
  uuid,
} from "@/test/metrics";

const loaders = vi.hoisted(() => ({
  loadOverview: vi.fn(),
  loadTraffic: vi.fn(),
  loadFunnel: vi.fn(),
  loadLeadMetrics: vi.fn(),
  loadUnmet: vi.fn(),
  loadRejections: vi.fn(),
  loadListingOptions: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/panel/x",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/modules/metric/server/loaders", () => ({
  loadOverview: loaders.loadOverview,
  loadTraffic: loaders.loadTraffic,
  loadFunnel: loaders.loadFunnel,
  loadLeadMetrics: loaders.loadLeadMetrics,
  loadUnmet: loaders.loadUnmet,
  loadRejections: loaders.loadRejections,
}));
vi.mock("@/modules/lead/server/loaders", () => ({
  loadListingOptions: loaders.loadListingOptions,
}));

import MetricsPageError from "./error";
import MetricsPageLoading from "./loading";
import MetricsPage from "./page";

const listing = (n: number, status = "published") => ({
  id: uuid(n),
  title: `Casa ${n}`,
  status,
});

/** Trafico segun el agrupamiento pedido: la pagina pide dos tablas distintas. */
function mockTraffic(first = traffic(), second = geo()) {
  loaders.loadTraffic.mockImplementation((_range: string, groupBy: string) =>
    Promise.resolve(ok(groupBy === "country,device" ? second : first)),
  );
}

function mockPremium() {
  loaders.loadOverview.mockResolvedValue(ok(overview({ access: PREMIUM })));
  mockTraffic();
  loaders.loadFunnel.mockResolvedValue(ok(funnel()));
  loaders.loadLeadMetrics.mockResolvedValue(ok(leadMetrics()));
  loaders.loadUnmet.mockResolvedValue(ok(unmet()));
  loaders.loadRejections.mockResolvedValue(ok(rejections()));
  loaders.loadListingOptions.mockResolvedValue([listing(1), listing(2), listing(3, "draft")]);
}

function mockBase() {
  loaders.loadOverview.mockResolvedValue(ok(overview({ access: BASE })));
  loaders.loadLeadMetrics.mockResolvedValue(
    ok(leadMetrics({ firstResponse: null, lostReasons: null, access: BASE })),
  );
  loaders.loadUnmet.mockResolvedValue(
    ok(unmet({ isLimited: true, limit: 5, pageSize: 5, total: 12 })),
  );
  loaders.loadRejections.mockResolvedValue(ok(rejections()));
  loaders.loadListingOptions.mockResolvedValue([listing(1)]);
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.clearAllMocks());

async function renderPage(search: Record<string, string> = {}) {
  return render(await MetricsPage({ searchParams: Promise.resolve(search) }));
}

describe("P6 · dias pendientes de procesar (tiempo real con tope)", () => {
  it("avisa que los numeros de esas fechas pueden estar incompletos solo cuando la API manda hasPendingDays", async () => {
    mockPremium();
    await renderPage();
    expect(screen.queryByTestId("pending-days-notice")).toBeNull();
    cleanup();

    const base = overview({ access: PREMIUM });
    loaders.loadOverview.mockResolvedValue(
      ok({ ...base, range: { ...base.range, hasPendingDays: true } }),
    );
    await renderPage();
    const notice = screen.getByTestId("pending-days-notice");
    expect(notice.textContent).toBe(
      "Hay días pendientes de procesar; los números de esas fechas pueden estar incompletos.",
    );
    expect(notice.getAttribute("role")).toBe("alert");
  });
});

describe("P6 · plan con todas las secciones", () => {
  it("KPIs, grafico con su tabla, intencion, origen, geografia, embudo, leads, demanda y rechazos", async () => {
    mockPremium();
    const view = await renderPage();
    expect(screen.getByRole("heading", { name: "Métricas", level: 1 })).toBeTruthy();

    // KPIs: visitas, unicos/dia (suma), leads y conversion (leads / visitas).
    const kpis = view.container.querySelector(".grid")?.textContent ?? "";
    expect(kpis).toContain("5.120");
    expect(kpis).toContain("3.890");
    expect(kpis).toContain("41");
    expect(kpis).toContain("0,8%");

    // Rango efectivo y zona del tenant, y el aviso de que los datos son en tiempo real (incluido hoy).
    expect(
      screen.getByText(/Del 16\/10\/2026 al 14\/11\/2026 \(días de America\/Argentina\/Cordoba\)/),
    ).toBeTruthy();
    expect(screen.getByText(/en tiempo real, incluido el día de hoy/)).toBeTruthy();
    expect(screen.queryByText(/demora/)).toBeNull();

    // Grafico: no depende del color; los mismos datos estan en una tabla.
    const visitas = screen.getByRole("region", { name: "Visitas por período" });
    expect(within(visitas).getByRole("img").getAttribute("aria-label")).toContain(
      "Visitas: 5.120 entre 16/10/2026 y 14/11/2026",
    );
    expect(within(visitas).getByText("Ver los datos en una tabla")).toBeTruthy();
    expect(within(visitas).getAllByRole("row")).toHaveLength(4);

    // Intencion de contacto con porcentajes: 58 de 100.
    const intencion = screen.getByRole("region", { name: "Intención de contacto" });
    expect(within(intencion).getByRole("row", { name: /WhatsApp 58 58%/ })).toBeTruthy();
    expect(within(intencion).getByText("640 lecturas · 22 compartidos")).toBeTruthy();

    // Origen del trafico (canal / plataforma / campana) con etiquetas en espanol.
    const trafico = screen.getByRole("region", { name: "Origen del tráfico" });
    expect(within(trafico).getByText("Búsqueda orgánica")).toBeTruthy();
    expect(within(trafico).getByText("loteo-norte")).toBeTruthy();
    expect(within(trafico).getByText("Sin dato")).toBeTruthy();

    // Embudo de la publicacion mas vista.
    const embudo = screen.getByRole("region", { name: "Embudo por publicación" });
    expect(within(embudo).getByText("23 días publicada")).toBeTruthy();
    expect(within(embudo).getByRole("row", { name: /Leads 6 16,2%/ })).toBeTruthy();

    // Leads con tiempo de primera respuesta y motivos de perdida.
    const leads = screen.getByRole("region", { name: "Leads" });
    expect(within(leads).getByText(/Promedio 4 h · mediana 1 h \(sobre 30 leads\)/)).toBeTruthy();
    expect(within(leads).getByText("Precio")).toBeTruthy();

    // Demanda insatisfecha completa y rechazos.
    const demanda = screen.getByRole("region", { name: "Búsquedas sin resultados" });
    expect(within(demanda).getByText("ARS 500.000 a 1.000.000")).toBeTruthy();
    const rechazos = screen.getByRole("region", { name: "Eventos descartados" });
    expect(within(rechazos).getByRole("row", { name: /Robots conocidos 10/ })).toBeTruthy();
    expect(within(rechazos).getByRole("row", { name: /Total 12/ })).toBeTruthy();

    expect(view.container.querySelector("[data-locked]")).toBeNull();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("D33: Visitas (entradas), Paginas vistas y Visitantes unicos son KPIs distintos; hay desglose por tipo de pagina y por canal", async () => {
    mockPremium();
    loaders.loadOverview.mockResolvedValue(
      ok(
        overview({
          access: PREMIUM,
          totals: { visits: 1800, pageViews: 5120, uniqueVisitors: 3890, leads: 36 },
          series: [
            { period: "2026-11-13", visits: 40, pageViews: 300, uniqueVisitors: 200, leads: 3 },
            { period: "2026-11-14", visits: 10, pageViews: 90, uniqueVisitors: 60, leads: 1 },
          ],
          pageViewsByPage: [
            { pageType: "property_detail", pageViews: 3000, uniqueVisitors: 1500 },
            { pageType: "home", pageViews: 1200, uniqueVisitors: 1100 },
            { pageType: "listing", pageViews: 920, uniqueVisitors: 800 },
          ],
        }),
      ),
    );
    const view = await renderPage();
    const kpis = view.container.querySelector(".grid")?.textContent ?? "";
    expect(kpis).toContain("Visitas");
    expect(kpis).toContain("1.800");
    expect(kpis).toContain("Páginas vistas");
    expect(kpis).toContain("5.120");
    expect(kpis).toContain("3.890");
    // conversion = leads / visitas (36 / 1.800 = 2%), no sobre paginas vistas
    expect(kpis).toContain("2%");

    const visitas = screen.getByRole("region", { name: "Visitas por período" });
    expect(within(visitas).getByRole("img").getAttribute("aria-label")).toContain(
      "Visitas: 1.800 entre",
    );

    const paginas = screen.getByRole("region", { name: "Páginas vistas por tipo de página" });
    expect(within(paginas).getByText("Detalle de una propiedad")).toBeTruthy();
    expect(within(paginas).getByText("Portada")).toBeTruthy();
    expect(within(paginas).getByText("3.000", { exact: false })).toBeTruthy();

    const canales = screen.getByRole("region", { name: "Visitas por canal de origen" });
    expect(within(canales).getByText("Búsqueda orgánica")).toBeTruthy();
    expect(loaders.loadTraffic).toHaveBeenCalledWith(
      "preset=last_30_days",
      "channel",
      expect.any(String),
    );

    const trafico = screen.getByRole("region", { name: "Origen del tráfico" });
    expect(
      within(trafico)
        .getAllByRole("columnheader")
        .map((h) => h.textContent),
    ).toEqual(expect.arrayContaining(["Visitas", "Páginas vistas"]));
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("pide todo con el rango por preset (la API lo resuelve con la zona del tenant) y el embudo de la mas vista", async () => {
    mockPremium();
    await renderPage();
    expect(loaders.loadOverview).toHaveBeenCalledWith(
      "preset=last_30_days",
      "day",
      "/panel/metricas?periodo=30",
    );
    expect(loaders.loadTraffic).toHaveBeenCalledWith(
      "preset=last_30_days",
      "channel,platform,campaign",
      expect.any(String),
    );
    expect(loaders.loadTraffic).toHaveBeenCalledWith(
      "preset=last_30_days",
      "country,device",
      expect.any(String),
    );
    expect(loaders.loadFunnel).toHaveBeenCalledWith(
      uuid(1),
      "preset=last_30_days",
      expect.any(String),
    );
  });

  it("RT-12: con hasHiddenCells true avisa que hay celdas ocultas por privacidad (sin conteo); con false no dice nada", async () => {
    mockPremium();
    mockTraffic(traffic(), geo({ hasHiddenCells: true, hiddenCells: 7 }));
    await renderPage();
    const aviso = screen.getByTestId("hidden-cells-notice");
    expect(aviso.textContent).toContain("menos de 3 visitantes únicos");
    // No muestra cuantas ni cuales: solo que hay.
    expect(aviso.textContent).not.toMatch(/\b[17] celdas?/);
    expect(document.body.textContent).not.toMatch(/\b7 celdas?/);
    // La fila chica (BR, 12 unicos) llegaria de la API; la pagina no la inventa ni la oculta por su cuenta.
    expect(screen.getByText("Brasil")).toBeTruthy();

    vi.clearAllMocks();
    mockPremium();
    mockTraffic(traffic(), geo({ hasHiddenCells: false }));
    document.body.innerHTML = "";
    await renderPage();
    expect(screen.queryByTestId("hidden-cells-notice")).toBeNull();
  });

  it("la campana viene del visitante: se muestra como texto, nunca como HTML", async () => {
    mockPremium();
    const attack = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
    mockTraffic(
      traffic({
        rows: [
          {
            dimensions: { channel: "paid_social", platform: "instagram", campaign: attack },
            pageViews: 3,
            uniqueVisitors: 3,
            entries: 3,
            leads: 0,
            won: 0,
          },
        ],
      }),
    );
    const view = await renderPage();
    expect(screen.getByText(attack)).toBeTruthy();
    expect(view.container.querySelector("img")).toBeNull();
    expect(view.container.querySelector("script")).toBeNull();
    expect(view.container.innerHTML).not.toContain("<img");
  });

  it("las campanas menos frecuentes llegan como '(otros)': se muestran como 'Otras campañas' con su aclaracion", async () => {
    mockPremium();
    mockTraffic(
      traffic({
        rows: [
          {
            dimensions: { channel: "paid_social", platform: "instagram", campaign: "(otros)" },
            pageViews: 9,
            uniqueVisitors: 9,
            entries: 9,
            leads: 0,
            won: 0,
          },
        ],
      }),
    );
    await renderPage();
    expect(screen.getByText("Otras campañas")).toBeTruthy();
    expect(screen.getByText(/se agrupa en "Otras campañas"/)).toBeTruthy();
  });

  it("rango personalizado: from/to a la API y granularidad semanal si abarca mas de un mes", async () => {
    mockPremium();
    await renderPage({ desde: "2026-08-01", hasta: "2026-10-31" });
    expect(loaders.loadOverview).toHaveBeenCalledWith(
      "from=2026-08-01&to=2026-10-31",
      "week",
      "/panel/metricas?desde=2026-08-01&hasta=2026-10-31",
    );
  });

  it("rango invalido o con inyeccion: se avisa y se usa el periodo por defecto", async () => {
    mockPremium();
    await renderPage({ desde: "2026-11-10", hasta: "2026-11-01" });
    expect(screen.getByRole("alert").textContent).toContain("El período no es válido");
    expect(loaders.loadOverview).toHaveBeenCalledWith(
      "preset=last_30_days",
      "day",
      "/panel/metricas?periodo=30",
    );
  });

  it("paginacion del detalle de demanda (plan completo): enlaza a la pagina siguiente conservando el rango", async () => {
    mockPremium();
    loaders.loadUnmet.mockResolvedValue(ok(unmet({ total: 45, pageSize: 20, page: 2 })));
    await renderPage({ periodo: "7", pagina: "2" });
    expect(loaders.loadUnmet).toHaveBeenCalledWith(
      "preset=last_7_days",
      2,
      20,
      "/panel/metricas?periodo=7&pagina=2",
      "",
    );
    const nav = screen.getByRole("navigation", { name: "Búsquedas sin resultados" });
    expect(within(nav).getByText("Página 2 de 3")).toBeTruthy();
    expect(within(nav).getByRole("link", { name: "Siguiente" }).getAttribute("href")).toBe(
      "/panel/metricas?periodo=7&pagina=3#demanda",
    );
    expect(within(nav).getByRole("link", { name: "Anterior" }).getAttribute("href")).toBe(
      "/panel/metricas?periodo=7&pagina=1#demanda",
    );
  });
});

describe("P6 · plan Base (bloqueado por plan, nunca un error crudo)", () => {
  it("origen, geografia y embudo: 'Disponible en otro plan' con enlace a la suscripcion; no se piden a la API", async () => {
    mockBase();
    const view = await renderPage();
    expect(loaders.loadTraffic).not.toHaveBeenCalled();
    expect(loaders.loadFunnel).not.toHaveBeenCalled();
    for (const name of [
      "Origen del tráfico",
      "Visitas por país y dispositivo",
      "Embudo por publicación",
    ]) {
      const card = screen.getByRole("region", { name });
      expect(within(card).getByText("Disponible en otro plan")).toBeTruthy();
      expect(
        within(card).getByRole("link", { name: "Ver mi suscripción" }).getAttribute("href"),
      ).toBe("/panel/suscripcion");
    }
    // Lo que si incluye el plan sigue ahi.
    expect(screen.getByText("640 lecturas · 22 compartidos")).toBeTruthy();
    // Ningun error crudo: ni alertas ni codigos HTTP.
    expect(screen.queryByRole("alert")).toBeNull();
    expect(view.container.textContent).not.toMatch(/403|FEATURE_NOT_AVAILABLE|undefined|null/);
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("leads: tiempo de primera respuesta y motivos de perdida llegan en null y se explican", async () => {
    mockBase();
    await renderPage();
    const leads = screen.getByRole("region", { name: "Leads" });
    expect(within(leads).getAllByText("No incluido en tu plan.")).toHaveLength(2);
    expect(within(leads).getByText("41")).toBeTruthy();
  });

  it("demanda insatisfecha: solo el top, sin paginas, y lo dice", async () => {
    mockBase();
    await renderPage();
    const demanda = screen.getByRole("region", { name: "Búsquedas sin resultados" });
    expect(
      within(demanda).getByText(/Tu plan muestra las 5 combinaciones principales/),
    ).toBeTruthy();
    expect(within(demanda).queryByRole("navigation")).toBeNull();
  });

  it("la API manda: aunque 'access' diga que si, un 403 por feature es 'disponible en otro plan' y no un error", async () => {
    mockPremium();
    loaders.loadTraffic.mockResolvedValue(locked());
    loaders.loadFunnel.mockResolvedValue(locked());
    await renderPage();
    for (const name of [
      "Origen del tráfico",
      "Visitas por país y dispositivo",
      "Embudo por publicación",
    ]) {
      expect(
        within(screen.getByRole("region", { name })).getByText("Disponible en otro plan"),
      ).toBeTruthy();
    }
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("P6 · errores y estados", () => {
  it("una seccion que falla muestra su propio aviso con reintento; las demas siguen", async () => {
    mockPremium();
    loaders.loadRejections.mockResolvedValue(failed(503));
    await renderPage();
    const rechazos = screen.getByRole("region", { name: "Eventos descartados" });
    expect(within(rechazos).getByRole("alert").textContent).toContain(
      "No pudimos cargar esta sección",
    );
    expect(within(rechazos).getByRole("link", { name: "Reintentar" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Origen del tráfico" })).toBeTruthy();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("alert").textContent).not.toMatch(/503/);
  });

  it("si falla el resumen general: error en espanol, selector de periodo y reintento; no se piden las demas", async () => {
    loaders.loadOverview.mockResolvedValue(failed(500));
    loaders.loadListingOptions.mockResolvedValue([]);
    await renderPage({ periodo: "7" });
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("No pudimos cargar las métricas");
    expect(alert.textContent).not.toMatch(/500|Error|undefined/);
    expect(screen.getByRole("link", { name: "Reintentar" }).getAttribute("href")).toBe(
      "/panel/metricas?periodo=7",
    );
    expect(screen.getByLabelText("Período")).toBeTruthy();
    expect(loaders.loadTraffic).not.toHaveBeenCalled();
  });

  it("vacio (inmobiliaria sin datos): ceros y textos de 'todavia no hay', sin barras vacias", async () => {
    mockPremium();
    loaders.loadOverview.mockResolvedValue(
      ok(
        overview({
          totals: { pageViews: 0, uniqueVisitors: 0, leads: 0 },
          series: [],
          contactIntent: { whatsappClicks: 0, phoneClicks: 0, contactClicks: 0, leadSubmits: 0 },
          blog: { postViews: 0, postShares: 0 },
          topListings: [],
        }),
      ),
    );
    mockTraffic(traffic({ rows: [] }), geo({ rows: [] }));
    loaders.loadUnmet.mockResolvedValue(ok(unmet({ items: [], total: 0 })));
    loaders.loadRejections.mockResolvedValue(ok(rejections({ rows: [] })));
    loaders.loadListingOptions.mockResolvedValue([]);
    const view = await renderPage();
    expect(screen.getByText(/Todavía no hay visitas entre/)).toBeTruthy();
    expect(screen.getByText(/Todavía no hay clics ni consultas/)).toBeTruthy();
    expect(screen.getByText("Todavía no tenés publicaciones para analizar.")).toBeTruthy();
    expect(screen.getByText("No descartamos eventos en este período.")).toBeTruthy();
    expect(view.container.querySelector('[data-testid="bar-chart"]')).toBeNull();
    // Sin visitas no hay conversion: guion, no "NaN%".
    expect(view.container.textContent).not.toMatch(/NaN|Infinity/);
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("el embudo se pide para la publicacion elegida en la URL solo si es una de las propias", async () => {
    mockPremium();
    await renderPage({ publicacion: uuid(2) });
    expect(loaders.loadFunnel).toHaveBeenCalledWith(
      uuid(2),
      expect.any(String),
      expect.any(String),
    );

    vi.clearAllMocks();
    mockPremium();
    document.body.innerHTML = "";
    await renderPage({ publicacion: uuid(77) });
    // Una publicacion ajena o inventada se ignora: se usa la mas vista.
    expect(loaders.loadFunnel).toHaveBeenCalledWith(
      uuid(1),
      expect.any(String),
      expect.any(String),
    );
  });

  it("los borradores no se ofrecen para el embudo", async () => {
    mockPremium();
    await renderPage();
    const options = within(screen.getByLabelText("Publicación"))
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(options).toEqual(["Casa 1", "Casa 2"]);
  });

  it("cargando: esqueleto anunciado una sola vez", () => {
    render(<MetricsPageLoading />);
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByRole("status").textContent).toBe("Cargando métricas…");
  });

  it("error inesperado de render: mensaje en espanol sin detalle tecnico", () => {
    render(<MetricsPageError error={new Error("boom: secreto")} reset={() => {}} />);
    expect(screen.getByRole("alert").textContent).toContain("No pudimos cargar las métricas");
    expect(screen.getByRole("alert").textContent).not.toContain("boom");
  });
});
