import { z } from "zod";
import type { AlertType } from "../../enums/management/alert.enums.js";
import { InstallmentReviewReasonSchema } from "../../enums/management/installment.enums.js";
import { ManagementCurrencySchema } from "../../enums/management/ledger-currency.enum.js";
import { PeriodMonthSchema } from "../common/calendar.js";
import { LocalDaySchema } from "../common/local-day.js";
import { AmountSchema, NonNegativeAmountSchema } from "../money/amount.js";

/**
 * `Alert.data` (jsonb): **solo números, fechas y códigos de un conjunto cerrado** (un `currency` o un
 * `reviewReason`), nunca un nombre ni un texto libre (SEC-30, INV-14, L21-15). Cada tipo tiene su schema
 * **estricto**: una clave de más —un nombre, un email, un documento— se rechaza. Los textos que ve la persona se
 * arman al leer, uniendo `Person` y `LeaseContract` bajo RLS.
 */

const daysCount = z.number().int().min(0);

/** Cuota vencida: días de atraso (≥ 1) y saldo de capital vencido. */
export const OverdueAlertDataSchema = z.strictObject({
  daysOverdue: z.number().int().min(1),
  amount: NonNegativeAmountSchema,
  currency: ManagementCurrencySchema,
});

/** Ajuste a la espera de un índice. `daysToPeriod` es negativo si el período ya empezó. */
export const AdjustmentPendingIndexAlertDataSchema = z.strictObject({
  effectivePeriod: PeriodMonthSchema,
  daysToPeriod: z.number().int(),
});

/** Ajuste propuesto sin confirmar. `daysProposed`: días desde que se propuso. */
export const AdjustmentProposedAlertDataSchema = z.strictObject({
  effectivePeriod: PeriodMonthSchema,
  daysToPeriod: z.number().int(),
  daysProposed: daysCount,
});

/** Contrato que termina dentro de `contractEndAlertDays`. */
export const ContractEndingAlertDataSchema = z.strictObject({
  endDate: LocalDaySchema,
  daysToEnd: daysCount,
});

/** Propietario con saldo `2.1` a favor y sin liquidación hace `daysUnsettled` días. */
export const OwnerUnsettledAlertDataSchema = z.strictObject({
  daysUnsettled: daysCount,
  amount: AmountSchema,
  currency: ManagementCurrencySchema,
});

/** Cuota en borrador del mes en curso. */
export const InstallmentDraftAlertDataSchema = z.strictObject({
  periodMonth: PeriodMonthSchema,
  reviewReason: InstallmentReviewReasonSchema,
});

/** Cobertura de fondos de terceros negativa (INV-07): cuánto falta. */
export const CoverageDeficitAlertDataSchema = z.strictObject({
  deficitAmount: AmountSchema,
  currency: ManagementCurrencySchema,
});

/** El schema de `Alert.data` de cada tipo de alerta. */
export const ALERT_DATA_SCHEMAS = {
  overdue: OverdueAlertDataSchema,
  adjustment_pending_index: AdjustmentPendingIndexAlertDataSchema,
  adjustment_proposed: AdjustmentProposedAlertDataSchema,
  contract_ending: ContractEndingAlertDataSchema,
  owner_unsettled: OwnerUnsettledAlertDataSchema,
  installment_draft: InstallmentDraftAlertDataSchema,
  coverage_deficit: CoverageDeficitAlertDataSchema,
} as const satisfies Record<AlertType, z.ZodType>;

export type AlertData<T extends AlertType> = z.infer<(typeof ALERT_DATA_SCHEMAS)[T]>;

/**
 * Valida el `data` de una alerta antes de guardarla o devolverla. Lanza `ZodError` si no cumple el schema de su
 * tipo (en particular, si lleva un dato personal).
 */
export function parseAlertData<T extends AlertType>(type: T, data: unknown): AlertData<T> {
  return ALERT_DATA_SCHEMAS[type].parse(data) as AlertData<T>;
}
