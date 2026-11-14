import { z } from "zod";
import { DeviceTypeSchema } from "../enums/device-type.enum.js";
import { ListingOperationSchema } from "../enums/listing-operation.enum.js";
import { MetricEventTypeSchema } from "../enums/metric-event-type.enum.js";
import { MetricPageTypeSchema } from "../enums/metric-page-type.enum.js";
import { MetricRejectionReasonSchema } from "../enums/metric-rejection-reason.enum.js";
import { PriceCurrencySchema } from "../enums/price-currency.enum.js";
import { TrafficChannelSchema } from "../enums/traffic-channel.enum.js";
import { TrafficPlatformSchema } from "../enums/traffic-platform.enum.js";
import { LocaleSchema } from "../site/locale.js";
import { SectionTypeSchema } from "../site/sections.schema.js";
import { DayKeySchema } from "./day-key.js";

/**
 * Dimensiones por las que se puede segmentar una consulta de métricas (D3, "Almacenamiento y retención").
 * REGLA de D3: toda segmentación que se quiera consultar después de 30 días debe ser una dimensión del
 * resumen; lo que no esté acá se pierde con el crudo. Son las columnas de `MetricSummary` salvo `eventType`
 * (siempre presente) y `entityId` (publicación o nota).
 */
export const METRIC_DIMENSIONS = [
  "channel",
  "platform",
  "campaign",
  "device",
  "locale",
  "country",
  "region",
  "pageType",
  "section",
] as const;
export const MetricDimensionSchema = z.enum(METRIC_DIMENSIONS, "La dimensión no es válida");
export type MetricDimension = z.infer<typeof MetricDimensionSchema>;

/** Dimensiones de geografía: las que RT-12 protege. */
export const GEO_DIMENSIONS = ["country", "region"] as const satisfies readonly MetricDimension[];

/**
 * Una fila de `MetricSummary` (modelo-datos E05): clave única = día + todas las dimensiones; `UPSERT`
 * idempotente (MET-06). Las dimensiones sin valor son `null`. `day` es el día del calendario de
 * `Tenant.timezone` (L06). `uniqueVisitors` es por día (D3: no hay únicos mensuales). Es el contrato interno
 * del cron; el panel recibe los DTOs de `metrics.dto.ts`.
 */
export const MetricSummaryRowSchema = z
  .object({
    day: DayKeySchema,
    eventType: MetricEventTypeSchema,
    pageType: MetricPageTypeSchema.nullable(),
    section: SectionTypeSchema.nullable(),
    /** Publicación o nota a la que se refiere el evento. */
    entityId: z.uuid().nullable(),
    channel: TrafficChannelSchema.nullable(),
    platform: TrafficPlatformSchema.nullable(),
    campaign: z.string().max(100).nullable(),
    device: DeviceTypeSchema.nullable(),
    locale: LocaleSchema.nullable(),
    country: z
      .string()
      .regex(/^[A-Z]{2}$/)
      .nullable(),
    region: z
      .string()
      .regex(/^[A-Z0-9]{1,3}$/)
      .nullable(),
    count: z.number().int().min(0),
    uniqueVisitors: z.number().int().min(0),
    /** Visitas que empezaron en esa página (primer `page_view` del visitante en el día). */
    entries: z.number().int().min(0),
  })
  .refine((r) => r.uniqueVisitors <= r.count, {
    message: "Los visitantes únicos no pueden superar a los eventos",
    path: ["uniqueVisitors"],
  })
  .refine((r) => r.entries <= r.count, {
    message: "Las entradas no pueden superar a los eventos",
    path: ["entries"],
  });
export type MetricSummaryRow = z.infer<typeof MetricSummaryRowSchema>;

/**
 * Contador de eventos descartados (`MetricRejection`, D3): por motivo y por día. El día es el día UTC del
 * rechazo (el rechazo no pertenece a la zona de un visitante). Sin datos del visitante.
 */
export const MetricRejectionRowSchema = z.object({
  day: DayKeySchema,
  reason: MetricRejectionReasonSchema,
  count: z.number().int().min(1),
});
export type MetricRejectionRow = z.infer<typeof MetricRejectionRowSchema>;

/**
 * Dormitorios de una búsqueda, agrupados (D3: "combinación normalizada en rangos"). `any` = sin filtro. Es el
 * mínimo de dormitorios del filtro "N+" del listado (1 a 10); de 4 en adelante se agrupa. Propuesta: D3 no
 * fija los rangos (ver el informe de M6-01).
 */
export const SEARCH_BEDROOMS_BUCKETS = ["any", "1", "2", "3", "4_plus"] as const;
export const SearchBedroomsBucketSchema = z.enum(
  SEARCH_BEDROOMS_BUCKETS,
  "El rango de dormitorios no es válido",
);
export type SearchBedroomsBucket = z.infer<typeof SearchBedroomsBucketSchema>;

/** Rango de precio de una búsqueda: límites en la unidad mínima de la moneda; `max` nulo = sin tope. */
export const SearchPriceBucketSchema = z
  .object({
    currency: PriceCurrencySchema,
    min: z.number().int().min(0),
    max: z.number().int().positive().nullable(),
  })
  .refine((b) => b.max === null || b.max > b.min, {
    message: "El tope del rango debe ser mayor que el mínimo",
    path: ["max"],
  });
export type SearchPriceBucket = z.infer<typeof SearchPriceBucketSchema>;

/**
 * Una fila de `SearchSummary` (modelo-datos E05): combinación de operación, tipo, zona, dormitorios y rango
 * de precio por día, con las búsquedas y las que dieron 0 resultados. La zona es la localidad y, si la
 * búsqueda la fijó, el barrio.
 */
export const SearchSummaryRowSchema = z
  .object({
    day: DayKeySchema,
    operation: ListingOperationSchema.nullable(),
    propertyTypeId: z.uuid().nullable(),
    localityId: z.uuid().nullable(),
    neighborhoodId: z.uuid().nullable(),
    bedroomsBucket: SearchBedroomsBucketSchema,
    priceBucket: SearchPriceBucketSchema.nullable(),
    searches: z.number().int().min(1),
    zeroResults: z.number().int().min(0),
  })
  .refine((r) => r.zeroResults <= r.searches, {
    message: "Las búsquedas sin resultados no pueden superar al total",
    path: ["zeroResults"],
  })
  .refine((r) => r.neighborhoodId === null || r.localityId !== null, {
    message: "El barrio necesita la localidad",
    path: ["neighborhoodId"],
  });
export type SearchSummaryRow = z.infer<typeof SearchSummaryRowSchema>;
