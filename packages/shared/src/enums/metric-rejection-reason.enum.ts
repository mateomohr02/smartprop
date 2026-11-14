import { z } from "zod";

/**
 * Motivo por el que la API descarta un evento (`MetricRejection`, D3 "Filtrado de bots", L05). Cada motivo es
 * una capa del filtro que corre en la API; las capas 1 y 2 (ejecución de JS y visibilidad) y la 5 (preview,
 * draft mode, entornos no productivos) ocurren antes de llegar a la API y no se cuentan.
 *
 *  - `invalid_payload`: no pasa el schema Zod (ingesta).
 *  - `bot_user_agent`: capa 3, `isbot(user-agent)`.
 *  - `visitor_rate_exceeded`: capa 4, más de N eventos por minuto del mismo visitante.
 *  - `spam_referrer`: capa 6, dominio de la lista de bloqueo.
 *  - `duplicate`: ingesta, mismo visitante + tipo + entidad dentro de la ventana corta (≈10 s).
 */
export const METRIC_REJECTION_REASONS = [
  "invalid_payload",
  "bot_user_agent",
  "visitor_rate_exceeded",
  "spam_referrer",
  "duplicate",
] as const;
export const MetricRejectionReasonSchema = z.enum(
  METRIC_REJECTION_REASONS,
  "El motivo de rechazo no es válido",
);
export type MetricRejectionReason = z.infer<typeof MetricRejectionReasonSchema>;

/** Capa de D3 que corresponde a cada motivo (`null` = control de la ingesta, sin número de capa). */
export const METRIC_REJECTION_LAYER: Readonly<Record<MetricRejectionReason, number | null>> = {
  invalid_payload: null,
  bot_user_agent: 3,
  visitor_rate_exceeded: 4,
  spam_referrer: 6,
  duplicate: null,
};
