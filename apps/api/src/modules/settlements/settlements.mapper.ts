import {
  settlementPdfFileName,
  type OwnerPendingDto,
  type PendingCarryoverDto,
  type PendingExpenseShareDto,
  type PendingPaymentShareDto,
  type SettlementDetailDto,
  type SettlementExcludedItemDto,
  type SettlementLineDto,
  type SettlementLineKind,
  type SettlementSummaryDto,
  type SettlementWarningCode,
} from "@smartprop/shared";
import type {
  PendingExpenseShareRow,
  PendingPaymentShareRow,
  SettlementLineRow,
  SettlementRow,
} from "../../db/repositories/management/settlements.repository.js";

/**
 * Filas -> DTOs de las liquidaciones (lista blanca de campos: sin `tenantId`, sin ids de asientos, sin la clave del objeto del PDF y
 * sin la clave de idempotencia). Los montos salen como `number` (la gestion los acota a `MAX_MANAGEMENT_AMOUNT`, que cabe en un
 * entero seguro); el servicio opera con `bigint`. El texto de cada linea («Cobro 09/2026 · Av. Siempreviva 742») se arma al LEER,
 * uniendo contrato, inmueble y gasto: la linea guardada no tiene nombres ni textos.
 */

const LABEL_MAX = 160;

const amountOf = (value: bigint): number => Number(value);

function clip(text: string): string {
  return text.length <= LABEL_MAX ? text : `${text.slice(0, LABEL_MAX - 1)}…`;
}

/** `2026-09-01` -> `09/2026`. */
function monthYear(periodMonth: string): string {
  return `${periodMonth.slice(5, 7)}/${periodMonth.slice(0, 4)}`;
}

const BASE_LABEL: Record<Exclude<SettlementLineKind, "expense" | "carryover">, string> = {
  collection: "Cobro",
  late_fee: "Punitorios",
  fee: "Honorarios",
  reversal: "Reversa de cobro",
};

export function lineLabel(line: SettlementLineRow): string {
  if (line.kind === "carryover") {
    return line.carriedNumber === null
      ? "Arrastre de una liquidación anterior"
      : `Arrastre de la liquidación ${String(line.carriedNumber)}`;
  }
  const place = line.propertyAddress ? ` · ${line.propertyAddress}` : "";
  if (line.kind === "expense") {
    return clip(`Gasto: ${line.expenseDescription ?? "sin detalle"}${place}`);
  }
  const period = line.periodMonth ? ` ${monthYear(line.periodMonth)}` : "";
  return clip(`${BASE_LABEL[line.kind]}${period}${place}`);
}

export function paymentShareLabel(item: PendingPaymentShareRow): string {
  const base = item.kind === "reversal" ? "Reversa de cobro" : "Cobro";
  const period = item.periodMonth ? ` ${monthYear(item.periodMonth)}` : "";
  return clip(`${base}${period} · ${item.propertyAddress}`);
}

export function expenseShareLabel(item: PendingExpenseShareRow): string {
  return clip(
    `Gasto: ${item.description}${item.propertyAddress ? ` · ${item.propertyAddress}` : ""}`,
  );
}

/** Lo que una parte de cobro suma al neto, con signo: `bruto + punitorios - honorarios`. */
export const paymentShareNet = (item: PendingPaymentShareRow): bigint =>
  item.grossAmount + item.lateFeeAmount - item.feeAmount;

export function toLineDto(line: SettlementLineRow): SettlementLineDto {
  return {
    id: line.id,
    position: line.position,
    kind: line.kind,
    referenceType: line.referenceType,
    referenceId: line.referenceId,
    contract:
      line.contractId !== null && line.contractNumber !== null
        ? { id: line.contractId, number: line.contractNumber }
        : null,
    property:
      line.propertyId !== null && line.propertyAddress !== null
        ? { id: line.propertyId, address: line.propertyAddress }
        : null,
    periodMonth: line.periodMonth,
    amount: amountOf(line.amount),
    label: lineLabel(line),
  };
}

