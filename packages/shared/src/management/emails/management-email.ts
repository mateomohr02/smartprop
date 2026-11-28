import { z } from "zod";
import { ManagementCurrencySchema } from "../../enums/management/ledger-currency.enum.js";
import type { LocalDay } from "../common/local-day.js";
import { LocalDaySchema } from "../common/local-day.js";
import { PeriodMonthSchema } from "../common/calendar.js";
import { AmountSchema, SignedAmountSchema } from "../money/amount.js";
import { AlertSummaryDtoSchema } from "../alerts/alert.dto.js";

/**
 * Emails de gestión que salen por el outbox (`OutboxJob.type = 'email'`, D15; arquitectura «Gestión»). Dos capas:
 *
 * 1. **Payload del outbox** (`ManagementEmailPayloadSchema`): lista blanca estricta, solo IDs y la etiqueta de la
 *    plantilla (SEC-30). Nada de email, nombre, monto ni texto: el worker lee el dato al ejecutar el job. Tampoco
 *    `tenantId`: sale del contexto del job (RLS).
 * 2. **Contenido** (`*ContentSchema`): los datos que el worker arma **al enviar** y entrega a la plantilla. Solo
 *    lo que el diseño permite en el cuerpo: el aviso de ajuste lleva el alquiler anterior, el nuevo y desde
 *    cuándo; el resumen de alertas lleva **conteos y un enlace, sin nombres**. El contenido nunca se guarda en el
 *    outbox.
 *
 * `settlement_issued` (GM5-01, expand): el email al propietario con la liquidación emitida; el PDF va adjunto y lo
 * adjunta el worker al enviar.
 */

// ---------------------------------------------------------------------------------------------------------------
// Payloads del outbox
// ---------------------------------------------------------------------------------------------------------------

/** `rent_adjustment_notice`: email al inquilino al aplicar un ajuste (L16-18). Solo el id del ajuste. */
export const RentAdjustmentNoticeEmailPayloadSchema = z.strictObject({
  template: z.literal("rent_adjustment_notice"),
  adjustmentId: z.uuid("El ajuste no es válido"),
});
export type RentAdjustmentNoticeEmailPayload = z.infer<
  typeof RentAdjustmentNoticeEmailPayloadSchema
>;

/**
 * `alerts_digest`: resumen diario a los `owner` y `admin` activos (L21-12). El payload es solo la etiqueta: el
 * tenant sale del contexto del job y el worker arma los conteos al enviar.
 */
export const AlertsDigestEmailPayloadSchema = z.strictObject({
  template: z.literal("alerts_digest"),
});
export type AlertsDigestEmailPayload = z.infer<typeof AlertsDigestEmailPayloadSchema>;

/**
 * `settlement_issued`: email al propietario con la liquidación emitida (L18-10). Solo el id de la liquidación: el
 * worker lee el email del propietario y el PDF (desde `DocumentStorage`) al ejecutar el job y **verifica que el
 * contenido empiece con `%PDF-`** antes de adjuntarlo. Tampoco lleva el `tenantId` (sale del contexto del job).
 */
export const SettlementIssuedEmailPayloadSchema = z.strictObject({
  template: z.literal("settlement_issued"),
  settlementId: z.uuid("La liquidación no es válida"),
});
export type SettlementIssuedEmailPayload = z.infer<typeof SettlementIssuedEmailPayloadSchema>;

/** Payload de un job `email` de gestión (estricto: una clave de más, como un email, se rechaza). */
export const ManagementEmailPayloadSchema = z.discriminatedUnion("template", [
  RentAdjustmentNoticeEmailPayloadSchema,
  AlertsDigestEmailPayloadSchema,
  SettlementIssuedEmailPayloadSchema,
]);
export type ManagementEmailPayload = z.infer<typeof ManagementEmailPayloadSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Claves de idempotencia del `OutboxJob`
// ---------------------------------------------------------------------------------------------------------------

