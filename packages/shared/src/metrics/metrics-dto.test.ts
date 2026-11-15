import { describe, expect, it } from "vitest";
import { ID, collectKeys, firstIssue } from "../collect-keys.fixtures.js";
import { FEATURE_KEYS } from "../enums/feature-key.enum.js";
import {
  GEO_DIMENSIONS,
  METRICS_FEATURES,
  METRIC_DIMENSIONS,
  METRIC_REJECTION_LAYER,
  METRIC_REJECTION_REASONS,
  MIN_UNIQUE_VISITORS_PER_CELL,
  MetricRejectionRowSchema,
  MetricRejectionsDtoSchema,
  MetricSummaryRowSchema,
  MetricsLeadsDtoSchema,
  MetricsListingFunnelDtoSchema,
  MetricsOverviewDtoSchema,
  MetricsTrafficDtoSchema,
  MetricsTrafficQuerySchema,
  SearchSummaryRowSchema,
  UNMET_DEMAND_BASE_LIMIT,
  UnmetDemandDtoSchema,
  isGeoCrossed,
  maskSmallCells,
  metricsAccess,
  type MetricDimension,
} from "./index.js";

const range = {
  from: "2026-11-01",
  to: "2026-11-14",
  granularity: "day",
  timezone: "America/Argentina/Cordoba",
};
const access = { segmented: false, funnel: false, unmetFull: false };

const overview = {
  range,
  totals: { pageViews: 5120, uniqueVisitors: 3890, leads: 41 },
  series: [{ period: "2026-11-01", pageViews: 300, uniqueVisitors: 250, leads: 3 }],
  contactIntent: { whatsappClicks: 58, phoneClicks: 15, contactClicks: 4, leadSubmits: 27 },
  blog: { postViews: 640, postShares: 22 },
  topListings: [{ listingId: ID.a, title: "Casa 3 dormitorios con pileta", views: 412 }],
  access,
};

describe("MetricSummaryRowSchema (resumen diario)", () => {
  const row = {
    day: "2026-11-14",
    eventType: "page_view",
    pageType: "home",
    section: null,
    entityId: null,
    channel: "organic_search",
    platform: "google",
    campaign: null,
    device: "mobile",
    locale: "es",
    country: "AR",
    region: "E",
    count: 10,
    uniqueVisitors: 8,
    entries: 6,
  };

  it("acepta una fila completa y una con todas las dimensiones nulas", () => {
    expect(MetricSummaryRowSchema.safeParse(row).success).toBe(true);
    const bare = {
      ...row,
      pageType: null,
      channel: null,
      platform: null,
      device: null,
      locale: null,
      country: null,
      region: null,
    };
    expect(MetricSummaryRowSchema.safeParse(bare).success).toBe(true);
  });

  it("rechaza únicos o entradas mayores que los eventos, negativos y dimensiones inválidas", () => {
    expect(MetricSummaryRowSchema.safeParse({ ...row, uniqueVisitors: 11 }).success).toBe(false);
    expect(MetricSummaryRowSchema.safeParse({ ...row, entries: 11 }).success).toBe(false);
    expect(MetricSummaryRowSchema.safeParse({ ...row, count: -1 }).success).toBe(false);
    expect(MetricSummaryRowSchema.safeParse({ ...row, device: "tv" }).success).toBe(false);
    expect(MetricSummaryRowSchema.safeParse({ ...row, country: "ARG" }).success).toBe(false);
    expect(MetricSummaryRowSchema.safeParse({ ...row, day: "2026-11-31" }).success).toBe(false);
  });

  it("D3: las dimensiones del resumen son exactamente estas nueve", () => {
    expect([...METRIC_DIMENSIONS]).toEqual([
      "channel",
      "platform",
      "campaign",
      "device",
      "locale",
      "country",
      "region",
      "pageType",
      "section",
    ]);
  });
});

