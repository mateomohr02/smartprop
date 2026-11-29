import {
  bigIntToAmount,
  computeInstallmentDebt,
  localDaysBetween,
  type ActiveContractRowDto,
  type ActiveContractsReportDto,
  type DelinquencyRowDto,
  type DelinquencyTotalsDto,
  type ManagementCurrency,
} from "@smartprop/shared";
import type {
  ActiveContractOwnerReportRow,
  ActiveContractReportRow,
  OverdueReportInstallmentRow,
  ReportDebtLineRow,
} from "../../db/repositories/management/reports.repository.js";

/**
 * Calculo de los reportes de la gestion (D47, GM5-06; FUN-31). Funciones PURAS: la fecha del reporte (`asOf`) llega como argumento
 * (el servicio la saca del `Clock` con el `Tenant.timezone`) y nada lee la base.
 *
 * Morosidad: un contrato esta en mora si tiene al menos una cuota `issued` o `partial` vencida (al menos un dia de atraso a `asOf`)
 * con capital impago. Es el mismo criterio que la alerta `overdue` (D48 O-55: no depende del estado del contrato; una cuota
 * vencida de un contrato rescindido o terminado sigue en mora) y las mismas cuentas que `GET /contracts/:id/debt`
 * (`computeInstallmentDebt` de `packages/shared`, la funcion del cobro), asi que lo que ve el reporte es lo que cancela el cobro.
 */

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export interface DelinquencyInput {
  installments: readonly OverdueReportInstallmentRow[];
  lines: readonly ReportDebtLineRow[];
  /** Contrato -> dia de su ultimo cobro vigente. */
  lastPayments: ReadonlyMap<string, string>;
  asOf: string;
  /** Dias de atraso minimos de la cuota mas vieja del contrato. Un valor menor que 1 equivale a 1: el reporte es de lo vencido. */
  minDays: number;
}

/**
 * Los contratos en mora, de la cuota mas vieja a la mas nueva (y por numero de contrato). `capitalOverdue` suma el capital pendiente de
 * las cuotas vencidas con saldo; `lateFeeAccrued`, sus punitorios (los ya devengados impagos mas los de hoy); `totalDue` es la suma.
 */
export function buildDelinquencyRows(input: DelinquencyInput): DelinquencyRowDto[] {
  const { installments, lines, lastPayments, asOf } = input;
  const minDays = Math.max(input.minDays, 1);
  const linesByInstallment = new Map<string, ReportDebtLineRow[]>();
  for (const line of lines) {
    const list = linesByInstallment.get(line.installmentId) ?? [];
    list.push(line);
    linesByInstallment.set(line.installmentId, list);
  }

  const byContract = new Map<
    string,
    {
      first: OverdueReportInstallmentRow;
      oldestDueDate: string;
      count: number;
      capital: bigint;
      lateFee: bigint;
    }
  >();
  for (const installment of installments) {
    const debt = computeInstallmentDebt(
      {
        id: installment.installmentId,
        periodMonth: installment.periodMonth,
        dueDate: installment.dueDate,
        interestFromDate: installment.interestFromDate,
        lateFeeUnpaid: installment.lateFeeUnpaid,
        lastPaymentOn: null,
        lines: (linesByInstallment.get(installment.installmentId) ?? []).map((line) => ({
          id: line.id,
          position: line.position,
          kind: line.kind,
          amount: line.amount,
          paidAmount: line.paidAmount,
        })),
      },
      installment.lateFeeDailyBp,
      asOf,
    );
    // Una cuota sin capital impago (solo punitorios, o ya cobrada del todo) no es mora: es lo que dice la alerta (O-55).
    if (debt.capitalPending <= 0n || debt.daysOverdue < 1) continue;
    const entry = byContract.get(installment.contractId) ?? {
      first: installment,
      oldestDueDate: installment.dueDate,
      count: 0,
      capital: 0n,
      lateFee: 0n,
    };
    if (installment.dueDate < entry.oldestDueDate) entry.oldestDueDate = installment.dueDate;
    entry.count += 1;
    entry.capital += debt.capitalPending;
    entry.lateFee += debt.lateFeeDue;
    byContract.set(installment.contractId, entry);
  }

  const rows: DelinquencyRowDto[] = [];
  for (const [contractId, entry] of byContract) {
    const daysOverdue = localDaysBetween(entry.oldestDueDate, asOf);
    if (daysOverdue < minDays) continue;
    rows.push({
      contractId,
      contractNumber: entry.first.contractNumber,
      property: { id: entry.first.propertyId, address: entry.first.propertyAddress },
      lessee: { id: entry.first.lesseeId, name: entry.first.lesseeName },
      currency: entry.first.currency,
      oldestDueDate: entry.oldestDueDate,
      daysOverdue,
      overdueInstallments: entry.count,
      capitalOverdue: bigIntToAmount(entry.capital),
      lateFeeAccrued: bigIntToAmount(entry.lateFee),
      totalDue: bigIntToAmount(entry.capital + entry.lateFee),
      lastPaymentOn: lastPayments.get(contractId) ?? null,
    });
  }
  return rows.sort(compareDelinquency);
}