export function toSummaryDto(row: SettlementRow): SettlementSummaryDto {
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    owner: { id: row.ownerPersonId, name: row.ownerName },
    currency: row.currency,
    cutoffDate: row.cutoffDate,
    netAmount: amountOf(row.netAmount),
    issuedOn: row.issuedOn,
    paidOn: row.paidOn,
    emailedAt: row.emailedAt ? row.emailedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toExcludedItemDtos(
  payments: readonly PendingPaymentShareRow[],
  expenses: readonly PendingExpenseShareRow[],
): SettlementExcludedItemDto[] {
  return [
    ...payments.map((p): SettlementExcludedItemDto => ({
      referenceType: "payment_owner_share",
      referenceId: p.id,
      occurredOn: p.receivedOn,
      amount: amountOf(paymentShareNet(p)),
      label: paymentShareLabel(p),
    })),
    ...expenses.map((e): SettlementExcludedItemDto => ({
      referenceType: "expense_owner_share",
      referenceId: e.id,
      occurredOn: e.incurredOn,
      amount: -amountOf(e.amount),
      label: expenseShareLabel(e),
    })),
  ];
}

export function warningsOf(row: SettlementRow): SettlementWarningCode[] {
  return [
    ...(row.ownerHasEmail ? [] : (["owner_without_email"] as const)),
    ...(row.ownerHasCbu ? [] : (["owner_without_cbu"] as const)),
  ];
}

export function toDetailDto(
  row: SettlementRow,
  lines: readonly SettlementLineRow[],
  excludedItems: readonly SettlementExcludedItemDto[],
): SettlementDetailDto {
  return {
    ...toSummaryDto(row),
    totals: {
      grossAmount: amountOf(row.grossAmount),
      lateFeeAmount: amountOf(row.lateFeeAmount),
      feeAmount: amountOf(row.feeAmount),
      expenseAmount: amountOf(row.expenseAmount),
      carryoverAmount: amountOf(row.carryoverAmount),
      netAmount: amountOf(row.netAmount),
    },
    lines: lines.map(toLineDto),
    excludedItems: [...excludedItems],
    warnings: warningsOf(row),
    paidCashAccount:
      row.paidCashAccountId !== null && row.paidCashAccountName !== null
        ? { id: row.paidCashAccountId, name: row.paidCashAccountName }
        : null,
    paymentReference: row.paymentReference,
    hasPdf: row.documentId !== null,
    carriedInto: row.carriedIntoSettlementId
      ? { id: row.carriedIntoSettlementId, number: row.carriedIntoNumber }
      : null,
    voidedAt: row.voidedAt ? row.voidedAt.toISOString() : null,
  };
}

export function toPendingPaymentDto(
  item: PendingPaymentShareRow,
  cutoffDate: string,
): PendingPaymentShareDto {
  return {
    id: item.id,
    kind: item.kind,
    contract: { id: item.contractId, number: item.contractNumber },
    property: { id: item.propertyId, address: item.propertyAddress },
    receivedOn: item.receivedOn,
    grossAmount: amountOf(item.grossAmount),
    lateFeeAmount: amountOf(item.lateFeeAmount),
    feeAmount: amountOf(item.feeAmount),
    netAmount: amountOf(paymentShareNet(item)),
    withinCutoff: item.receivedOn <= cutoffDate,
  };
}

export function toPendingExpenseDto(
  item: PendingExpenseShareRow,
  cutoffDate: string,
): PendingExpenseShareDto {
  return {
    id: item.id,
    expenseId: item.expenseId,
    description: item.description,
    incurredOn: item.incurredOn,
    property:
      item.propertyId !== null && item.propertyAddress !== null
        ? { id: item.propertyId, address: item.propertyAddress }
        : null,
    amount: amountOf(item.amount),
    withinCutoff: item.incurredOn <= cutoffDate,
  };
}

export function toPendingCarryoverDto(item: {
  settlementId: string;
  number: number | null;
  netAmount: bigint;
}): PendingCarryoverDto {
  return {
    settlementId: item.settlementId,
    number: item.number,
    amount: amountOf(item.netAmount),
  };
}

export type { OwnerPendingDto };

/** Nombre del PDF de la version vigente y de la anulada (el nombre distingue los dos `Document`). */
export function settlementFileName(number: number, voided: boolean): string {
  const base = settlementPdfFileName(number);
  return voided ? base.replace(/\.pdf$/, "-anulada.pdf") : base;
}
