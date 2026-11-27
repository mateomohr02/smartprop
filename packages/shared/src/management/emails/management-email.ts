import { z } from "zod";
import { ManagementCurrencySchema } from "../../enums/management/ledger-currency.enum.js";
import type { LocalDay } from "../common/local-day.js";
import { LocalDaySchema } from "../common/local-day.js";
import { PeriodMonthSchema } from "../common/calendar.js";
import { AmountSchema } from "../money/amount.js";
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
 * `settlement_issued` (GM5) agrega su payload por *expand*.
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

/** Payload de un job `email` de gestión de GM3 (estricto: una clave de más, como un email, se rechaza). */
export const ManagementEmailPayloadSchema = z.discriminatedUnion("template", [
  RentAdjustmentNoticeEmailPayloadSchema,
  AlertsDigestEmailPayloadSchema,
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
