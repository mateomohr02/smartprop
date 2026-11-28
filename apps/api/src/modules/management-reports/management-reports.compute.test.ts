import {
  ActiveContractsReportDtoSchema,
  DelinquencyReportDtoSchema,
  DelinquencyRowDtoSchema,
  DelinquencyTotalsDtoSchema,
} from "@smartprop/shared";
import { describe, expect, it } from "vitest";
import type {
  ActiveContractOwnerReportRow,
  ActiveContractReportRow,
  OverdueReportInstallmentRow,
  ReportDebtLineRow,
} from "../../db/repositories/management/reports.repository.js";
import {
  buildActiveContractsReport,
  buildDelinquencyRows,
  delinquencyTotals,
  orderDelinquency,
  pageOf,
} from "./management-reports.compute.js";

/**
 * Morosidad y contratos vigentes (GM5-06, FUN-31, D48 O-55): funciones puras, con cuentas a mano. El caso base es CO-03
 * (alquiler 50.000.000, mora diaria de 10 bp: 50.000.000 × 10 bp × 10 dias / 10.000 = 500.000).
 */

let seq = 0;
const uuid = (): string => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;

function installment(
  contractId: string,
  over: Partial<OverdueReportInstallmentRow> = {},
): OverdueReportInstallmentRow {
  return {
    installmentId: uuid(),
    contractId,
    contractNumber: 1,
    currency: "ARS",
    lateFeeDailyBp: 10,
    propertyId: uuid(),
    propertyAddress: "Calle 1",
    lesseeId: uuid(),
    lesseeName: "Ana Inquilina",
    periodMonth: "2026-08-01",
    dueDate: "2026-08-10",
    interestFromDate: "2026-08-10",
    lateFeeUnpaid: 0n,
    ...over,
  };
}

const C1 = "00000000-0000-4000-8000-0000000000c1";
const C2 = "00000000-0000-4000-8000-0000000000c2";
const C3 = "00000000-0000-4000-8000-0000000000c3";

const rentLine = (installmentId: string, amount: bigint, paid = 0n): ReportDebtLineRow => ({
  id: uuid(),
  installmentId,
  position: 1,
  kind: "rent",
  amount,
  paidAmount: paid,
});

describe("buildDelinquencyRows", () => {
  it("CO-03: capital, punitorios y total de una cuota a 10 dias de atraso", () => {
    const i = installment(C1);
    const rows = buildDelinquencyRows({
      installments: [i],
      lines: [rentLine(i.installmentId, 50_000_000n)],
      lastPayments: new Map(),
      asOf: "2026-08-20",
      minDays: 1,
    });
    expect(rows).toEqual([
      {
        contractId: C1,
        contractNumber: 1,
        property: { id: i.propertyId, address: "Calle 1" },
        lessee: { id: i.lesseeId, name: "Ana Inquilina" },
        currency: "ARS",
        oldestDueDate: "2026-08-10",
        daysOverdue: 10,
        overdueInstallments: 1,
        capitalOverdue: 50_000_000,
        lateFeeAccrued: 500_000,
        totalDue: 50_500_000,
        lastPaymentOn: null,
      },
    ]);
    expect(() => DelinquencyRowDtoSchema.parse(rows[0])).not.toThrow();
  });

  it("un cobro parcial baja el capital y los punitorios que ya corrieron siguen impagos", () => {
    const i = installment(C1, { lateFeeUnpaid: 100_000n, interestFromDate: "2026-08-15" });
    const rows = buildDelinquencyRows({
      installments: [i],
      lines: [rentLine(i.installmentId, 50_000_000n, 20_000_000n)],
      lastPayments: new Map([[C1, "2026-08-15"]]),
      asOf: "2026-08-20",
      minDays: 1,
    });
    // 30.000.000 × 10 bp × 5 dias / 10.000 = 150.000 devengados, mas 100.000 de dias anteriores.
    expect(rows[0]).toMatchObject({
      capitalOverdue: 30_000_000,
      lateFeeAccrued: 250_000,
      totalDue: 30_250_000,
      lastPaymentOn: "2026-08-15",
    });
  });

  it("varias cuotas del mismo contrato: se suman, la mas vieja da los dias de atraso", () => {
    const a = installment(C1, {
      periodMonth: "2026-07-01",
      dueDate: "2026-07-10",
      interestFromDate: "2026-07-10",
    });
    const b = installment(C1);
    const rows = buildDelinquencyRows({
      installments: [b, a],
      lines: [rentLine(a.installmentId, 10_000_000n), rentLine(b.installmentId, 20_000_000n)],
      lastPayments: new Map(),
      asOf: "2026-08-20",
      minDays: 1,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      overdueInstallments: 2,
      oldestDueDate: "2026-07-10",
      daysOverdue: 41,
      capitalOverdue: 30_000_000,
    });
    // 10.000.000 × 10 × 41 / 10.000 = 410.000  +  20.000.000 × 10 × 10 / 10.000 = 200.000
    expect(rows[0]!.lateFeeAccrued).toBe(610_000);
  });

  it("una cuota sin capital impago (solo punitorios) no es mora, como la alerta overdue", () => {
    const i = installment(C1, { lateFeeUnpaid: 80_000n });
    const rows = buildDelinquencyRows({
      installments: [i],
      lines: [rentLine(i.installmentId, 50_000_000n, 50_000_000n)],
      lastPayments: new Map(),
      asOf: "2026-08-20",
      minDays: 1,
    });
    expect(rows).toEqual([]);
  });

  it("minDays filtra por los dias de la cuota mas vieja; 0 equivale a 1", () => {
    const i = installment(C1);
    const base = {
      installments: [i],
      lines: [rentLine(i.installmentId, 1_000_000n)],
      lastPayments: new Map<string, string>(),
      asOf: "2026-08-20",
    };
    expect(buildDelinquencyRows({ ...base, minDays: 10 })).toHaveLength(1);
    expect(buildDelinquencyRows({ ...base, minDays: 11 })).toHaveLength(0);
    expect(buildDelinquencyRows({ ...base, minDays: 0 })).toHaveLength(1);
  });

  it("sin tasa de mora los punitorios son 0 y el total es el capital", () => {
    const i = installment(C1, { lateFeeDailyBp: 0 });
    const [row] = buildDelinquencyRows({
      installments: [i],
      lines: [rentLine(i.installmentId, 7_000_000n)],
      lastPayments: new Map(),
      asOf: "2026-09-20",
      minDays: 1,
    });
    expect(row).toMatchObject({ lateFeeAccrued: 0, totalDue: 7_000_000 });
  });
});

