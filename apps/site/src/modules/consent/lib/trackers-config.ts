import "server-only";
import { SiteTrackingSchema, type SiteTracking } from "@smartprop/shared/site";
import type { Tracker } from "./consent";

/**
 * Los scripts de terceros que el tenant configuro, con sus ids validados con el schema de `shared` (van a una
 * URL: un id invalido anula la carga de todos). Se calcula en el servidor y llega al banner como datos: asi el
 * JavaScript del navegador no necesita Zod. No carga nada: eso lo decide el visitante al aceptar.
 */
export function validatedTrackers(tracking: SiteTracking | undefined): Tracker[] {
  const parsed = SiteTrackingSchema.safeParse(tracking ?? {});
  if (!parsed.success) return [];
  const trackers: Tracker[] = [];
  if (parsed.data.gtmContainerId) trackers.push({ kind: "gtm", id: parsed.data.gtmContainerId });
  if (parsed.data.ga4MeasurementId)
    trackers.push({ kind: "ga4", id: parsed.data.ga4MeasurementId });
  if (parsed.data.metaPixelId) trackers.push({ kind: "meta_pixel", id: parsed.data.metaPixelId });
  return trackers;
}
