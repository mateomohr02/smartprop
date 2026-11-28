import {
  computeSettlement,
  type ComputeSettlementInput,
  type ManagementCurrency,
  type SettlementComputation,
  type SettlementCarryoverItem,
  type SettlementExpenseItem,
  type SettlementItemRef,
  type SettlementLineResult,
  type SettlementPaymentItem,
} from "@smartprop/shared";
import type {
  NewSettlementLine,
  PendingItems,
  SettlementLineRow,
} from "../../db/repositories/management/settlements.repository.js";

/**
 * Puente entre las filas de la capa de datos y el calculo de `packages/shared` (`computeSettlement`): la API, el panel y las pruebas
 * de los casos de oro usan LAS MISMAS funciones puras. Nada de aca toca la base ni el reloj.
 */

export function toComputeInput(
  currency: ManagementCurrency,
  cutoffDate: string,
  items: PendingItems,
  excluded: readonly SettlementItemRef[],
): ComputeSettlementInput {
  const payments: SettlementPaymentItem[] = items.payments.map((p) => ({
    id: p.id,
    kind: p.kind,
    currency: p.currency,
    contractId: p.contractId,
    propertyId: p.propertyId,
    periodMonth: p.periodMonth,
    occurredOn: p.receivedOn,
    grossAmount: p.grossAmount,
    lateFeeAmount: p.lateFeeAmount,
    feeAmount: p.feeAmount,
  }));
  const expenses: SettlementExpenseItem[] = items.expenses.map((e) => ({
    id: e.id,
    currency: e.currency,
    contractId: e.contractId,
    propertyId: e.propertyId,
    occurredOn: e.incurredOn,
    amount: e.amount,
  }));
  const carryovers: SettlementCarryoverItem[] = items.carryovers.map((c) => ({
    settlementId: c.settlementId,
    currency: c.currency,
    netAmount: c.netAmount,
  }));
  return { currency, cutoffDate, payments, expenses, carryovers, excluded };
}

export function computeFor(
  currency: ManagementCurrency,
  cutoffDate: string,
  items: PendingItems,
  excluded: readonly SettlementItemRef[],
): SettlementComputation {
  return computeSettlement(toComputeInput(currency, cutoffDate, items, excluded));
}

export function toNewLines(lines: readonly SettlementLineResult[]): NewSettlementLine[] {
  return lines.map((l) => ({
    position: l.position,
    kind: l.kind,
    referenceType: l.referenceType,
    referenceId: l.referenceId,
    contractId: l.contractId,
    propertyId: l.propertyId,
    periodMonth: l.periodMonth,
    amount: l.amount,
  }));
}

/** Huella de una linea (sin `position`): lo que identifica que se liquida y por cuanto. */
const lineKey = (l: {
  kind: string;
  referenceType: string;
  referenceId: string;
  amount: bigint;
}): string => `${l.kind}|${l.referenceType}|${l.referenceId}|${l.amount.toString()}`;

/**
 * `true` si lo que muestra el borrador guardado (la ultima vista previa) es exactamente lo que da el calculo ahora. Si no (una parte
 * la tomo otra liquidacion, se anulo o entro algo nuevo), emitir seria liquidar algo distinto de lo que el usuario reviso.
 */
export function sameLines(
  stored: readonly Pick<SettlementLineRow, "kind" | "referenceType" | "referenceId" | "amount">[],
  computed: readonly SettlementLineResult[],
): boolean {
  if (stored.length !== computed.length) return false;
  const left = stored.map(lineKey).sort();
  const right = computed.map(lineKey).sort();
  return left.every((key, index) => key === right[index]);
}
