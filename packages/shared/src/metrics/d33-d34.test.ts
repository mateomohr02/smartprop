import { describe, expect, it } from "vitest";
import { ID } from "../collect-keys.fixtures.js";
import { MAX_PAGE_SIZE } from "../inventory/limits.js";
import {
  BeaconBatchSchema,
  BeaconEventSchema,
  IngestRequestSchema,
  MAX_LISTING_CAMPAIGN_ROWS,
  MAX_SEARCH_IMPRESSION_LISTINGS,
  MetricsListingDtoSchema,
  MetricsListingQuerySchema,
  MetricsOverviewDtoSchema,
  isEntryPageView,
} from "./index.js";

const pageView = { type: "page_view", pageType: "home", locale: "es" };
const uuid = (n: number) => `550e8400-e29b-41d4-a716-${String(n).padStart(12, "0")}`;

describe("D33: entry en el beacon", () => {
  it("válido: entry true y false en page_view", () => {
    expect(BeaconEventSchema.safeParse({ ...pageView, entry: true }).success).toBe(true);
    expect(BeaconEventSchema.safeParse({ ...pageView, entry: false }).success).toBe(true);
  });

  it("entry ausente = true (compatibilidad con sitios anteriores)", () => {
    const old = BeaconEventSchema.parse(pageView);
    expect(old.entry).toBeUndefined();
    expect(isEntryPageView(old)).toBe(true);
    expect(isEntryPageView({ type: "page_view", entry: true })).toBe(true);
    expect(isEntryPageView({ type: "page_view", entry: false })).toBe(false);
    expect(isEntryPageView({ type: "section_view" })).toBe(false);
  });

  it("inválido: entry que no es booleano o en otro tipo de evento", () => {
    expect(BeaconEventSchema.safeParse({ ...pageView, entry: "si" }).success).toBe(false);
    const other = BeaconEventSchema.safeParse({
      type: "property_view",
      pageType: "property_detail",
      listingId: ID.a,
      locale: "es",
      entry: true,
    });
    expect(other.success).toBe(false);
    if (!other.success) {
      expect(other.error.issues[0]?.message).toBe(
        "El indicador de entrada solo corresponde a la vista de página",
      );
    }
  });
});

describe("D34: search_impression en el beacon", () => {
  const impression = {
    type: "search_impression",
    pageType: "listing",
    locale: "es",
    listingIds: [ID.a, ID.b],
  };

  it("válido: de 1 a MAX_PAGE_SIZE publicaciones distintas, también en el lote y en el ingreso", () => {
    expect(BeaconEventSchema.safeParse(impression).success).toBe(true);
    expect(BeaconEventSchema.safeParse({ ...impression, listingIds: [ID.a] }).success).toBe(true);
    const max = Array.from({ length: MAX_SEARCH_IMPRESSION_LISTINGS }, (_, i) => uuid(i + 1));
    expect(MAX_SEARCH_IMPRESSION_LISTINGS).toBe(MAX_PAGE_SIZE);
    expect(BeaconEventSchema.safeParse({ ...impression, listingIds: max }).success).toBe(true);
    expect(BeaconBatchSchema.safeParse({ events: [impression] }).success).toBe(true);
    expect(
      IngestRequestSchema.safeParse({ events: [impression], context: { userAgent: "Mozilla/5.0" } })
        .success,
    ).toBe(true);
  });

  it("inválido: publicaciones duplicadas", () => {
    const r = BeaconEventSchema.safeParse({ ...impression, listingIds: [ID.a, ID.a] });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe("Hay publicaciones repetidas");
  });

  it("inválido: vacío, sin listingIds, más del tope o ids que no son uuid", () => {
    expect(BeaconEventSchema.safeParse({ ...impression, listingIds: [] }).success).toBe(false);
    const missing = BeaconEventSchema.safeParse({ ...impression, listingIds: undefined });
    expect(missing.success).toBe(false);
    if (!missing.success) {
      expect(missing.error.issues[0]?.message).toBe(
        "El evento de apariciones necesita las publicaciones",
      );
    }
    const over = Array.from({ length: MAX_SEARCH_IMPRESSION_LISTINGS + 1 }, (_, i) => uuid(i + 1));
    expect(BeaconEventSchema.safeParse({ ...impression, listingIds: over }).success).toBe(false);
    expect(BeaconEventSchema.safeParse({ ...impression, listingIds: ["x"] }).success).toBe(false);
  });

  it("inválido: mezclas con listingId o con otros tipos", () => {
    expect(BeaconEventSchema.safeParse({ ...impression, listingId: ID.a }).success).toBe(false);
    expect(BeaconEventSchema.safeParse({ ...pageView, listingIds: [ID.a] }).success).toBe(false);
  });

  it("inválido: no combina con `section`, `postId` ni `entry` (el comentario del contrato lo promete)", () => {
    const withSection = BeaconEventSchema.safeParse({ ...impression, section: "hero" });
    expect(withSection.success).toBe(false);
    if (!withSection.success) {
      expect(withSection.error.issues.map((i) => i.path.join("."))).toContain("section");
    }
    expect(BeaconEventSchema.safeParse({ ...impression, postId: ID.a }).success).toBe(false);
    expect(BeaconEventSchema.safeParse({ ...impression, entry: true }).success).toBe(false);
  });
});

