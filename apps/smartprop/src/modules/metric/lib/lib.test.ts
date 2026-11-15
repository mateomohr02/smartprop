import { describe, expect, it } from "vitest";
import { barHeights, HOME_CHART_DAYS, visitPoints } from "./chart";
import {
  countryName,
  formatCount,
  formatDay,
  formatDayShort,
  formatDuration,
  formatPercent,
  periodLabel,
} from "./format";
import { dimensionLabel, OTHER_CAMPAIGNS } from "./labels";
import { parseMetricsSearch, rangeHref } from "./range";
import { unmetParts, unmetSummary } from "./unmet";
import { listingViewsLabels } from "@/modules/property/lib/listing-views";
import { unmet, uuid } from "@/test/metrics";

describe("formato (es-AR)", () => {
  it("cantidades con punto de miles y porcentajes con coma", () => {
    expect(formatCount(1284)).toBe("1.284");
    expect(formatCount(0)).toBe("0");
    expect(formatPercent(41, 5120)).toBe("0,8%");
    expect(formatPercent(1, 2)).toBe("50%");
    expect(formatPercent(0, 10)).toBe("0%");
  });

  it("sin total no hay porcentaje (no se divide por cero)", () => {
    expect(formatPercent(3, 0)).toBeNull();
  });

  it.each([
    [0, "0 s"],
    [45, "45 s"],
    [60, "1 min"],
    [2_700, "45 min"],
    [3_600, "1 h"],
    [5_400, "1 h 30 min"],
    [14_400, "4 h"],
    [36_000, "10 h"],
    [86_400, "1 d"],
    [97_200, "1 d 3 h"],
    [-5, "0 s"],
  ])("duracion de %i s -> %s", (seconds, text) => {
    expect(formatDuration(seconds)).toBe(text);
  });

  it("los dias del calendario se formatean sin pasar por Date (sin corrimiento de zona)", () => {
    expect(formatDay("2026-11-14")).toBe("14/11/2026");
    expect(formatDayShort("2026-01-05")).toBe("05/01");
    expect(formatDay("no-es-fecha")).toBe("no-es-fecha");
  });

  it("etiquetas de periodo por granularidad", () => {
    expect(periodLabel("2026-11-09", "day")).toBe("09/11");
    expect(periodLabel("2026-11-09", "week")).toBe("Sem. 09/11");
    expect(periodLabel("2026-11-01", "month")).toBe("nov 2026");
  });

  it("nombre del pais en espanol; un codigo desconocido se muestra tal cual", () => {
    expect(countryName("AR")).toBe("Argentina");
    expect(countryName("BR")).toBe("Brasil");
    expect(countryName("<b>")).toBe("<b>");
  });
});

describe("rango de P6 en la URL (entrada no confiable)", () => {
  it("por defecto: ultimos 30 dias por preset de la API", () => {
    expect(parseMetricsSearch({})).toEqual({
      period: "30",
      custom: null,
      invalidRange: false,
      apiQuery: "preset=last_30_days",
    });
  });

  it.each([
    ["7", "last_7_days"],
    ["90", "last_90_days"],
  ])("periodo %s -> preset %s", (periodo, preset) => {
    expect(parseMetricsSearch({ periodo }).apiQuery).toBe(`preset=${preset}`);
  });

  it("un periodo invalido se ignora", () => {
    expect(parseMetricsSearch({ periodo: "<script>" }).apiQuery).toBe("preset=last_30_days");
    expect(parseMetricsSearch({ periodo: ["7", "90"] }).period).toBe("7");
  });

  it("un rango completo y valido gana al periodo y usa from/to (nunca los dos a la vez)", () => {
    const parsed = parseMetricsSearch({ periodo: "7", desde: "2026-10-01", hasta: "2026-10-31" });
    expect(parsed.custom).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    expect(parsed.apiQuery).toBe("from=2026-10-01&to=2026-10-31");
    expect(rangeHref(parsed)).toBe("desde=2026-10-01&hasta=2026-10-31");
    expect(rangeHref(parseMetricsSearch({ periodo: "90" }))).toBe("periodo=90");
  });

  it.each([
    ["invertido", { desde: "2026-11-10", hasta: "2026-11-01" }],
    ["incompleto", { desde: "2026-11-10" }],
    ["fecha imposible", { desde: "2026-13-45", hasta: "2026-14-01" }],
    ["texto", { desde: "ayer", hasta: "hoy" }],
    ["mas de 366 dias", { desde: "2024-01-01", hasta: "2026-01-01" }],
    ["inyeccion", { desde: "2026-11-01&to=2027-01-01", hasta: "2026-11-02" }],
  ])("rango %s: se descarta, se avisa y se usa el preset", (_name, raw) => {
    const parsed = parseMetricsSearch(raw);
    expect(parsed.invalidRange).toBe(true);
    expect(parsed.custom).toBeNull();
    expect(parsed.apiQuery).toBe("preset=last_30_days");
  });
});

