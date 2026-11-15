import { z } from "zod";

/**
 * Payload del job de outbox que avisa a `ADMIN_ALERT_EMAIL` de una consulta comercial nueva. Lista blanca del
 * outbox: SOLO el id (nada de nombre, email, teléfono ni mensaje; el worker lee la consulta al ejecutar). Sin
 * `tenantId`: la tabla es global. Se encola en la MISMA transacción que el `CommercialInquiry`.
 */
export const COMMERCIAL_INQUIRY_OUTBOX_JOB_TYPE = "admin_alert" as const;
export const COMMERCIAL_INQUIRY_ALERT_TEMPLATE = "commercial_inquiry_new" as const;

export const CommercialInquiryAlertPayloadSchema = z.strictObject({
  template: z.literal(COMMERCIAL_INQUIRY_ALERT_TEMPLATE),
  inquiryId: z.uuid(),
});
export type CommercialInquiryAlertPayload = z.infer<typeof CommercialInquiryAlertPayloadSchema>;

/**
 * Clave de idempotencia (`OutboxJob.idempotencyKey`, única): un solo aviso por consulta aunque el job o la
 * transacción se repitan. Ej.: `commercial-inquiry:<inquiryId>:notify-admin` (≤ 160 caracteres).
 */
export function commercialInquiryAlertIdempotencyKey(
  payload: Pick<CommercialInquiryAlertPayload, "inquiryId">,
): string {
  return `commercial-inquiry:${payload.inquiryId}:notify-admin`;
}
