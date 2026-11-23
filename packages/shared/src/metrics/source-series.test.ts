import { describe, expect, it } from "vitest";
import {
  MAX_SOURCE_SERIES,
  METRIC_SOURCES,
  MetricsListingDtoSchema,
  MetricsListingQuerySchema,
  MetricsOverviewDtoSchema,
  MetricsSourceSeriesSchema,
  TRAFFIC_CHANNELS,
  TRAFFIC_PLATFORMS,
  buildSourceSeries,
  classifyTraffic,
  metricSourceOf,
  type MetricSource,
  type SourceCountRow,
} from "../index.js";

const RANGE = {
  from: "2026-11-01",
  to: "2026-11-03",
  granularity: "day",
  timezone: "America/Argentina/Buenos_Aires",
};
const ACCESS = { segmented: true, funnel: false, unmetFull: false };

const baseOverview = {
  range: RANGE,
  totals: { pageViews: 10, uniqueVisitors: 5, leads: 1 },
  series: [],
  contactIntent: { whatsappClicks: 0, phoneClicks: 0, contactClicks: 0, leadSubmits: 0 },
  blog: { postViews: 0, postShares: 0 },
  topListings: [],
  access: ACCESS,
};

describe("D39: metricSourceOf", () => {
  it("la plataforma manda sobre el canal", () => {
    expect(metricSourceOf("paid_social", "instagram")).toBe("instagram");
    expect(metricSourceOf("organic_social", "instagram")).toBe("instagram");
    expect(metricSourceOf("paid_search", "google")).toBe("google");
    expect(metricSourceOf("paid_social", "tiktok")).toBe("tiktok");
    expect(metricSourceOf("organic_social", "facebook")).toBe("facebook");
    expect(metricSourceOf("messaging", "whatsapp")).toBe("whatsapp");
  });

  it("canales sin plataforma, directo y sin atribución", () => {
    expect(metricSourceOf("email", null)).toBe("email");
    expect(metricSourceOf("direct", null)).toBe("direct");
    expect(metricSourceOf("messaging", null)).toBe("whatsapp");
    expect(metricSourceOf(null, null)).toBe("unattributed");
    expect(metricSourceOf(undefined, undefined)).toBe("unattributed");
  });

  it("el resto de las fuentes atribuidas es other_utm, nunca other (que es solo el agrupado)", () => {
    expect(metricSourceOf("organic_search", "bing")).toBe("other_utm");
    expect(metricSourceOf("ai_assistant", "chatgpt")).toBe("other_utm");
    expect(metricSourceOf("referral", "other")).toBe("other_utm");
  });

  it("cubre toda combinación de canal y plataforma con un origen válido distinto de other", () => {
    for (const channel of [...TRAFFIC_CHANNELS, null]) {
      for (const platform of [...TRAFFIC_PLATFORMS, null]) {
        const source = metricSourceOf(channel, platform);
        expect(METRIC_SOURCES).toContain(source);
        expect(source).not.toBe("other");
      }
    }
  });

  it("es coherente con la clasificación real del tráfico", () => {
    const ig = classifyTraffic({ utm: { source: "instagram", medium: "paid_social" } });
    expect(metricSourceOf(ig.channel, ig.platform)).toBe("instagram");
    const direct = classifyTraffic(undefined);
    expect(metricSourceOf(direct.channel, direct.platform)).toBe("direct");
  });
});

describe("D39: buildSourceSeries", () => {
  const periods = ["2026-11-01", "2026-11-02", "2026-11-03"];
  const row = (period: string, source: MetricSource, count: number): SourceCountRow => ({
    period,
    source,
    count,
  });

  it("una barra por período, en el orden pedido, con las vacías en []", () => {
    const series = buildSourceSeries(periods, [row("2026-11-02", "google", 4)]);
    expect(series.map((p) => p.period)).toEqual(periods);
    expect(series[0]!.sources).toEqual([]);
    expect(series[1]!.sources).toEqual([{ source: "google", count: 4 }]);
    expect(MetricsSourceSeriesSchema.safeParse(series).success).toBe(true);
  });

  it("acumula filas repetidas y descarta ceros y períodos fuera de rango", () => {
    const series = buildSourceSeries(periods, [
      row("2026-11-01", "direct", 2),
      row("2026-11-01", "direct", 3),
      row("2026-11-01", "email", 0),
      row("2026-12-31", "email", 9),
    ]);
    expect(series[0]!.sources).toEqual([{ source: "direct", count: 5 }]);
  });

  it("con más de MAX_SOURCE_SERIES orígenes agrupa los de menor volumen en other, igual en todas las barras", () => {
    const all: MetricSource[] = [
      "google",
      "instagram",
      "direct",
      "whatsapp",
      "facebook",
      "tiktok",
      "email",
      "unattributed",
    ];
    const rows = all.flatMap((source, i) => [
      row("2026-11-01", source, 100 - i * 10),
      row("2026-11-03", source, 1),
    ]);
    const series = buildSourceSeries(periods, rows);
    for (const point of series) {
      expect(point.sources.length).toBeLessThanOrEqual(MAX_SOURCE_SERIES + 1);
    }
    expect(series[0]!.sources.map((s) => s.source)).toEqual([
      "google",
      "instagram",
      "direct",
      "whatsapp",
      "facebook",
      "tiktok",
      "other",
    ]);
    // email (40) + unattributed (30) pasan a "other"; el total de la barra se conserva
    expect(series[0]!.sources.at(-1)).toEqual({ source: "other", count: 40 + 30 });
    expect(series[2]!.sources.at(-1)).toEqual({ source: "other", count: 2 });
    const total = (p: (typeof series)[number]) => p.sources.reduce((n, s) => n + s.count, 0);
    expect(total(series[0]!)).toBe(
      rows.filter((r) => r.period === "2026-11-01").reduce((n, r) => n + r.count, 0),
    );
    expect(MetricsSourceSeriesSchema.safeParse(series).success).toBe(true);
  });

  it("un other de entrada se trata como cualquier origen a agrupar (nunca queda como serie nombrada)", () => {
    const series = buildSourceSeries(periods, [
      row("2026-11-01", "other", 7),
      row("2026-11-01", "google", 1),
    ]);
    expect(series[0]!.sources).toEqual([
      { source: "google", count: 1 },
      { source: "other", count: 7 },
    ]);
  });

  it("el desempate entre orígenes con igual volumen sigue el orden de METRIC_SOURCES (estable)", () => {
    const series = buildSourceSeries(
      ["2026-11-01"],
      [row("2026-11-01", "direct", 5), row("2026-11-01", "instagram", 5)],
      1,
    );
    expect(series[0]!.sources).toEqual([
      { source: "instagram", count: 5 },
      { source: "other", count: 5 },
    ]);
  });
});

