import { z } from "zod";

/** Tipos de evento de métricas (D3). Se guardan como texto + `CHECK` (D16 punto 4). */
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
  "lead_submit",
  "search",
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
  "lead_submit",
] as const satisfies readonly MetricEventType[];
export const BeaconEventTypeSchema = z.enum(BEACON_EVENT_TYPES, "El tipo de evento no es válido");
export type BeaconEventType = z.infer<typeof BeaconEventTypeSchema>;
