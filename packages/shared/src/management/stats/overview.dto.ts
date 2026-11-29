import { z } from "zod";
import {
  INSTALLMENT_STATUSES,
  type InstallmentStatus,
} from "../../enums/management/installment.enums.js";
import { ManagementCurrencySchema } from "../../enums/management/ledger-currency.enum.js";
import { PeriodMonthSchema } from "../common/calendar.js";
import { LocalDaySchema } from "../common/local-day.js";
import { AmountSchema, NonNegativeAmountSchema } from "../money/amount.js";

const count = z.number().int().min(0);

/** Una lista con una fila por moneda como máximo (no se suman monedas distintas, O-4). */
const onePerCurrency = <T extends z.ZodType<{ currency: string }>>(row: T) =>
  z.array(row).refine((rows) => new Set(rows.map((r) => r.currency)).size === rows.length, {
    error: "Hay más de una fila para la misma moneda",
  });

/** Cuotas del mes en una moneda: lo facturado (cuotas emitidas, parciales y pagadas) y lo cobrado de capital. */
export const OverviewInstallmentsByCurrencyDtoSchema = z.strictObject({
  currency: ManagementCurrencySchema,
  billedAmount: NonNegativeAmountSchema,
  collectedAmount: NonNegativeAmountSchema,
});
export type OverviewInstallmentsByCurrencyDto = z.infer<
  typeof OverviewInstallmentsByCurrencyDtoSchema
>;

/** Deuda vencida en una moneda: contratos y cuotas en mora, el capital vencido y los punitorios devengados. */
export const OverviewOverdueDtoSchema = z.strictObject({
  currency: ManagementCurrencySchema,
  contracts: count,
  installments: count,
  capitalOverdue: NonNegativeAmountSchema,
  lateFeeAccrued: NonNegativeAmountSchema,
});
export type OverviewOverdueDto = z.infer<typeof OverviewOverdueDtoSchema>;

/** Lo que se debe transferir a propietarios en una moneda: cuántos propietarios y la suma de sus saldos `2.1` positivos. */
export const OverviewToSettleDtoSchema = z.strictObject({
  currency: ManagementCurrencySchema,
  owners: count,
  amount: AmountSchema,
});
export type OverviewToSettleDto = z.infer<typeof OverviewToSettleDtoSchema>;

/**
 * `GET /overview` (G1, owner y admin): el resumen del panel de gestión. Todo se calcula al leer, en el día local del
 * tenant (`asOf`), y siempre **por moneda**. Solo conteos e importes agregados: ningún nombre, documento ni id de
 * persona (el detalle está en los reportes y en las cuentas corrientes).
 */
export const ManagementOverviewDtoSchema = z.strictObject({
  /** Hoy, en la zona horaria del tenant. */
  asOf: LocalDaySchema,
  /** Mes en curso (día 1). */
  period: PeriodMonthSchema,
  activeContracts: count,
  installments: z.strictObject({
    /** Cuotas del mes en curso por estado (las anuladas figuran en `void`). */
    byStatus: z.strictObject(
      Object.fromEntries(INSTALLMENT_STATUSES.map((s) => [s, count])) as Record<
        InstallmentStatus,
        typeof count
      >,
    ),
    byCurrency: onePerCurrency(OverviewInstallmentsByCurrencyDtoSchema),
  }),
  overdue: onePerCurrency(OverviewOverdueDtoSchema),
  toSettle: onePerCurrency(OverviewToSettleDtoSchema),
  /** Alertas críticas abiertas (no incluye las descartadas ni las resueltas). */
  criticalAlerts: count,
});
export type ManagementOverviewDto = z.infer<typeof ManagementOverviewDtoSchema>;
