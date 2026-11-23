import { z } from "zod";
import { paginationShape } from "../common/pagination.schema.js";
import { defineTableQuery } from "../common/table-query.js";
import { LeadLostReasonSchema } from "../enums/lead-lost-reason.enum.js";
import { LeadSourceSchema } from "../enums/lead-source.enum.js";
import { LISTING_OPERATIONS, ListingOperationSchema } from "../enums/listing-operation.enum.js";
import { METRIC_PAGE_TYPES, MetricPageTypeSchema } from "../enums/metric-page-type.enum.js";
import { TrafficChannelSchema } from "../enums/traffic-channel.enum.js";
import { DayKeySchema } from "./day-key.js";
import { MetricsAccessSchema } from "./gating.js";
import {
  MetricsRangeDtoSchema,
  MetricsRangeQuerySchema,
  checkMetricsRange,
} from "./range.schema.js";
import { MetricsSourceSeriesSchema } from "./source-series.js";
import {
  MetricDimensionSchema,
  MetricRejectionRowSchema,
  SearchBedroomsBucketSchema,
  SearchPriceBucketSchema,
} from "./summary.schema.js";

/**
 * DTOs de las métricas del panel (P1, P6). Son AGREGADOS: nunca llevan datos personales, ni el hash diario
 * del visitante, ni `tenantId`. Los días son del calendario de `Tenant.timezone` (`range.timezone`). Los
 * conteos son enteros. El panel calcula los porcentajes (por ejemplo la conversión = leads / páginas vistas).
 */

const count = z.number().int().min(0);

/** Cantidad máxima de publicaciones de "más vistas". */
export const MAX_TOP_LISTINGS = 10;

// ---------------------------------------------------------------------------------------------------------
// GET /metrics/overview (todos los planes)
// ---------------------------------------------------------------------------------------------------------

/**
 * D33: "Páginas vistas" por tipo de página. D3 guarda el TIPO de página y nunca la URL, así que el desglose es por
 * `pageType` (no hay ruta que normalizar): ver el informe del contrato. `uniqueVisitors` es por día (suma diaria).
 */
export const PageViewsByPageRowSchema = z.object({
  pageType: MetricPageTypeSchema,
  pageViews: count,
  uniqueVisitors: count,
});
export type PageViewsByPageRow = z.infer<typeof PageViewsByPageRowSchema>;

/** Un tipo de página aparece una sola vez: el tope es la cantidad de tipos. */
export const MAX_PAGE_VIEW_ROWS = METRIC_PAGE_TYPES.length;

/** Un punto de la serie de visitas (un día, una semana o un mes según la granularidad). */
export const MetricsSeriesPointSchema = z.object({
  /** Primer día del período (el propio día, el lunes de la semana o el día 1 del mes). */
  period: DayKeySchema,
  /**
   * D33 (expand): visitas = entradas al sitio (primer `page_view` de una carga cuyo referrer no es el sitio). Opcional:
   * una API anterior no lo manda y el panel muestra "—", nunca 0.
   */
  visits: count.optional(),
  pageViews: count,
  /** Suma de visitantes únicos DIARIOS: no hay únicos mensuales reales (D3). */
  uniqueVisitors: count,
  leads: count,
});
export type MetricsSeriesPoint = z.infer<typeof MetricsSeriesPointSchema>;

/**
 * Intención de contacto: WhatsApp, formulario y llamada (D3). Son los conteos crudos por tipo de evento;
 * el panel arma los porcentajes ("WhatsApp 58% · Formulario 27% · Llamada 15%").
 */
export const ContactIntentSchema = z.object({
  whatsappClicks: count,
  phoneClicks: count,
  contactClicks: count,
  leadSubmits: count,
});
export type ContactIntent = z.infer<typeof ContactIntentSchema>;

export const TopListingSchema = z.object({
  listingId: z.uuid(),
  title: z.string().nullable(),
  views: count,
});

