import { z } from "zod";

/**
 * Tipos de evento de métricas (D3). Se guardan como texto + `CHECK` (D16 punto 4).
 * `post_interaction` (M7-01, expand): interacción dentro de una nota del blog (click en una tarjeta de
 * propiedad o en un CTA, D5 y S5). El `CHECK` de la base debe ampliarse antes de que el sitio la envíe.
 * `search_impression` (D34, expand): una página de resultados mostró estas publicaciones. Viaja por el beacon con
 * `listingIds` y la API NO la guarda como evento: la suma a un contador diario por publicación. Igual que
 * `post_interaction`, la API debe estar desplegada antes de que el sitio la envíe.
 */
export const METRIC_EVENT_TYPES = [
  "page_view",
  "section_view",
  "property_view",
  "post_view",
  "whatsapp_click",
  "instagram_click",
  "phone_click",
  "contact_click",
  "property_share",
  "post_share",
  "post_interaction",
  "lead_submit",
  "search",
  "search_impression",
] as const;
export const MetricEventTypeSchema = z.enum(METRIC_EVENT_TYPES, "El tipo de evento no es válido");
export type MetricEventType = z.infer<typeof MetricEventTypeSchema>;

/**
 * Tipos que el navegador manda por el beacon (`POST /public/events`). `search` viaja aparte
 * (`POST /public/searches`) porque lleva los filtros y la cantidad de resultados (D3, arquitectura).
 */
export const BEACON_EVENT_TYPES = [
  "page_view",
  "section_view",
  "property_view",
  "post_view",
  "whatsapp_click",
  "instagram_click",
  "phone_click",
  "contact_click",
  "property_share",
  "post_share",
  "post_interaction",
  "lead_submit",
  "search_impression",
] as const satisfies readonly MetricEventType[];
export const BeaconEventTypeSchema = z.enum(BEACON_EVENT_TYPES, "El tipo de evento no es válido");
export type BeaconEventType = z.infer<typeof BeaconEventTypeSchema>;
