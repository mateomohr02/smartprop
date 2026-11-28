import { describe, expect, it } from "vitest";
import {
  computeOwnerShares,
  computeSettlement,
  settlementTotalsFromLines,
  splitExpenseAmongOwners,
  type SettlementExpenseItem,
  type SettlementPaymentItem,
} from "../../index.js";

/**
 * Caso de oro CO-04 (`docs/gestion-casos-de-oro.md`): liquidación con gasto del propietario y honorarios del 6 %.
 * Alquiler de 50.000.000, García 60 % y López 40 %, cuota de septiembre cobrada el 2026-09-08, gasto del plomero de
 * 4.000.000 a cargo de los propietarios (2026-09-12), una liquidación por propietario con corte 2026-09-30.
 *
 * Los ítems de la liquidación no se escriben a mano: salen de las **mismas funciones** que usa la API para el
 * cobro (`computeOwnerShares`) y el gasto (`splitExpenseAmongOwners`). Así la prueba cubre la cadena completa
 * y falla si cualquiera de las dos cambia un centavo.
 */

const GARCIA = "00000000-0000-4000-8000-0000000000a1"; // menor personId: va primero
const LOPEZ = "00000000-0000-4000-8000-0000000000a2";
const CONTRACT = "00000000-0000-4000-8000-0000000000c4";
const PROPERTY = "00000000-0000-4000-8000-0000000000b1";
const OWNERS = [
  { personId: GARCIA, shareBp: 6000 },
  { personId: LOPEZ, shareBp: 4000 },
];

function paymentItems(rent: bigint): Map<string, SettlementPaymentItem> {
  const shares = computeOwnerShares({
    allocations: [{ kind: "line", lineKind: "rent", amount: rent }],
    owners: OWNERS,
    lateFeeDestination: "agency",
    feeBp: 600,
    feeBase: "rent",
  });
  const result = new Map<string, SettlementPaymentItem>();
  for (const s of shares.owners) {
    result.set(s.personId, {
      id: `10000000-0000-4000-8000-00000000000${s.personId === GARCIA ? 1 : 2}`,
      kind: "collection",
      currency: "ARS",
      contractId: CONTRACT,
      propertyId: PROPERTY,
      periodMonth: "2026-09-01",
      occurredOn: "2026-09-08",
      grossAmount: s.grossAmount,
      lateFeeAmount: s.lateFeeAmount,
      feeAmount: s.feeAmount,
    });
  }
  return result;
}

function expenseItems(amount: bigint): Map<string, SettlementExpenseItem> {
  const result = new Map<string, SettlementExpenseItem>();
  for (const part of splitExpenseAmongOwners("owner", amount, OWNERS)) {
    result.set(part.personId, {
      id: `20000000-0000-4000-8000-00000000000${part.personId === GARCIA ? 1 : 2}`,
      currency: "ARS",
      contractId: CONTRACT,
      propertyId: PROPERTY,
      occurredOn: "2026-09-12",
      amount: part.amount,
    });
  }
  return result;
}

function settle(
  ownerId: string,
  payments: Map<string, SettlementPaymentItem>,
  expenses: Map<string, SettlementExpenseItem>,
) {
  return computeSettlement({
    currency: "ARS",
    cutoffDate: "2026-09-30",
    payments: [payments.get(ownerId)!],
    expenses: expenses.has(ownerId) ? [expenses.get(ownerId)!] : [],
  });
}