export const MetricsOverviewDtoSchema = z.object({
  range: MetricsRangeDtoSchema,
  totals: z.object({
    /**
     * D33 (expand): VISITAS = entradas al sitio (`page_view` con `entry` verdadero o ausente). Opcional: una API
     * anterior solo manda `pageViews`, que antes de D33 el panel mostraba como "visitas".
     */
    visits: count.optional(),
    /** Todos los eventos `page_view` ("Páginas vistas", D33). */
    pageViews: count,
    uniqueVisitors: count,
    /** Leads creados en el rango (de cualquier origen, incluida la carga manual). */
    leads: count,
  }),
  series: z.array(MetricsSeriesPointSchema),
  contactIntent: ContactIntentSchema,
  blog: z.object({
    postViews: count,
    postShares: count,
    /**
     * Interacciones dentro de las notas (`post_interaction`, M7-01, expand): opcional para que una API que
     * todavía no la calcula siga siendo válida durante un canary. Ausente = sin dato (no es cero).
     */
    postInteractions: count.optional(),
  }),
  topListings: z.array(TopListingSchema).max(MAX_TOP_LISTINGS),
  /** D33 (expand): páginas vistas por tipo de página, de más a menos vistas. Ausente = sin dato. */
  pageViewsByPage: z.array(PageViewsByPageRowSchema).max(MAX_PAGE_VIEW_ROWS).optional(),
  /**
   * D39 (expand): visitas por origen para las barras apiladas, una barra por punto de `series` (mismo `period`).
   * SOLO con `access.segmented`: sin esa feature la API lo omite y el panel dibuja la barra simple. Ausente = sin
   * dato (no es cero). `count` = visitas (D33).
   */
  seriesBySource: MetricsSourceSeriesSchema.optional(),
  /** Qué secciones de plan puede ver el tenant (el panel dibuja los bloqueos de Base sin probar y fallar). */
  access: MetricsAccessSchema,
});
export type MetricsOverviewDto = z.infer<typeof MetricsOverviewDtoSchema>;

// ---------------------------------------------------------------------------------------------------------
// GET /metrics/traffic (metrics.segmented)
// ---------------------------------------------------------------------------------------------------------

export const MAX_TRAFFIC_GROUP_BY = 3;
export const MAX_TRAFFIC_ROWS = 200;
export const DEFAULT_TRAFFIC_ROWS = 50;

const groupByList = z.preprocess(
  (v) => (typeof v === "string" ? v.split(",").map((s) => s.trim()) : v),
  z
    .array(MetricDimensionSchema, "El agrupamiento no es válido")
    .min(1, "Elegí al menos una dimensión")
    .max(MAX_TRAFFIC_GROUP_BY, `Podés agrupar por hasta ${MAX_TRAFFIC_GROUP_BY} dimensiones`)
    .refine((list) => new Set(list).size === list.length, "Hay dimensiones repetidas"),
);

/**
 * `GET /metrics/traffic`: visitas agrupadas por 1 a 3 dimensiones del resumen (`groupBy=channel,platform`).
 * Si cruza geografía con otra dimensión rige RT-12 (`maskSmallCells`).
 */
export const MetricsTrafficQuerySchema = z
  .object({
    from: DayKeySchema,
    to: DayKeySchema,
    groupBy: groupByList,
    limit: z.coerce
      .number("El límite debe ser un número")
      .int("El límite debe ser un entero")
      .min(1, "El límite mínimo es 1")
      .max(MAX_TRAFFIC_ROWS, `El límite máximo es ${MAX_TRAFFIC_ROWS}`)
      .default(DEFAULT_TRAFFIC_ROWS),
  })
  .superRefine(checkMetricsRange);
export type MetricsTrafficQuery = z.infer<typeof MetricsTrafficQuerySchema>;

