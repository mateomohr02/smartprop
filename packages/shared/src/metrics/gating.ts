import { z } from "zod";
import type { FeatureKey } from "../enums/feature-key.enum.js";
import { hasFeature, type FeatureSet } from "../site/features.js";

/**
 * Gating por plan de las métricas (D5, P6, UC-09). Cada sección del panel que un plan habilita está atada a
 * una clave de feature; la API la exige con `requireFeature(clave)` (403 `FEATURE_NOT_AVAILABLE` si falta) y
 * el panel muestra la sección bloqueada (plan Base) en lugar de un error.
 *
 *  - `metrics.segmented`: `GET /metrics/traffic` (canal, plataforma, campaña, geografía, dispositivo, idioma,
 *    secciones y página de entrada).
 *  - `metrics.funnel`: `GET /metrics/listings/:id/funnel` y, dentro de `GET /metrics/leads`, el tiempo de
 *    primera respuesta y los motivos de pérdida.
 *  - `search.unmet.full`: el detalle completo de `GET /metrics/searches/unmet`; sin la feature, el top 5.
 * El resto (visitas, más vistas, leads, intención de contacto, blog) está en todos los planes.
 */
export const METRICS_FEATURES = {
  traffic: "metrics.segmented",
  funnel: "metrics.funnel",
  unmetFull: "search.unmet.full",
} as const satisfies Record<string, FeatureKey>;

/** Cuántas combinaciones ve un tenant sin `search.unmet.full` (D5: "top 5"). */
export const UNMET_DEMAND_BASE_LIMIT = 5;

/** Qué secciones de métricas puede ver el tenant. La API lo calcula con sus features; el panel dibuja los bloqueos. */
export const MetricsAccessSchema = z.object({
  segmented: z.boolean(),
  funnel: z.boolean(),
  unmetFull: z.boolean(),
});
export type MetricsAccess = z.infer<typeof MetricsAccessSchema>;

export function metricsAccess(features: FeatureSet): MetricsAccess {
  return {
    segmented: hasFeature(features, METRICS_FEATURES.traffic),
    funnel: hasFeature(features, METRICS_FEATURES.funnel),
    unmetFull: hasFeature(features, METRICS_FEATURES.unmetFull),
  };
}