describe("orden, paginas y totales", () => {
  const rows = [
    [C1, 1, "ARS", "2026-08-10", 1_000, 100],
    [C2, 2, "USD", "2026-07-01", 2_000, 0],
    [C3, 3, "ARS", "2026-08-10", 3_000, 300],
  ].map(([id, number, currency, due, capital, fee]) => ({
    contractId: String(id),
    contractNumber: Number(number),
    property: { id: uuid(), address: "x" },
    lessee: { id: uuid(), name: "y" },
    currency: currency as "ARS" | "USD",
    oldestDueDate: String(due),
    daysOverdue: 5,
    overdueInstallments: 1,
    capitalOverdue: Number(capital),
    lateFeeAccrued: Number(fee),
    totalDue: Number(capital) + Number(fee),
    lastPaymentOn: null,
  }));

  it("desc: el mas atrasado primero; asc: al reves; empate por numero de contrato", () => {
    expect(orderDelinquency(rows, "desc").map((r) => r.contractId)).toEqual([C2, C1, C3]);
    expect(orderDelinquency(rows, "asc").map((r) => r.contractId)).toEqual([C3, C1, C2]);
  });

  it("los totales son por moneda y de TODAS las filas, no de la pagina", () => {
    const totals = delinquencyTotals(rows);
    expect(totals).toEqual([
      {
        currency: "ARS",
        contracts: 2,
        capitalOverdue: 4_000,
        lateFeeAccrued: 400,
        totalDue: 4_400,
      },
      { currency: "USD", contracts: 1, capitalOverdue: 2_000, lateFeeAccrued: 0, totalDue: 2_000 },
    ]);
    for (const total of totals) expect(() => DelinquencyTotalsDtoSchema.parse(total)).not.toThrow();
    const page = pageOf(orderDelinquency(rows, "desc"), 1, 1);
    expect(page).toMatchObject({ page: 1, pageSize: 1, total: 3, totalPages: 3 });
    expect(page.items).toHaveLength(1);
    expect(
      DelinquencyReportDtoSchema.safeParse({
        ...page,
        asOf: "2026-08-20",
        minDays: 1,
        currency: null,
        totals,
      }).success,
    ).toBe(true);
  });

  it("una pagina fuera de rango queda vacia y no rompe", () => {
    expect(pageOf(rows, 9, 10)).toMatchObject({ items: [], total: 3, totalPages: 1 });
    expect(pageOf([], 1, 10)).toMatchObject({ items: [], total: 0, totalPages: 0 });
  });
});

describe("buildActiveContractsReport", () => {
  const contract = (over: Partial<ActiveContractReportRow>): ActiveContractReportRow => ({
    contractId: uuid(),
    contractNumber: 1,
    propertyId: uuid(),
    propertyAddress: "Calle 1",
    lesseeId: uuid(),
    lesseeName: "Ana",
    startDate: "2026-01-01",
    endDate: "2028-12-31",
    currency: "ARS",
    currentRentAmount: 100_000n,
    indexType: "icl",
    adminFeeBp: 500,
    ...over,
  });

  it("filas por numero de contrato, titulares con su porcentaje y totales por moneda que salen de las filas", () => {
    const a = contract({ contractNumber: 2, currentRentAmount: 300_000n });
    const b = contract({ contractNumber: 1, currentRentAmount: 100_000n });
    const c = contract({ contractNumber: 3, currency: "USD", currentRentAmount: 500n });
    const owners: ActiveContractOwnerReportRow[] = [
      { contractId: b.contractId, personId: uuid(), personName: "Luis", shareBp: 6000 },
      { contractId: b.contractId, personId: uuid(), personName: "Marta", shareBp: 4000 },
    ];
    const report = buildActiveContractsReport("2026-09-01", null, [a, b, c], owners);
    expect(report.rows.map((r) => r.contractNumber)).toEqual([1, 2, 3]);
    expect(report.rows[0]!.owners.map((o) => [o.person.name, o.shareBp])).toEqual([
      ["Luis", 6000],
      ["Marta", 4000],
    ]);
    expect(report.totals).toEqual([
      { currency: "ARS", contracts: 2, currentRentTotal: 400_000 },
      { currency: "USD", contracts: 1, currentRentTotal: 500 },
    ]);
    expect(() => ActiveContractsReportDtoSchema.parse(report)).not.toThrow();
  });

  it("sin contratos: filas y totales vacios", () => {
    const report = buildActiveContractsReport("2026-09-01", "USD", [], []);
    expect(report).toEqual({ asOf: "2026-09-01", currency: "USD", rows: [], totals: [] });
  });
});