describe("CO-04 · liquidación con gasto del propietario y honorarios del 6 %", () => {
  const payments = paymentItems(50_000_000n);
  const expenses = expenseItems(4_000_000n);

  it("el reparto de la cuota y del gasto es el del caso de oro", () => {
    expect(payments.get(GARCIA)).toMatchObject({ grossAmount: 30_000_000n, feeAmount: 1_800_000n });
    expect(payments.get(LOPEZ)).toMatchObject({ grossAmount: 20_000_000n, feeAmount: 1_200_000n });
    expect(expenses.get(GARCIA)?.amount).toBe(2_400_000n);
    expect(expenses.get(LOPEZ)?.amount).toBe(1_600_000n);
  });

  it("García: cobrado 30.000.000 − honorarios 1.800.000 − gasto 2.400.000 = 25.800.000", () => {
    const garcia = settle(GARCIA, payments, expenses);
    expect(garcia.lines.map((l) => [l.position, l.kind, l.amount])).toEqual([
      [1, "collection", 30_000_000n],
      [2, "fee", -1_800_000n],
      [3, "expense", -2_400_000n],
    ]);
    expect(garcia.totals).toEqual({
      grossAmount: 30_000_000n,
      lateFeeAmount: 0n,
      feeAmount: 1_800_000n,
      expenseAmount: 2_400_000n,
      carryoverAmount: 0n,
      netAmount: 25_800_000n,
    });
    expect(garcia.outcome).toBe("pay");
    expect(garcia.hasItems).toBe(true);
  });

  it("López: cobrado 20.000.000 − honorarios 1.200.000 − gasto 1.600.000 = 17.200.000", () => {
    const lopez = settle(LOPEZ, payments, expenses);
    expect(lopez.totals.netAmount).toBe(17_200_000n);
    expect(lopez.totals).toMatchObject({
      grossAmount: 20_000_000n,
      feeAmount: 1_200_000n,
      expenseAmount: 1_600_000n,
    });
  });

  it("los dos netos suman 43.000.000 (430.000 pesos) y los honorarios 3.000.000", () => {
    const garcia = settle(GARCIA, payments, expenses);
    const lopez = settle(LOPEZ, payments, expenses);
    expect(garcia.totals.netAmount + lopez.totals.netAmount).toBe(43_000_000n);
    expect(garcia.totals.feeAmount + lopez.totals.feeAmount).toBe(3_000_000n);
  });

  it("el banco de terceros queda en 0 y 2.1 de ambos en 0 al pagar los dos netos (asiento D)", () => {
    const garcia = settle(GARCIA, payments, expenses);
    const lopez = settle(LOPEZ, payments, expenses);
    // 2.1 a pagar de cada uno = Haber del cobro (bruto − honorarios) − Debe del gasto.
    const payable = (ownerId: string) =>
      payments.get(ownerId)!.grossAmount -
      payments.get(ownerId)!.feeAmount -
      expenses.get(ownerId)!.amount;
    expect(payable(GARCIA)).toBe(garcia.totals.netAmount);
    expect(payable(LOPEZ)).toBe(lopez.totals.netAmount);
    // Banco de terceros: 50.000.000 cobrados − 4.000.000 del plomero − 43.000.000 pagados = 3.000.000 = honorarios.
    const bank = 50_000_000n - 4_000_000n - garcia.totals.netAmount - lopez.totals.netAmount;
    expect(bank).toBe(3_000_000n);
    expect(bank).toBe(garcia.totals.feeAmount + lopez.totals.feeAmount);
  });

  it("los totales salen de las líneas y las líneas no repiten posiciones", () => {
    const garcia = settle(GARCIA, payments, expenses);
    expect(settlementTotalsFromLines(garcia.lines)).toEqual(garcia.totals);
    expect(garcia.lines.map((l) => l.position)).toEqual([1, 2, 3]);
  });

  it("las partes incluidas son las que se marcarán con la liquidación al emitir", () => {
    const garcia = settle(GARCIA, payments, expenses);
    expect(garcia.included.paymentShareIds).toEqual([payments.get(GARCIA)!.id]);
    expect(garcia.included.expenseShareIds).toEqual([expenses.get(GARCIA)!.id]);
    expect(garcia.excluded.paymentShareIds).toEqual([]);
    expect(garcia.afterCutoff.expenseShareIds).toEqual([]);
  });
});

describe("CO-04b · reparto con redondeo (33.333.333)", () => {
  const payments = paymentItems(33_333_333n);

  it("García 19.999.999 y López 13.333.334; honorarios 1.200.000 y 800.000", () => {
    expect(payments.get(GARCIA)).toMatchObject({ grossAmount: 19_999_999n, feeAmount: 1_200_000n });
    expect(payments.get(LOPEZ)).toMatchObject({ grossAmount: 13_333_334n, feeAmount: 800_000n });
  });

  it("netos 18.799.999 y 12.533.334; con los honorarios suman la cuota, sin ningún centavo suelto", () => {
    const none = new Map<string, SettlementExpenseItem>();
    const garcia = settle(GARCIA, payments, none);
    const lopez = settle(LOPEZ, payments, none);
    expect(garcia.totals.netAmount).toBe(18_799_999n);
    expect(lopez.totals.netAmount).toBe(12_533_334n);
    expect(garcia.totals.netAmount + lopez.totals.netAmount + 2_000_000n).toBe(33_333_333n);
  });
});
