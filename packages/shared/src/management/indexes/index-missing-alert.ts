import { z } from "zod";
import { IndexSeriesSchema, type IndexSeries } from "../../enums/management/index-value.enums.js";

/**
 * Aviso al superadmin de un valor de índice esperado que no llegó (D48 O-35, O-38). Viaja como `admin_alert` GLOBAL (`tenantId`
 * nulo: el índice es un dato público y el aviso no lleva nada de ningún tenant). Lista blanca del outbox: solo etiquetas técnicas
 * (`template` y `kind` = la serie); la cantidad de valores no cabe en la lista blanca del outbox (solo ids y etiquetas), así que el aviso dice la serie.
 */
export const INDEX_VALUE_MISSING_ALERT_TEMPLATE = "index_value_missing" as const;

export const IndexValueMissingAlertPayloadSchema = z.strictObject({
  template: z.literal(INDEX_VALUE_MISSING_ALERT_TEMPLATE),
  kind: IndexSeriesSchema,
});
export type IndexValueMissingAlertPayload = z.infer<typeof IndexValueMissingAlertPayloadSchema>;

/**
 * Clave de idempotencia (O-38): como máximo un aviso por serie y por día (el día de Buenos Aires en que corre `index-sync`),
 * aunque falten muchos valores y el job corra muchas veces. Ej.: `index-missing:icl:2026-11-27:notify-admin`.
 */
export function indexValueMissingAlertIdempotencyKey(input: {
  series: IndexSeries;
  day: string;
}): string {
  return `index-missing:${input.series}:${input.day}:notify-admin`;
}