/** Mas atrasado primero; a igual vencimiento, por numero de contrato. */
function compareDelinquency(a: DelinquencyRowDto, b: DelinquencyRowDto): number {
  return compareText(a.oldestDueDate, b.oldestDueDate) || a.contractNumber - b.contractNumber;
}

/** El orden pedido: `desc` (por defecto) el mas atrasado primero; `asc`, el menos atrasado primero. */
export function orderDelinquency(
  rows: readonly DelinquencyRowDto[],
  order: "asc" | "desc",
): DelinquencyRowDto[] {
  const sorted = [...rows].sort(compareDelinquency);
  return order === "desc" ? sorted : sorted.reverse();
}

/** Totales por moneda de TODAS las filas (no de la pagina), ordenados por moneda: las monedas nunca se suman entre si. */
export function delinquencyTotals(rows: readonly DelinquencyRowDto[]): DelinquencyTotalsDto[] {
  const totals = new Map<ManagementCurrency, DelinquencyTotalsDto>();
  for (const row of rows) {
    const acc = totals.get(row.currency) ?? {
      currency: row.currency,
      contracts: 0,
      capitalOverdue: 0,
      lateFeeAccrued: 0,
      totalDue: 0,
    };
    acc.contracts += 1;
    acc.capitalOverdue += row.capitalOverdue;
    acc.lateFeeAccrued += row.lateFeeAccrued;
    acc.totalDue += row.totalDue;
    totals.set(row.currency, acc);
  }
  return [...totals.values()].sort((a, b) => compareText(a.currency, b.currency));
}

/** Pagina de un arreglo ya ordenado (`page` desde 1). Una pagina fuera de rango queda vacia. */
export function pageOf<T>(
  rows: readonly T[],
  page: number,
  pageSize: number,
): { items: T[]; page: number; pageSize: number; total: number; totalPages: number } {
  const start = (page - 1) * pageSize;
  return {
    items: rows.slice(start, start + pageSize),
    page,
    pageSize,
    total: rows.length,
    totalPages: Math.ceil(rows.length / pageSize),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Contratos vigentes
// ---------------------------------------------------------------------------------------------------------------

/** Contratos `active` con sus titulares y los totales por moneda (cantidad y alquiler mensual vigente), por numero de contrato. */
export function buildActiveContractsReport(
  asOf: string,
  currency: ManagementCurrency | null,
  contracts: readonly ActiveContractReportRow[],
  owners: readonly ActiveContractOwnerReportRow[],
): ActiveContractsReportDto {
  const ownersByContract = new Map<string, ActiveContractRowDto["owners"]>();
  for (const owner of owners) {
    const list = [...(ownersByContract.get(owner.contractId) ?? [])];
    list.push({
      person: { id: owner.personId, name: owner.personName },
      shareBp: owner.shareBp,
    });
    ownersByContract.set(owner.contractId, list);
  }
  const rows: ActiveContractRowDto[] = contracts
    .map((row) => ({
      contractId: row.contractId,
      contractNumber: row.contractNumber,
      property: { id: row.propertyId, address: row.propertyAddress },
      lessee: { id: row.lesseeId, name: row.lesseeName },
      owners: ownersByContract.get(row.contractId) ?? [],
      startDate: row.startDate,
      endDate: row.endDate,
      currency: row.currency,
      currentRentAmount: bigIntToAmount(row.currentRentAmount),
      indexType: row.indexType,
      adminFeeBp: row.adminFeeBp,
    }))
    .sort((a, b) => a.contractNumber - b.contractNumber);

  const totals = new Map<
    ManagementCurrency,
    { currency: ManagementCurrency; contracts: number; currentRentTotal: number }
  >();
  for (const row of rows) {
    const acc = totals.get(row.currency) ?? {
      currency: row.currency,
      contracts: 0,
      currentRentTotal: 0,
    };
    acc.contracts += 1;
    acc.currentRentTotal += row.currentRentAmount;
    totals.set(row.currency, acc);
  }
  return {
    asOf,
    currency,
    rows,
    totals: [...totals.values()].sort((a, b) => compareText(a.currency, b.currency)),
  };
}