/**
 * Una fila de la tabla de origen del tráfico. `dimensions` trae el valor de cada dimensión pedida (`null` =
 * "sin dato"). `leads` y `won` salen de los leads, que solo conocen canal, plataforma, campaña, tipo de página
 * de entrada e idioma: para cualquier otra dimensión (geografía, dispositivo, sección) son `null`.
 */
export const MetricsTrafficRowSchema = z.object({
  dimensions: z.partialRecord(MetricDimensionSchema, z.string().nullable()),
  pageViews: count,
  uniqueVisitors: count,
  entries: count,
  leads: count.nullable(),
  won: count.nullable(),
});
export type MetricsTrafficRow = z.infer<typeof MetricsTrafficRowSchema>;

export const MetricsTrafficDtoSchema = z
  .object({
    range: MetricsRangeDtoSchema,
    groupBy: z.array(MetricDimensionSchema),
    rows: z.array(MetricsTrafficRowSchema),
    /**
     * RT-12: `true` si se quitaron celdas por tener menos de 3 visitantes únicos (solo ocurre si la consulta
     * cruza geografía). No se informa cuántas ni cuáles fueron: revelaría la combinación. Siempre presente en
     * la salida del parseo: si la API (versión anterior) solo manda `hiddenCells`, se deriva (`hiddenCells > 0`).
     */
    hasHiddenCells: z.boolean().optional(),
    /**
     * @deprecated Usar `hasHiddenCells`. Cantidad exacta de celdas quitadas; la API la sigue emitiendo durante
     * la transición (expand/contract, D4) y se retira (contract) cuando ningún cliente la lea. Mostrar el número
     * le da al lector una pista de cuántas combinaciones chicas existen.
     */
    hiddenCells: count.optional(),
  })
  .refine(
    (t) =>
      t.hasHiddenCells === undefined ||
      t.hiddenCells === undefined ||
      t.hasHiddenCells === t.hiddenCells > 0,
    {
      message: "hasHiddenCells no coincide con hiddenCells",
      path: ["hasHiddenCells"],
    },
  )
  .transform((t) => {
    const hasHiddenCells = t.hasHiddenCells ?? (t.hiddenCells ?? 0) > 0;
    // `hiddenCells` (deprecated) siempre presente en la salida; si la API solo manda el booleano vale 0 o 1.
    return { ...t, hasHiddenCells, hiddenCells: t.hiddenCells ?? (hasHiddenCells ? 1 : 0) };
  });

/**
 * Tipo del contrato en la transición (expand, D4), compatible con quien ya lo usa: `hiddenCells` (deprecated) sigue
 * siendo un número y `hasHiddenCells` es opcional al ARMAR la respuesta. La API debe mandar los dos.
 */
export type MetricsTrafficDto = Omit<
  z.output<typeof MetricsTrafficDtoSchema>,
  "hasHiddenCells" | "hiddenCells"
> & { hasHiddenCells?: boolean; hiddenCells: number };
/** Lo que entrega el parseo: `hasHiddenCells` siempre presente. Es el tipo al que migra el panel. */
export type MetricsTrafficView = z.output<typeof MetricsTrafficDtoSchema>;

// ---------------------------------------------------------------------------------------------------------
// GET /metrics/listings/:id/funnel (metrics.funnel)
// ---------------------------------------------------------------------------------------------------------

/** Tipos de evento que cuentan como "interacción" en el embudo de una propiedad (propuesta, ver el informe). */
export const FUNNEL_INTERACTION_EVENTS = [
  "whatsapp_click",
  "phone_click",
  "contact_click",
  "property_share",
] as const;

/**
 * Embudo de una publicación (P6): vistas → interacciones → leads → visitas → ganados, más los días
 * publicada (`daysOnMarket` de `ListingStatusHistory`, `null` si nunca se publicó). `visitsScheduled` cuenta
 * las visitas agendadas y `visitsCompleted` las realizadas.
 */