/** Clave del aviso de un ajuste: uno por ajuste (`adjustment:<id>:notice`), aunque el job se reintente. */
export function rentAdjustmentNoticeIdempotencyKey(adjustmentId: string): string {
  return `adjustment:${z.uuid().parse(adjustmentId)}:notice`;
}

/** Clave del resumen diario: uno por tenant y **día local** (`alerts-digest:<tenantId>:<día>`; L21-12). */
export function alertsDigestIdempotencyKey(tenantId: string, localDay: LocalDay): string {
  return `alerts-digest:${z.uuid().parse(tenantId)}:${LocalDaySchema.parse(localDay)}`;
}

/**
 * Clave del email de una liquidación al emitirla: uno por liquidación (`settlement:<id>:email`), aunque el job se
 * reintente (L18-10, FUN-23). El panel «Reenviar» crea otro job con `settlementResendEmailIdempotencyKey`.
 */
export function settlementIssuedEmailIdempotencyKey(settlementId: string): string {
  return `settlement:${z.uuid().parse(settlementId)}:email`;
}

/**
 * Clave de un **reenvío** (L18-13): distinta de la original y de cualquier otro reenvío. `nonce` es un UUID que
 * genera la API en cada pedido; reintentar el mismo pedido de red con el mismo `nonce` no duplica el job.
 */
export function settlementResendEmailIdempotencyKey(settlementId: string, nonce: string): string {
  return `settlement:${z.uuid().parse(settlementId)}:email:resend:${z.uuid().parse(nonce)}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Contenido que arma el worker al enviar
// ---------------------------------------------------------------------------------------------------------------

/**
 * Datos del aviso de ajuste al inquilino: el alquiler anterior, el nuevo y desde cuándo. Sin nombres ni
 * direcciones: el saludo y el remitente salen del tenant y del destinatario al enviar.
 */
export const RentAdjustmentNoticeContentSchema = z.strictObject({
  currency: ManagementCurrencySchema,
  previousAmount: AmountSchema,
  newAmount: AmountSchema,
  /** Día 1 del mes desde el que rige el alquiler nuevo. */
  effectivePeriod: PeriodMonthSchema,
});
export type RentAdjustmentNoticeContent = z.infer<typeof RentAdjustmentNoticeContentSchema>;

/**
 * Ruta del panel a la que enlaza el resumen de alertas (relativa al origen del panel; el worker le antepone el
 * origen configurado).
 */
export const ALERTS_DIGEST_PANEL_PATH = "/panel/gestion/alertas";

/** Datos del resumen diario: **solo conteos** por tipo y severidad (sin nombres) y el enlace al panel. */
export const AlertsDigestContentSchema = z.strictObject({
  localDay: LocalDaySchema,
  /** Alertas que aparecieron en la corrida de hoy. */
  newAlertsCount: z.number().int().min(0),
  /** Conteos de todas las alertas abiertas. */
  summary: AlertSummaryDtoSchema,
  panelPath: z.literal(ALERTS_DIGEST_PANEL_PATH),
});
export type AlertsDigestContent = z.infer<typeof AlertsDigestContentSchema>;

/**
 * Datos del email de la liquidación al propietario: número, fecha de corte y neto. Sin nombres ni direcciones: el
 * saludo y el remitente salen del tenant y del destinatario al enviar. `pdfFileName` es el nombre del adjunto
 * (`liquidacion-17.pdf`); el contenido del PDF no pasa por acá.
 */
export const SettlementIssuedContentSchema = z.strictObject({
  number: z.number().int().min(1),
  currency: ManagementCurrencySchema,
  cutoffDate: LocalDaySchema,
  /** Con signo: una liquidación con neto ≤ 0 se cierra sin transferencia. */
  netAmount: SignedAmountSchema,
  pdfFileName: z.string().regex(/^liquidacion-\d+\.pdf$/, "El nombre del adjunto no es válido"),
});
export type SettlementIssuedContent = z.infer<typeof SettlementIssuedContentSchema>;
