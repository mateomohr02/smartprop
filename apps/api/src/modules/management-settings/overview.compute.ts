import {
  INSTALLMENT_STATUSES,
  bigIntToAmount,
  periodMonthOf,
  type DelinquencyRowDto,
  type InstallmentStatus,
  type ManagementCurrency,
  type ManagementOverviewDto,
} from "@smartprop/shared";
import type { MonthBilledRow } from "../../db/repositories/management/overview.repository.js";
import type { OwnerBalanceRow } from "../../db/repositories/management/owners-balance.repository.js";

/**
 * Calculo del resumen `GET /overview` (G1; D48 O-72). Funciones PURAS: «hoy» llega como argumento (el servicio lo saca del `Clock`
 * con el `Tenant.timezone`) y nada lee la base. Todo va POR MONEDA (nunca se suman monedas distintas, O-4), ordenado por moneda, y
 * solo lleva conteos e importes agregados.
 */

const byCurrency = (a: { currency: string }, b: { currency: string }): number =>
  a.currency < b.currency ? -1 : a.currency > b.currency ? 1 : 0;

/** Cuotas del mes en curso por estado: todos los estados figuran, con cero si no hay cuotas. */
export function installmentsByStatus(
  counts: readonly { status: InstallmentStatus; count: number }[],
): Record<InstallmentStatus, number> {
  const result = Object.fromEntries(INSTALLMENT_STATUSES.map((status) => [status, 0])) as Record<
    InstallmentStatus,
    number
  >;
  for (const { status, count } of counts) result[status] += count;
  return result;
}

/** Facturado y cobrado del mes por moneda. */
export function installmentsByCurrency(
  rows: readonly MonthBilledRow[],
): ManagementOverviewDto["installments"]["byCurrency"] {
  return rows
    .map((row) => ({
      currency: row.currency,
      billedAmount: bigIntToAmount(row.billed),
      collectedAmount: bigIntToAmount(row.collected),
    }))
    .sort(byCurrency);
}

/**
 * Deuda vencida por moneda a partir de las filas del reporte de morosidad (el mismo calculo que `GET /reports/delinquency`, asi las
 * dos pantallas coinciden): contratos en mora, cuotas vencidas, capital vencido y punitorios devengados.
 */
export function overdueByCurrency(
  rows: readonly DelinquencyRowDto[],
): ManagementOverviewDto["overdue"] {
  const totals = new Map<ManagementCurrency, ManagementOverviewDto["overdue"][number]>();
  for (const row of rows) {
    const total = totals.get(row.currency) ?? {
      currency: row.currency,
      contracts: 0,
      installments: 0,
      capitalOverdue: 0,
      lateFeeAccrued: 0,
    };
    total.contracts += 1;
    total.installments += row.overdueInstallments;
    total.capitalOverdue += row.capitalOverdue;
    total.lateFeeAccrued += row.lateFeeAccrued;
    totals.set(row.currency, total);
  }
  return [...totals.values()].sort(byCurrency);
}

/** «A liquidar»: por moneda, cuantos propietarios tienen saldo `2.1` positivo y la suma de esos saldos (O-72). */
export function toSettleByCurrency(
  rows: readonly OwnerBalanceRow[],
): ManagementOverviewDto["toSettle"] {
  const totals = new Map<ManagementCurrency, { owners: number; amount: bigint }>();
  for (const row of rows) {
    if (row.balance <= 0n) continue;
    const total = totals.get(row.currency) ?? { owners: 0, amount: 0n };
    total.owners += 1;
    total.amount += row.balance;
    totals.set(row.currency, total);
  }
  return [...totals.entries()]
    .map(([currency, total]) => ({
      currency,
      owners: total.owners,
      amount: bigIntToAmount(total.amount),
    }))
    .sort(byCurrency);
}

export interface OverviewInput {
  asOf: string;
  activeContracts: number;
  statusCounts: readonly { status: InstallmentStatus; count: number }[];
  billed: readonly MonthBilledRow[];
  delinquency: readonly DelinquencyRowDto[];
  owners: readonly OwnerBalanceRow[];
  criticalAlerts: number;
}

export function buildOverview(input: OverviewInput): ManagementOverviewDto {
  return {
    asOf: input.asOf,
    period: periodMonthOf(input.asOf),
    activeContracts: input.activeContracts,
    installments: {
      byStatus: installmentsByStatus(input.statusCounts),
      byCurrency: installmentsByCurrency(input.billed),
    },
    overdue: overdueByCurrency(input.delinquency),
    toSettle: toSettleByCurrency(input.owners),
    criticalAlerts: input.criticalAlerts,
  };
}