export const MetricsListingFunnelDtoSchema = z.object({
  range: MetricsRangeDtoSchema,
  listingId: z.uuid(),
  views: count,
  interactions: z.object({
    whatsappClicks: count,
    phoneClicks: count,
    contactClicks: count,
    shares: count,
    total: count,
  }),
  leads: count,
  visitsScheduled: count,
  visitsCompleted: count,
  won: count,
  daysOnMarket: count.nullable(),
});
export type MetricsListingFunnelDto = z.infer<typeof MetricsListingFunnelDtoSchema>;

// ---------------------------------------------------------------------------------------------------------
// GET /metrics/listings/:id (D34, ficha de la propiedad en el panel; el embudo sigue en .../funnel)
// ---------------------------------------------------------------------------------------------------------

/**
 * `GET /metrics/listings/:id?from&to&granularity`: rango de días (los mismos topes que el resto de las métricas).
 * D39 (expand): `granularity` es opcional (`day` por defecto) y fija las barras de `detailViewsSeriesBySource`.
 */
export const MetricsListingQuerySchema = MetricsRangeQuerySchema;
export type MetricsListingQuery = z.infer<typeof MetricsListingQuerySchema>;

/** Tope de campañas del desglose (las de más vistas; el resto no se informa). */
export const MAX_LISTING_CAMPAIGN_ROWS = 20;

/** Fila de desglose por canal. `channel: null` = sin atribución (leads cargados a mano). */
export const ListingChannelBreakdownRowSchema = z.object({
  channel: TrafficChannelSchema.nullable(),
  detailViews: count,
  leads: count,
});
export type ListingChannelBreakdownRow = z.infer<typeof ListingChannelBreakdownRowSchema>;

/** Fila de desglose por campaña (`utm_campaign`). `campaign: null` = sin campaña. */
export const ListingCampaignBreakdownRowSchema = z.object({
  campaign: z.string().max(100).nullable(),
  detailViews: count,
  leads: count,
});
export type ListingCampaignBreakdownRow = z.infer<typeof ListingCampaignBreakdownRowSchema>;

/**
 * Métricas de UNA publicación (D34), en tiempo real como el resto (D3 ampliada). `searchImpressions`: apariciones
 * en resultados de búsqueda; `detailViews`: `property_view`; `uniqueVisitors`: visitantes únicos del detalle
 * (suma de únicos diarios); `leads`: consultas de la publicación. RT-12 NO aplica: el desglose no cruza geografía,
 * así que no se ocultan celdas. `range.hasPendingDays` avisa si hay días sin resumir más viejos que el tope en vivo.
 */
export const MetricsListingDtoSchema = z.object({
  range: MetricsRangeDtoSchema,
  listingId: z.uuid(),
  searchImpressions: count,
  detailViews: count,
  uniqueVisitors: count,
  leads: count,
  byChannel: z.array(ListingChannelBreakdownRowSchema).max(TrafficChannelSchema.options.length + 1),
  byCampaign: z.array(ListingCampaignBreakdownRowSchema).max(MAX_LISTING_CAMPAIGN_ROWS),
  /**
   * D39 (expand): vistas del detalle por origen para las barras apiladas (`count` = `property_view`), con la
   * granularidad de `range.granularity`. SOLO con `metrics.segmented` (la API lo omite si no); ausente = sin dato.
   */
  detailViewsSeriesBySource: MetricsSourceSeriesSchema.optional(),
});
export type MetricsListingDto = z.infer<typeof MetricsListingDtoSchema>;

// ---------------------------------------------------------------------------------------------------------
// GET /metrics/leads
// ---------------------------------------------------------------------------------------------------------

/**
 * Rendimiento de los leads en el rango. `firstResponse` y `lostReasons` son de `metrics.funnel`: sin la
 * feature llegan en `null`. `firstResponse` es `lead.createdAt → Lead.firstResponseAt` en segundos; los leads
 * sin primera respuesta no entran en la muestra.
 */
