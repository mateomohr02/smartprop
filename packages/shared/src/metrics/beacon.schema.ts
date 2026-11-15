import { z } from "zod";
import { CatalogSlugSchema } from "../catalog/catalog-name.schema.js";
import { TrafficSignalsSchema } from "../common/traffic-signals.schema.js";
import { BeaconEventTypeSchema, type BeaconEventType } from "../enums/metric-event-type.enum.js";
import { ListingOperationSchema } from "../enums/listing-operation.enum.js";
import { MetricPageTypeSchema } from "../enums/metric-page-type.enum.js";
import { PriceCurrencySchema } from "../enums/price-currency.enum.js";
import { MAX_AMOUNT } from "../inventory/limits.js";
import { MAX_FILTER_COUNT } from "../site/listing-filters.js";
import { LocaleSchema } from "../site/locale.js";
import { SectionTypeSchema } from "../site/sections.schema.js";

/**
 * Beacon de métricas (D3, L05). Privacidad por diseño: ningún schema de este archivo declara IP, cookies,
 * identificadores de visitante, email, teléfono ni texto libre, y todos son ESTRICTOS (`strictObject`): una
 * clave que no está declarada hace inválido el evento (el navegador nunca puede colar un dato extra).
 * `tenantId` tampoco existe acá: lo agrega el servidor del sitio (`TENANT_ID`) y la API lo toma de la firma.
 *
 * Qué hace cada lado:
 *  - el navegador manda `BeaconBatch` con `navigator.sendBeacon` a `/api/e` del mismo sitio (sin cookies ni
 *    storage);
 *  - el servidor del sitio agrega `context` (user-agent, país y región de los encabezados de Vercel) y reenvía
 *    `IngestRequest` firmado a `POST /public/events`;
 *  - la API calcula el hash diario del visitante, clasifica canal/plataforma/campaña, el dispositivo y
 *    `occurredAt`. La IP y su transporte hasta la API no son parte de estos schemas.
 */

/** Eventos por lote (propuesta; la arquitectura habla de "lote" sin fijar el tamaño). */
export const MAX_EVENTS_PER_BATCH = 20;

/** Tipos que cuentan una publicación: exigen `listingId`. */
export const LISTING_EVENT_TYPES = ["property_view", "property_share"] as const;
/** Tipos que cuentan una nota del blog: exigen `postId`. */
export const POST_EVENT_TYPES = ["post_view", "post_share", "post_interaction"] as const;

const isListingEvent = (t: BeaconEventType): boolean =>
  (LISTING_EVENT_TYPES as readonly string[]).includes(t);
const isPostEvent = (t: BeaconEventType): boolean =>
  (POST_EVENT_TYPES as readonly string[]).includes(t);

/**
 * Un evento del navegador. Reglas entre campos:
 *  - `section_view` exige `section` (el bloque de D1.1 que entró en pantalla); los demás tipos no la llevan.
 *  - `property_view` y `property_share` exigen `listingId`; el resto de los tipos puede llevarlo (por ejemplo
 *    un click en WhatsApp desde el detalle, que alimenta el embudo por propiedad).
 *  - `post_view`, `post_share` y `post_interaction` (clicks en tarjetas de propiedad y CTAs de la nota, D5/S5)
 *    exigen `postId`; ningún otro tipo lo lleva y no combinan con `listingId`.
 * `signals` (UTM, tipo de click id, host del referrer) solo hace falta en la página de entrada.
 */
export const BeaconEventSchema = z
  .strictObject({
    type: BeaconEventTypeSchema,
    pageType: MetricPageTypeSchema,
    listingId: z.uuid("La publicación no es válida").optional(),
    postId: z.uuid("La nota no es válida").optional(),
    section: SectionTypeSchema.optional(),
    locale: LocaleSchema,
    signals: TrafficSignalsSchema.optional(),
  })
  .superRefine((e, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message });
    if (e.type === "section_view" && e.section === undefined) {
      issue("section", "El evento de sección necesita indicar el bloque");
    }
    if (e.type !== "section_view" && e.section !== undefined) {
      issue("section", "La sección solo corresponde al evento de sección");
    }
    if (isListingEvent(e.type) && e.listingId === undefined) {
      issue("listingId", "El evento de propiedad necesita la publicación");
    }
    if (isPostEvent(e.type) && e.postId === undefined) {
      issue("postId", "El evento de nota necesita la nota");
    }
    if (!isPostEvent(e.type) && e.postId !== undefined) {
      issue("postId", "La nota solo corresponde a los eventos de nota");
    }
    if (isPostEvent(e.type) && e.listingId !== undefined) {
      issue("listingId", "Un evento de nota no lleva publicación");
    }
  });