describe("MetricRejection", () => {
  it("cada motivo es una capa del filtro y tiene su número de D3", () => {
    expect([...METRIC_REJECTION_REASONS]).toEqual([
      "invalid_payload",
      "bot_user_agent",
      "visitor_rate_exceeded",
      "spam_referrer",
      "duplicate",
      "lead_honeypot",
      "lead_turnstile",
      "lead_rate_limited",
    ]);
    expect(METRIC_REJECTION_LAYER.lead_honeypot).toBeNull();
    expect(METRIC_REJECTION_LAYER.lead_turnstile).toBeNull();
    expect(METRIC_REJECTION_LAYER.lead_rate_limited).toBeNull();
    expect(METRIC_REJECTION_LAYER.bot_user_agent).toBe(3);
    expect(METRIC_REJECTION_LAYER.visitor_rate_exceeded).toBe(4);
    expect(METRIC_REJECTION_LAYER.spam_referrer).toBe(6);
    expect(METRIC_REJECTION_LAYER.duplicate).toBeNull();
    for (const reason of METRIC_REJECTION_REASONS)
      expect(reason in METRIC_REJECTION_LAYER).toBe(true);
  });

  it("la fila es motivo + día + contador positivo, sin datos del visitante", () => {
    expect(
      MetricRejectionRowSchema.safeParse({ day: "2026-11-14", reason: "bot_user_agent", count: 12 })
        .success,
    ).toBe(true);
    expect(
      MetricRejectionRowSchema.safeParse({ day: "2026-11-14", reason: "lead_honeypot", count: 3 })
        .success,
    ).toBe(true);
    for (const bad of [
      { day: "2026-11-14", reason: "captcha", count: 1 },
      { day: "2026-11-14", reason: "duplicate", count: 0 },
      { day: "hoy", reason: "duplicate", count: 1 },
    ]) {
      expect(MetricRejectionRowSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    const keys = collectKeys(MetricRejectionRowSchema);
    expect(keys.sort()).toEqual(["count", "day", "reason"]);
    expect(
      MetricRejectionsDtoSchema.safeParse({ from: "2026-11-01", to: "2026-11-14", rows: [] })
        .success,
    ).toBe(true);
  });
});

describe("SearchSummaryRowSchema (búsquedas en rangos)", () => {
  const row = {
    day: "2026-11-14",
    operation: "rent",
    propertyTypeId: ID.a,
    localityId: ID.b,
    neighborhoodId: ID.c,
    bedroomsBucket: "2",
    priceBucket: { currency: "ARS", min: 30_000_000, max: 60_000_000 },
    searches: 5,
    zeroResults: 3,
  };

  it("acepta una combinación y una búsqueda sin filtros", () => {
    expect(SearchSummaryRowSchema.safeParse(row).success).toBe(true);
    expect(
      SearchSummaryRowSchema.safeParse({
        ...row,
        operation: null,
        propertyTypeId: null,
        localityId: null,
        neighborhoodId: null,
        bedroomsBucket: "any",
        priceBucket: null,
      }).success,
    ).toBe(true);
    expect(
      SearchSummaryRowSchema.safeParse({
        ...row,
        priceBucket: { currency: "USD", min: 10_000_000, max: null },
      }).success,
    ).toBe(true);
  });

  it("rechaza 0 resultados mayores que las búsquedas, barrio sin localidad, rangos y monedas inválidos", () => {
    expect(SearchSummaryRowSchema.safeParse({ ...row, zeroResults: 6 }).success).toBe(false);
    expect(SearchSummaryRowSchema.safeParse({ ...row, localityId: null }).success).toBe(false);
    expect(SearchSummaryRowSchema.safeParse({ ...row, bedroomsBucket: "5" }).success).toBe(false);
    expect(
      SearchSummaryRowSchema.safeParse({
        ...row,
        priceBucket: { currency: "ARS", min: 60, max: 60 },
      }).success,
    ).toBe(false);
    expect(
      SearchSummaryRowSchema.safeParse({
        ...row,
        priceBucket: { currency: "JPY", min: 0, max: 10 },
      }).success,
    ).toBe(false);
    expect(SearchSummaryRowSchema.safeParse({ ...row, searches: 0, zeroResults: 0 }).success).toBe(
      false,
    );
  });
});

describe("DTOs del panel de métricas", () => {
  it("MetricsOverviewDto acepta el resumen de P1/P6 y rechaza conteos negativos o decimales", () => {
    expect(MetricsOverviewDtoSchema.safeParse(overview).success).toBe(true);
    const bad = { ...overview, totals: { ...overview.totals, pageViews: -1 } };
    expect(MetricsOverviewDtoSchema.safeParse(bad).success).toBe(false);
    const decimal = { ...overview, totals: { ...overview.totals, leads: 0.5 } };
    expect(MetricsOverviewDtoSchema.safeParse(decimal).success).toBe(false);
  });

  it("MetricsOverviewDto limita a 10 las más vistas y exige el rango con su zona horaria", () => {
    const many = Array.from({ length: 11 }, () => overview.topListings[0]);
    expect(MetricsOverviewDtoSchema.safeParse({ ...overview, topListings: many }).success).toBe(
      false,
    );
    expect(
      MetricsOverviewDtoSchema.safeParse({ ...overview, range: { ...range, timezone: "Mundo/X" } })
        .success,
    ).toBe(false);
  });

  it("MetricsTrafficDto: filas por dimensión, leads nulos donde el lead no conoce la dimensión", () => {
    const traffic = {
      range,
      groupBy: ["channel", "platform"],
      rows: [
        {
          dimensions: { channel: "organic_search", platform: "google" },
          pageViews: 2300,
          uniqueVisitors: 1800,
          entries: 1700,
          leads: 18,
          won: 2,
        },
        {
          dimensions: { country: "AR", device: null },
          pageViews: 40,
          uniqueVisitors: 12,
          entries: 10,
          leads: null,
          won: null,
        },
      ],
      hiddenCells: 0,
    };
    expect(MetricsTrafficDtoSchema.safeParse(traffic).success).toBe(true);
    const bad = { ...traffic, rows: [{ ...traffic.rows[0], dimensions: { ciudad: "Paraná" } }] };
    expect(MetricsTrafficDtoSchema.safeParse(bad).success).toBe(false);
    expect(MetricsTrafficDtoSchema.safeParse({ ...traffic, hiddenCells: -1 }).success).toBe(false);
  });

  it("MetricsTrafficDto: hasHiddenCells (nuevo) y hiddenCells (deprecated) conviven (expand/contract)", () => {
    const base = { range, groupBy: ["country"], rows: [] };
    expect(MetricsTrafficDtoSchema.parse({ ...base, hasHiddenCells: true }).hasHiddenCells).toBe(
      true,
    );
    // Compatibilidad hacia atrás: una API anterior manda solo hiddenCells y se deriva el booleano.
    expect(MetricsTrafficDtoSchema.parse({ ...base, hiddenCells: 0 }).hasHiddenCells).toBe(false);
    expect(MetricsTrafficDtoSchema.parse({ ...base, hiddenCells: 2 }).hasHiddenCells).toBe(true);
    // Transición: la API emite ambos.
    expect(
      MetricsTrafficDtoSchema.parse({ ...base, hasHiddenCells: true, hiddenCells: 2 }),
    ).toMatchObject({ hasHiddenCells: true, hiddenCells: 2 });
    expect(MetricsTrafficDtoSchema.parse(base).hasHiddenCells).toBe(false);
    // Inválidos: número o texto en el booleano, contradicción entre ambos.
    expect(MetricsTrafficDtoSchema.safeParse({ ...base, hasHiddenCells: 1 }).success).toBe(false);
    expect(MetricsTrafficDtoSchema.safeParse({ ...base, hasHiddenCells: "true" }).success).toBe(
      false,
    );
    expect(
      MetricsTrafficDtoSchema.safeParse({ ...base, hasHiddenCells: false, hiddenCells: 3 }).success,
    ).toBe(false);
  });

  it("MetricsListingFunnelDto: embudo con días en el mercado nulo si nunca se publicó", () => {
    const funnel = {
      range,
      listingId: ID.a,
      views: 412,
      interactions: { whatsappClicks: 20, phoneClicks: 10, contactClicks: 3, shares: 4, total: 37 },
      leads: 6,
      visitsScheduled: 2,
      visitsCompleted: 1,
      won: 0,
      daysOnMarket: 23,
    };
    expect(MetricsListingFunnelDtoSchema.safeParse(funnel).success).toBe(true);
    expect(MetricsListingFunnelDtoSchema.safeParse({ ...funnel, daysOnMarket: null }).success).toBe(
      true,
    );
    expect(MetricsListingFunnelDtoSchema.safeParse({ ...funnel, listingId: "casa" }).success).toBe(
      false,
    );
    expect(MetricsListingFunnelDtoSchema.safeParse({ ...funnel, won: -1 }).success).toBe(false);
  });

  it("MetricsLeadsDto: la primera respuesta y los motivos son nulos sin la feature", () => {
    const base = {
      range,
      totals: { received: 41, open: 20, won: 3, lost: 18 },
      bySource: [
        { source: "form", count: 30 },
        { source: "manual_whatsapp", count: 11 },
      ],
      firstResponse: null,
      lostReasons: null,
      access,
    };
    expect(MetricsLeadsDtoSchema.safeParse(base).success).toBe(true);
    const premium = {
      ...base,
      firstResponse: { sampleSize: 30, averageSeconds: 14_400, medianSeconds: 3600 },
      lostReasons: [{ reason: "price", count: 9 }],
      access: { segmented: true, funnel: true, unmetFull: true },
    };
    expect(MetricsLeadsDtoSchema.safeParse(premium).success).toBe(true);
    expect(
      MetricsLeadsDtoSchema.safeParse({
        ...premium,
        lostReasons: [{ reason: "aburrimiento", count: 1 }],
      }).success,
    ).toBe(false);
  });

  it("UnmetDemandDto: top 5 limitado (Base) y detalle completo paginado (Premium)", () => {
    const item = {
      operation: "rent",
      propertyType: { id: ID.a, name: "Departamento" },
      location: { id: ID.b, name: "Centro", kind: "neighborhood" },
      bedrooms: "2",
      price: null,
      searches: 40,
      zeroResults: 38,
    };
    const base = {
      range,
      items: [item],
      total: 12,
      page: 1,
      pageSize: 5,
      isLimited: true,
      limit: 5,
    };
    expect(UnmetDemandDtoSchema.safeParse(base).success).toBe(true);
    const full = { ...base, pageSize: 20, isLimited: false, limit: null };
    expect(UnmetDemandDtoSchema.safeParse(full).success).toBe(true);
    expect(
      UnmetDemandDtoSchema.safeParse({
        ...base,
        items: [{ ...item, location: { ...item.location, kind: "province" } }],
      }).success,
    ).toBe(false);
    expect(UNMET_DEMAND_BASE_LIMIT).toBe(5);
  });

  it("los DTOs de métricas son agregados: sin datos personales, hash del visitante, IP ni tenant", () => {
    // `hash(?!idden)`: no confundir `hasHiddenCells` (booleano RT-12) con un hash de visitante.
    const FORBIDDEN =
      /mail|phone(?!Clicks)|(first|last|full|contact|person)name|cookie|visitor(?!s)|tenant|message|address|^ip|token|session|hash(?!idden)|contactId|^lead$|leadId/i;
    for (const schema of [
      MetricsOverviewDtoSchema,
      MetricsTrafficDtoSchema,
      MetricsListingFunnelDtoSchema,
      MetricsLeadsDtoSchema,
      UnmetDemandDtoSchema,
      MetricSummaryRowSchema,
      SearchSummaryRowSchema,
    ]) {
      const keys = collectKeys(schema);
      expect(keys.length).toBeGreaterThan(0);
      for (const key of keys) expect(FORBIDDEN.test(key), key).toBe(false);
    }
  });
});

describe("MetricsTrafficQuerySchema (groupBy)", () => {
  const base = { from: "2026-11-01", to: "2026-11-14" };

  it("acepta una lista separada por comas (URL) o un arreglo, de 1 a 3 dimensiones", () => {
    const r = MetricsTrafficQuerySchema.safeParse({ ...base, groupBy: "channel,platform" });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.groupBy).toEqual(["channel", "platform"]);
    expect(MetricsTrafficQuerySchema.safeParse({ ...base, groupBy: ["country"] }).success).toBe(
      true,
    );
    expect(MetricsTrafficQuerySchema.parse({ ...base, groupBy: "device" }).limit).toBe(50);
  });

  it("rechaza dimensiones desconocidas, repetidas, más de 3, vacías y un límite fuera de rango", () => {
    for (const groupBy of [
      "ciudad",
      "channel,channel",
      "channel,platform,campaign,device",
      "",
      [],
    ]) {
      expect(
        MetricsTrafficQuerySchema.safeParse({ ...base, groupBy }).success,
        String(groupBy),
      ).toBe(false);
    }
    expect(
      MetricsTrafficQuerySchema.safeParse({ ...base, groupBy: "channel", limit: 201 }).success,
    ).toBe(false);
    expect(
      MetricsTrafficQuerySchema.safeParse({ ...base, groupBy: "channel", limit: 0 }).success,
    ).toBe(false);
    expect(
      firstIssue(
        MetricsTrafficQuerySchema.safeParse({
          from: "2026-11-14",
          to: "2026-11-01",
          groupBy: "channel",
        }),
      )?.message,
    ).toBe("La fecha inicial no puede ser posterior a la final");
  });
});

describe("RT-12: celdas con menos de 3 visitantes únicos", () => {
  const rows = [
    { key: "AR/E", uniqueVisitors: 9 },
    { key: "AR/S", uniqueVisitors: 3 },
    { key: "BR/SP", uniqueVisitors: 2 },
    { key: "UY/MO", uniqueVisitors: 1 },
  ];

  it("el umbral es 3", () => {
    expect(MIN_UNIQUE_VISITORS_PER_CELL).toBe(3);
  });

  it("cruzar geografía con otra dimensión quita las celdas con menos de 3 y cuenta cuántas", () => {
    for (const groupBy of [
      ["country", "device"],
      ["region", "pageType"],
      ["country", "region"],
      ["channel", "country", "locale"],
    ] as MetricDimension[][]) {
      const masked = maskSmallCells(rows, groupBy);
      expect(
        masked.rows.map((r) => r.key),
        groupBy.join(),
      ).toEqual(["AR/E", "AR/S"]);
      expect(masked.hiddenCells).toBe(2);
      expect(masked.hasHiddenCells).toBe(true);
    }
  });

  it("exactamente 3 se muestra; 2 se oculta", () => {
    const masked = maskSmallCells(
      [{ uniqueVisitors: 3 }, { uniqueVisitors: 2 }],
      ["country", "device"],
    );
    expect(masked.rows).toEqual([{ uniqueVisitors: 3 }]);
    expect(masked.hiddenCells).toBe(1);
    expect(masked.hasHiddenCells).toBe(true);
  });

  it("sin cruzar geografía no se oculta nada (solo geografía, o geografía no incluida)", () => {
    expect(isGeoCrossed(["country"])).toBe(false);
    expect(isGeoCrossed(["channel", "device"])).toBe(false);
    for (const groupBy of [
      ["country"],
      ["region"],
      ["channel", "platform"],
    ] as MetricDimension[][]) {
      const masked = maskSmallCells(rows, groupBy);
      expect(masked.rows).toHaveLength(4);
      expect(masked.hiddenCells).toBe(0);
      expect(masked.hasHiddenCells).toBe(false);
    }
  });

  it("las dimensiones de geografía son país y región", () => {
    expect([...GEO_DIMENSIONS]).toEqual(["country", "region"]);
    for (const g of GEO_DIMENSIONS) expect(METRIC_DIMENSIONS).toContain(g);
  });

  it("no modifica las filas recibidas", () => {
    const input = [{ uniqueVisitors: 1 }, { uniqueVisitors: 5 }];
    const copy = structuredClone(input);
    maskSmallCells(input, ["country", "device"]);
    expect(input).toEqual(copy);
  });
});

describe("gating por plan (D5, P6)", () => {
  it("cada sección está atada a una clave de feature que existe", () => {
    expect(METRICS_FEATURES).toEqual({
      traffic: "metrics.segmented",
      funnel: "metrics.funnel",
      unmetFull: "search.unmet.full",
    });
    for (const key of Object.values(METRICS_FEATURES)) expect(FEATURE_KEYS).toContain(key);
  });

  it("Base no ve nada segmentado; Premium lo ve todo; cada clave habilita solo lo suyo", () => {
    expect(metricsAccess([])).toEqual({ segmented: false, funnel: false, unmetFull: false });
    expect(metricsAccess(["blog", "i18n"])).toEqual({
      segmented: false,
      funnel: false,
      unmetFull: false,
    });
    expect(metricsAccess(["metrics.segmented", "metrics.funnel", "search.unmet.full"])).toEqual({
      segmented: true,
      funnel: true,
      unmetFull: true,
    });
    expect(metricsAccess(new Set(["metrics.funnel"] as const))).toEqual({
      segmented: false,
      funnel: true,
      unmetFull: false,
    });
  });
});