describe("D39: schemas", () => {
  const point = (sources: unknown) => ({ period: "2026-11-01", sources });

  it("válido: una barra con orígenes distintos", () => {
    expect(
      MetricsSourceSeriesSchema.safeParse([
        point([
          { source: "google", count: 3 },
          { source: "direct", count: 1 },
        ]),
      ]).success,
    ).toBe(true);
  });

  it("inválido: origen repetido, origen desconocido, conteo negativo o decimal", () => {
    const dup = MetricsSourceSeriesSchema.safeParse([
      point([
        { source: "google", count: 1 },
        { source: "google", count: 2 },
      ]),
    ]);
    expect(dup.success).toBe(false);
    expect(
      MetricsSourceSeriesSchema.safeParse([point([{ source: "myspace", count: 1 }])]).success,
    ).toBe(false);
    expect(
      MetricsSourceSeriesSchema.safeParse([point([{ source: "google", count: -1 }])]).success,
    ).toBe(false);
    expect(
      MetricsSourceSeriesSchema.safeParse([point([{ source: "google", count: 1.5 }])]).success,
    ).toBe(false);
  });

  it("inválido: más de MAX_SOURCE_SERIES + 1 orígenes en una barra", () => {
    const sources = METRIC_SOURCES.slice(0, MAX_SOURCE_SERIES + 2).map((source) => ({
      source,
      count: 1,
    }));
    expect(MetricsSourceSeriesSchema.safeParse([point(sources)]).success).toBe(false);
  });

  it("inválido: períodos desordenados o repetidos", () => {
    const a = { period: "2026-11-02", sources: [] };
    const b = { period: "2026-11-01", sources: [] };
    expect(MetricsSourceSeriesSchema.safeParse([a, b]).success).toBe(false);
    expect(MetricsSourceSeriesSchema.safeParse([a, a]).success).toBe(false);
  });

  it("expand: el overview sin seriesBySource (API anterior) sigue siendo válido y no lo inventa", () => {
    const parsed = MetricsOverviewDtoSchema.parse(baseOverview);
    expect(parsed.seriesBySource).toBeUndefined();
    const withSeries = MetricsOverviewDtoSchema.parse({
      ...baseOverview,
      seriesBySource: [point([{ source: "google", count: 3 }])],
    });
    expect(withSeries.seriesBySource).toHaveLength(1);
  });

  it("expand: la ficha de la propiedad suma detailViewsSeriesBySource opcional", () => {
    const base = {
      range: RANGE,
      listingId: "11111111-1111-4111-8111-111111111111",
      searchImpressions: 0,
      detailViews: 0,
      uniqueVisitors: 0,
      leads: 0,
      byChannel: [],
      byCampaign: [],
    };
    expect(MetricsListingDtoSchema.safeParse(base).success).toBe(true);
    expect(
      MetricsListingDtoSchema.safeParse({
        ...base,
        detailViewsSeriesBySource: [point([{ source: "tiktok", count: 2 }])],
      }).success,
    ).toBe(true);
    expect(
      MetricsListingDtoSchema.safeParse({
        ...base,
        detailViewsSeriesBySource: [point([{ source: "tiktok", count: -2 }])],
      }).success,
    ).toBe(false);
  });

  it("expand: la query de la ficha acepta granularity opcional (day por defecto) y rechaza una inválida", () => {
    expect(
      MetricsListingQuerySchema.parse({ from: "2026-11-01", to: "2026-11-30" }).granularity,
    ).toBe("day");
    expect(
      MetricsListingQuerySchema.parse({ from: "2026-11-01", to: "2026-11-30", granularity: "week" })
        .granularity,
    ).toBe("week");
    expect(
      MetricsListingQuerySchema.safeParse({
        from: "2026-11-01",
        to: "2026-11-30",
        granularity: "year",
      }).success,
    ).toBe(false);
  });
});