export const MetricsLeadsDtoSchema = z.object({
  range: MetricsRangeDtoSchema,
  totals: z.object({ received: count, open: count, won: count, lost: count }),
  bySource: z.array(z.object({ source: LeadSourceSchema, count })),
  firstResponse: z
    .object({
      sampleSize: count,
      averageSeconds: count.nullable(),
      medianSeconds: count.nullable(),
    })
    .nullable(),
  lostReasons: z.array(z.object({ reason: LeadLostReasonSchema, count })).nullable(),
  access: MetricsAccessSchema,
});
export type MetricsLeadsDto = z.infer<typeof MetricsLeadsDtoSchema>;

// ---------------------------------------------------------------------------------------------------------
// GET /metrics/searches/unmet (todos los planes; el detalle completo es search.unmet.full)
// ---------------------------------------------------------------------------------------------------------

/**
 * D40: columnas de la tabla "lo que buscan y no tenés" que se pueden ordenar y filtrar en la API. LISTA BLANCA;
 * por defecto va por `zeroResults` descendente (el orden anterior).
 */
export const UNMET_DEMAND_TABLE_COLUMNS = {
  operation: { type: "enum", values: LISTING_OPERATIONS },
  searches: { type: "number", min: 0, max: 1_000_000_000 },
  zeroResults: { type: "number", min: 0, max: 1_000_000_000 },
} as const;
export const unmetDemandTable = defineTableQuery(UNMET_DEMAND_TABLE_COLUMNS, {
  defaultSort: { field: "zeroResults", dir: "desc" },
});

/**
 * `GET /metrics/searches/unmet`: "lo que buscan y no tenés". Sin `search.unmet.full` solo se devuelve el top
 * (y el orden por columna no aplica). D40: suma `sort` y `f.<columna>` de `UNMET_DEMAND_TABLE_COLUMNS`.
 */
export const UnmetDemandQuerySchema = unmetDemandTable
  .extend(
    z.object({
      from: DayKeySchema,
      to: DayKeySchema,
      page: paginationShape.page,
      pageSize: paginationShape.pageSize,
    }),
  )
  .superRefine(checkMetricsRange);
export type UnmetDemandQuery = z.infer<typeof UnmetDemandQuerySchema>;

const namedRef = z.object({ id: z.uuid(), name: z.string() });

/** Una combinación buscada con 0 resultados (P1 top 5, P6 detalle). Ordenadas por `zeroResults` descendente. */
export const UnmetDemandItemSchema = z.object({
  operation: ListingOperationSchema.nullable(),
  propertyType: namedRef.nullable(),
  /** Localidad o, si la búsqueda la fijó, el barrio. */
  location: namedRef.extend({ kind: z.enum(["locality", "neighborhood"]) }).nullable(),
  bedrooms: SearchBedroomsBucketSchema,
  price: SearchPriceBucketSchema.nullable(),
  searches: count,
  zeroResults: count,
});
export type UnmetDemandItem = z.infer<typeof UnmetDemandItemSchema>;

export const UnmetDemandDtoSchema = z.object({
  range: MetricsRangeDtoSchema,
  items: z.array(UnmetDemandItemSchema),
  /** Total de combinaciones con búsquedas sin resultados en el rango. */
  total: count,
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1),
  /** `true` si el plan solo ve el top (`limit` combinaciones, sin páginas): el panel ofrece el detalle de Premium. */
  isLimited: z.boolean(),
  limit: z.number().int().min(1).nullable(),
});
export type UnmetDemandDto = z.infer<typeof UnmetDemandDtoSchema>;

/**
 * Eventos descartados por motivo y por día (`MetricRejection`), para calibrar los filtros anti-bots (D3).
 * Datos técnicos, sin nada del visitante.
 */
export const MetricRejectionsDtoSchema = z.object({
  from: DayKeySchema,
  to: DayKeySchema,
  rows: z.array(MetricRejectionRowSchema),
});
export type MetricRejectionsDto = z.infer<typeof MetricRejectionsDtoSchema>;