describe("grafico", () => {
  it("alto de las barras proporcional al maximo; una barra con valor se ve siempre", () => {
    expect(barHeights([0, 50, 100])).toEqual([0, 50, 100]);
    expect(barHeights([1, 1000])).toEqual([2, 100]);
    expect(barHeights([0, 0])).toEqual([0, 0]);
    expect(barHeights([])).toEqual([]);
  });

  it("los puntos llevan etiqueta corta y texto completo para la tabla", () => {
    const points = visitPoints(
      [
        { period: "2026-11-13", pageViews: 1284, uniqueVisitors: 1, leads: 0 },
        { period: "2026-11-14", pageViews: 0, uniqueVisitors: 0, leads: 0 },
      ],
      "day",
    );
    expect(points).toEqual([
      { label: "13/11", value: 1284, title: "13/11: 1.284" },
      { label: "14/11", value: 0, title: "14/11: 0" },
    ]);
  });

  it("el rango del grafico de inicio cabe en el maximo que acepta la API", () => {
    for (const days of Object.values(HOME_CHART_DAYS)) expect(days).toBeLessThanOrEqual(366);
  });
});

describe("etiquetas de dimensiones (texto del visitante)", () => {
  it("valores conocidos en espanol y null como 'Sin dato'", () => {
    expect(dimensionLabel("channel", "organic_search")).toBe("Búsqueda orgánica");
    expect(dimensionLabel("platform", "instagram")).toBe("Instagram");
    expect(dimensionLabel("device", "mobile")).toBe("Celular");
    expect(dimensionLabel("channel", null)).toBe("Sin dato");
  });

  it("las demas campanas llegan agrupadas con el valor reservado", () => {
    expect(dimensionLabel("campaign", OTHER_CAMPAIGNS)).toBe("Otras campañas");
    expect(dimensionLabel("campaign", "loteo-norte")).toBe("loteo-norte");
  });

  it("un valor desconocido se devuelve como texto, sin tocar el prototipo de los objetos", () => {
    expect(dimensionLabel("channel", "__proto__")).toBe("__proto__");
    expect(dimensionLabel("platform", "constructor")).toBe("constructor");
    expect(dimensionLabel("campaign", "<img src=x onerror=alert(1)>")).toBe(
      "<img src=x onerror=alert(1)>",
    );
  });
});

describe("demanda insatisfecha", () => {
  const [full, bare] = unmet().items as [
    ReturnType<typeof unmet>["items"][number],
    ReturnType<typeof unmet>["items"][number],
  ];

  it("partes legibles con precio en la unidad del catalogo (nunca float)", () => {
    expect(unmetParts(full)).toEqual({
      operation: "Alquiler",
      type: "Departamento",
      zone: "Centro",
      bedrooms: "2 dormitorios",
      price: "ARS 500.000 a 1.000.000",
    });
  });

  it("una busqueda sin filtros dice 'cualquier ...'", () => {
    expect(unmetParts({ ...bare, operation: null })).toMatchObject({
      operation: "Cualquier operación",
      type: "Cualquier tipo",
      zone: "Cualquier zona",
      price: "Cualquier precio",
    });
  });

  it("precio sin tope", () => {
    expect(
      unmetParts({ ...full, price: { currency: "USD", min: 10_000_000, max: null } }).price,
    ).toBe("USD 100.000 o más");
  });

  it("resumen corto de P1", () => {
    expect(unmetSummary(full)).toBe("Alquiler · Departamento · 2 dormitorios · Centro");
    expect(unmetSummary({ ...bare, operation: null })).toBe("Cualquier zona");
  });
});

describe("Visitas 30d de P2", () => {
  const listings = [
    { id: uuid(1), status: "published" },
    { id: uuid(2), status: "published" },
    { id: uuid(3), status: "paused" },
    { id: uuid(4), status: "draft" },
    { id: uuid(5), status: "closed" },
  ];

  it("exacta si esta en el top; cero si el top no esta lleno; sin dato fuera de 'published'", () => {
    const labels = listingViewsLabels([{ listingId: uuid(1), title: null, views: 1412 }], listings);
    expect(labels).toEqual({ [uuid(1)]: "1.412", [uuid(2)]: "0" });
  });

  it("con el top lleno, las que no estan muestran un tope y no un numero inventado", () => {
    const top = Array.from({ length: 10 }, (_, n) => ({
      listingId: uuid(60 + n),
      title: null,
      views: 100 - n,
    }));
    expect(listingViewsLabels(top, listings)).toEqual({
      [uuid(1)]: "hasta 91",
      [uuid(2)]: "hasta 91",
    });
  });

  it("sin top y sin publicaciones no rompe", () => {
    expect(listingViewsLabels([], [])).toEqual({});
  });
});