export type BeaconEvent = z.infer<typeof BeaconEventSchema>;

/** Cuerpo que el navegador manda a `/api/e`. */
export const BeaconBatchSchema = z.strictObject({
  events: z
    .array(BeaconEventSchema)
    .min(1, "Enviá al menos un evento")
    .max(MAX_EVENTS_PER_BATCH, `Un lote admite hasta ${MAX_EVENTS_PER_BATCH} eventos`),
});
export type BeaconBatch = z.infer<typeof BeaconBatchSchema>;

/** Largo máximo del user-agent que se acepta (solo sirve para `isbot` y el dispositivo; no se guarda). */
export const USER_AGENT_MAX = 512;

/**
 * Contexto que agrega el servidor del sitio: user-agent y, de los encabezados de geolocalización de Vercel,
 * país (ISO 3166-1 alfa-2) y región (código de la subdivisión). Nunca la IP.
 */
export const IngestContextSchema = z.strictObject({
  userAgent: z
    .string("El user-agent es obligatorio")
    .min(1, "El user-agent es obligatorio")
    .max(USER_AGENT_MAX, "El user-agent es demasiado largo"),
  country: z
    .string()
    .regex(/^[A-Z]{2}$/, "El país debe ser un código de dos letras")
    .optional(),
  region: z
    .string()
    .regex(/^[A-Z0-9]{1,3}$/, "La región debe ser un código de hasta tres caracteres")
    .optional(),
});
export type IngestContext = z.infer<typeof IngestContextSchema>;

/** `POST /public/events` (sitio → API, firmado con `SITE_API_KEY`). Responde 204 sin cuerpo. */
export const IngestRequestSchema = z.strictObject({
  events: BeaconBatchSchema.shape.events,
  context: IngestContextSchema,
});
export type IngestRequest = z.infer<typeof IngestRequestSchema>;

/** Tope de resultados que se registra en una búsqueda (acota el contador; más es "muchos"). */
export const MAX_SEARCH_RESULT_COUNT = 100_000;

const searchCount = z.number().int("Debe ser un entero").min(1).max(MAX_FILTER_COUNT);

/**
 * `POST /public/searches` (D3: el evento `search` con los filtros aplicados y la cantidad de resultados).
 * Los filtros son los del listado público, ya normalizados por el sitio: slugs del catálogo y precios en la
 * unidad mínima de la moneda. Sin texto libre: una búsqueda no puede transportar datos personales. La API
 * resuelve los slugs a ids y arma la combinación en rangos del resumen (`SearchSummary`).
 */
export const PublicSearchEventSchema = z
  .strictObject({
    locale: LocaleSchema,
    operation: ListingOperationSchema.optional(),
    propertyType: CatalogSlugSchema.optional(),
    locality: CatalogSlugSchema.optional(),
    neighborhood: CatalogSlugSchema.optional(),
    currency: PriceCurrencySchema.optional(),
    priceMin: z.number().int().min(0).max(MAX_AMOUNT).optional(),
    priceMax: z.number().int().min(0).max(MAX_AMOUNT).optional(),
    rooms: searchCount.optional(),
    bedrooms: searchCount.optional(),
    resultCount: z
      .number("La cantidad de resultados es obligatoria")
      .int("La cantidad de resultados debe ser un entero")
      .min(0, "La cantidad de resultados no puede ser negativa")
      .max(MAX_SEARCH_RESULT_COUNT, "La cantidad de resultados es demasiado alta"),
  })
  .superRefine((s, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message });
    if (s.neighborhood !== undefined && s.locality === undefined) {
      issue("neighborhood", "El barrio necesita la localidad");
    }
    if ((s.priceMin !== undefined || s.priceMax !== undefined) && s.currency === undefined) {
      issue("currency", "El rango de precio necesita la moneda");
    }
    if (s.priceMin !== undefined && s.priceMax !== undefined && s.priceMin > s.priceMax) {
      issue("priceMin", "El precio mínimo no puede superar al máximo");
    }
  });
export type PublicSearchEvent = z.infer<typeof PublicSearchEventSchema>;
