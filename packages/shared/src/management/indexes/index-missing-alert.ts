import { z } from "zod";
import { IndexSeriesSchema, type IndexSeries } from "../../enums/management/index-value.enums.js";

/**
 * Aviso al superadmin de un valor de índice esperado que no llegó (D48 O-35, O-38). Viaja como `admin_alert` GLOBAL (`tenantId`
 * nulo: el índice es un dato público y el aviso no lleva nada de ningún tenant). Lista blanca del outbox: solo etiquetas técnicas
 * (`template` y `kind` = la serie); la fecha esperada va en la clave de idempotencia, no en el payload.
 */
export const INDEX_VALUE_MISSING_ALERT_TEMPLATE = "index_value_missing" as const;

export const IndexValueMissingAlertPayloadSchema = z.strictObject({
  template: z.literal(INDEX_VALUE_MISSING_ALERT_TEMPLATE),
  kind: IndexSeriesSchema,
});
export type IndexValueMissingAlertPayload = z.infer<typeof IndexValueMissingAlertPayloadSchema>;

/**
 * Clave de idempotencia (O-38): un solo aviso por serie y fecha esperada, aunque `index-sync` corra muchas veces con el valor
 * todavía faltando. Ej.: `index-missing:icl:2026-11-20:notify-admin`.
 */
export function indexValueMissingAlertIdempotencyKey(input: {
  series: IndexSeries;
  valueDate: string;
}): string {
  return `index-missing:${input.series}:${input.valueDate}:notify-admin`;
}
