import type { z } from "zod";
import {
  MetricRejectionsDtoSchema,
  MetricsLeadsDtoSchema,
  MetricsListingFunnelDtoSchema,
  MetricsOverviewDtoSchema,
  MetricsTrafficDtoSchema,
  UnmetDemandDtoSchema,
  type MetricRejectionsDto,
  type MetricsAccess,
  type MetricsLeadsDto,
  type MetricsListingFunnelDto,
  type MetricsOverviewDto,
  type MetricsTrafficView,
  type UnmetDemandDto,
} from "@smartprop/shared";

/**
 * Fabricas de DTOs de metricas para las pruebas. Cada una pasa por el schema de `packages/shared`: si el contrato
 * cambia, las pruebas del panel fallan aca y no con datos que la API nunca mandaria. Datos ficticios.
 */
export const uuid = (n: number): string =>
  `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;

export const PREMIUM: MetricsAccess = { segmented: true, funnel: true, unmetFull: true };
export const BASE: MetricsAccess = { segmented: false, funnel: false, unmetFull: false };

const TZ = "America/Argentina/Cordoba" as const;

export function overview(over: Partial<MetricsOverviewDto> = {}): MetricsOverviewDto {
  return MetricsOverviewDtoSchema.parse({
    range: { from: "2026-10-16", to: "2026-11-14", granularity: "day", timezone: TZ },
    totals: { pageViews: 5120, uniqueVisitors: 3890, leads: 41 },
    series: [
      { period: "2026-11-12", pageViews: 120, uniqueVisitors: 90, leads: 1 },
      { period: "2026-11-13", pageViews: 300, uniqueVisitors: 200, leads: 3 },
      { period: "2026-11-14", pageViews: 0, uniqueVisitors: 0, leads: 0 },
    ],
    contactIntent: { whatsappClicks: 58, phoneClicks: 15, contactClicks: 0, leadSubmits: 27 },
    blog: { postViews: 640, postShares: 22 },
    topListings: [{ listingId: uuid(1), title: "Casa 3 dorm. con pileta", views: 412 }],
    access: PREMIUM,
    ...over,
  });
}

/** Lo que manda la API (entrada del schema): `hasHiddenCells` es el contrato; `hiddenCells` es el conteo deprecated. */
type TrafficInput = Partial<z.input<typeof MetricsTrafficDtoSchema>>;

export function traffic(over: TrafficInput = {}): MetricsTrafficView {
  return MetricsTrafficDtoSchema.parse({
    range: { from: "2026-10-16", to: "2026-11-14", granularity: "day", timezone: TZ },
    groupBy: ["channel", "platform", "campaign"],
    rows: [
      {
        dimensions: { channel: "organic_search", platform: "google", campaign: null },
        pageViews: 2300,
        uniqueVisitors: 1800,
        entries: 1900,
        leads: 18,
        won: 2,
      },
      {
        dimensions: { channel: "paid_social", platform: "instagram", campaign: "loteo-norte" },
        pageViews: 1100,
        uniqueVisitors: 900,
        entries: 1000,
        leads: 9,
        won: 1,
      },
    ],
    hasHiddenCells: false,
    ...over,
  });
}

export function geo(over: TrafficInput = {}): MetricsTrafficView {
  return traffic({
    groupBy: ["country", "device"],
    rows: [
      {
        dimensions: { country: "AR", device: "mobile" },
        pageViews: 400,
        uniqueVisitors: 300,
        entries: 0,
        leads: null,
        won: null,
      },
      {
        dimensions: { country: "BR", device: "desktop" },
        pageViews: 40,
        uniqueVisitors: 12,
        entries: 0,
        leads: null,
        won: null,
      },
    ],
    ...over,
  });
}

export function leadMetrics(over: Partial<MetricsLeadsDto> = {}): MetricsLeadsDto {
  return MetricsLeadsDtoSchema.parse({
    range: { from: "2026-10-16", to: "2026-11-14", granularity: "day", timezone: TZ },
    totals: { received: 41, open: 20, won: 3, lost: 18 },
    bySource: [
      { source: "form", count: 35 },
      { source: "manual_whatsapp", count: 6 },
    ],
    firstResponse: { sampleSize: 30, averageSeconds: 14_400, medianSeconds: 3_600 },
    lostReasons: [
      { reason: "price", count: 10 },
      { reason: "no_response", count: 8 },
    ],
    access: PREMIUM,
    ...over,
  });
}

export function funnel(over: Partial<MetricsListingFunnelDto> = {}): MetricsListingFunnelDto {
  return MetricsListingFunnelDtoSchema.parse({
    range: { from: "2026-10-16", to: "2026-11-14", granularity: "day", timezone: TZ },
    listingId: uuid(1),
    views: 412,
    interactions: { whatsappClicks: 20, phoneClicks: 7, contactClicks: 5, shares: 5, total: 37 },
    leads: 6,
    visitsScheduled: 1,
    visitsCompleted: 0,
    won: 0,
    daysOnMarket: 23,
    ...over,
  });
}

export function unmet(over: Partial<UnmetDemandDto> = {}): UnmetDemandDto {
  return UnmetDemandDtoSchema.parse({
    range: { from: "2026-10-16", to: "2026-11-14", granularity: "day", timezone: TZ },
    items: [
      {
        operation: "rent",
        propertyType: { id: uuid(30), name: "Departamento" },
        location: { id: uuid(31), name: "Centro", kind: "locality" },
        bedrooms: "2",
        price: { currency: "ARS", min: 50_000_000, max: 100_000_000 },
        searches: 50,
        zeroResults: 38,
      },
      {
        operation: "sale",
        propertyType: null,
        location: null,
        bedrooms: "any",
        price: null,
        searches: 12,
        zeroResults: 9,
      },
    ],
    total: 2,
    page: 1,
    pageSize: 20,
    isLimited: false,
    limit: null,
    ...over,
  });
}

export function rejections(over: Partial<MetricRejectionsDto> = {}): MetricRejectionsDto {
  return MetricRejectionsDtoSchema.parse({
    from: "2026-10-16",
    to: "2026-11-14",
    rows: [
      { day: "2026-11-13", reason: "bot_user_agent", count: 7 },
      { day: "2026-11-14", reason: "bot_user_agent", count: 3 },
      { day: "2026-11-14", reason: "duplicate", count: 2 },
    ],
    ...over,
  });
}

/** Resultado de un loader. */
export const ok = <T>(data: T) => ({ ok: true as const, data });
export const failed = (statusCode = 503) => ({
  ok: false as const,
  locked: false as const,
  statusCode,
});
export const locked = () => ({ ok: false as const, locked: true as const, statusCode: 403 });