describe("D33: visitas, páginas vistas y desglose en el resumen", () => {
  const range = {
    from: "2026-11-01",
    to: "2026-11-14",
    granularity: "day",
    timezone: "America/Argentina/Cordoba",
  };
  const overview = {
    range,
    totals: { pageViews: 5120, uniqueVisitors: 3890, leads: 41 },
    series: [{ period: "2026-11-01", pageViews: 300, uniqueVisitors: 250, leads: 3 }],
    contactIntent: { whatsappClicks: 58, phoneClicks: 15, contactClicks: 4, leadSubmits: 27 },
    blog: { postViews: 10, postShares: 1 },
    topListings: [],
    access: { segmented: false, funnel: false, unmetFull: false },
  };

  it("expand: una respuesta anterior (sin visits ni desglose) sigue siendo válida", () => {
    const r = MetricsOverviewDtoSchema.parse(overview);
    expect(r.totals.visits).toBeUndefined();
    expect(r.pageViewsByPage).toBeUndefined();
  });

  it("válido: visits, pageViews y uniqueVisitors distintos, y desglose por tipo de página", () => {
    const r = MetricsOverviewDtoSchema.parse({
      ...overview,
      totals: { visits: 1800, pageViews: 5120, uniqueVisitors: 1500, leads: 41 },
      series: [
        { period: "2026-11-01", visits: 120, pageViews: 300, uniqueVisitors: 100, leads: 3 },
      ],
      pageViewsByPage: [
        { pageType: "home", pageViews: 2000, uniqueVisitors: 900 },
        { pageType: "listing", pageViews: 1500, uniqueVisitors: 700 },
      ],
    });
    expect(r.totals.visits).toBe(1800);
    expect(r.pageViewsByPage).toHaveLength(2);
  });

  it("inválido: tipo de página desconocido, conteo negativo o visits decimal", () => {
    const bad = (extra: object) =>
      MetricsOverviewDtoSchema.safeParse({ ...overview, ...extra }).success;
    expect(
      bad({ pageViewsByPage: [{ pageType: "/propiedades", pageViews: 1, uniqueVisitors: 1 }] }),
    ).toBe(false);
    expect(bad({ pageViewsByPage: [{ pageType: "home", pageViews: -1, uniqueVisitors: 1 }] })).toBe(
      false,
    );
    expect(bad({ totals: { ...overview.totals, visits: 1.5 } })).toBe(false);
  });
});

describe("D34: métricas por publicación", () => {
  const range = {
    from: "2026-11-01",
    to: "2026-11-14",
    granularity: "day",
    timezone: "America/Argentina/Cordoba",
    hasPendingDays: false,
  };
  const dto = {
    range,
    listingId: ID.a,
    searchImpressions: 900,
    detailViews: 120,
    uniqueVisitors: 95,
    leads: 4,
    byChannel: [
      { channel: "organic_search", detailViews: 80, leads: 2 },
      { channel: null, detailViews: 0, leads: 1 },
    ],
    byCampaign: [{ campaign: "loteo-norte", detailViews: 30, leads: 1 }],
  };

  it("válido: el DTO completo", () => {
    expect(MetricsListingDtoSchema.safeParse(dto).success).toBe(true);
    expect(
      MetricsListingDtoSchema.parse({
        ...dto,
        byCampaign: [{ campaign: null, detailViews: 1, leads: 0 }],
      }),
    );
  });

  it("inválido: canal desconocido, conteo negativo, listingId que no es uuid y demasiadas campañas", () => {
    const bad = (extra: object) => MetricsListingDtoSchema.safeParse({ ...dto, ...extra }).success;
    expect(bad({ byChannel: [{ channel: "tv", detailViews: 1, leads: 0 }] })).toBe(false);
    expect(bad({ searchImpressions: -1 })).toBe(false);
    expect(bad({ listingId: "abc" })).toBe(false);
    const many = Array.from({ length: MAX_LISTING_CAMPAIGN_ROWS + 1 }, (_, i) => ({
      campaign: `c${i}`,
      detailViews: 1,
      leads: 0,
    }));
    expect(bad({ byCampaign: many })).toBe(false);
  });

  it("consulta: rango obligatorio y ordenado", () => {
    expect(
      MetricsListingQuerySchema.safeParse({ from: "2026-11-01", to: "2026-11-14" }).success,
    ).toBe(true);
    expect(
      MetricsListingQuerySchema.safeParse({ from: "2026-11-14", to: "2026-11-01" }).success,
    ).toBe(false);
    expect(MetricsListingQuerySchema.safeParse({ from: "2026-11-01" }).success).toBe(false);
  });
});
