import {
  formatReceiptNumber,
  type LeasePaymentDto,
  type LeasePaymentSummaryDto,
  type PaymentAllocationDto,
  type PaymentOwnerShareDto,
  type ReceiptRefDto,
} from "@smartprop/shared";
import type {
  AllocationDetailRow,
  OwnerShareRow,
  PaymentRow,
} from "../../db/repositories/management/payments.repository.js";

/**
 * Filas -> DTOs de cobros (lista blanca de campos: sin `tenantId`, sin ids de asientos, sin la clave de idempotencia ni el
 * `requestHash`). Los montos salen como `number`: la gestion los acota a `MAX_MANAGEMENT_AMOUNT`, que cabe en un entero seguro.
 */

function receiptRef(row: PaymentRow): ReceiptRefDto | null {
  if (row.receiptId === null || row.receiptPointOfSale === null || row.receiptNumber === null) {
    return null;
  }
  return {
    id: row.receiptId,
    pointOfSale: row.receiptPointOfSale,
    number: row.receiptNumber,
    label: formatReceiptNumber(row.receiptPointOfSale, row.receiptNumber),
    isVoided: row.receiptVoidedAt !== null,
  };
}

export function toPaymentSummaryDto(row: PaymentRow): LeasePaymentSummaryDto {
  return {
    id: row.id,
    contractId: row.contractId,
    contractNumber: row.contractNumber,
    property: { id: row.propertyId, address: row.propertyAddress },
    lessee: { id: row.lesseeId, name: row.lesseeName },
    cashAccountId: row.cashAccountId,
    cashAccountName: row.cashAccountName,
    currency: row.currency,
    amount: Number(row.amount),
    principalAmount: Number(row.principalAmount),
    lateFeeAmount: Number(row.lateFeeAmount),
    receivedOn: row.receivedOn,
    method: row.method,
    reference: row.reference,
    status: row.status,
    receipt: receiptRef(row),
    createdAt: row.createdAt.toISOString(),
  };
}

export function toAllocationDto(row: AllocationDetailRow): PaymentAllocationDto {
  return {
    id: row.id,
    installmentId: row.installmentId,
    periodMonth: row.periodMonth,
    installmentLineId: row.installmentLineId,
    lineKind: row.lineKind,
    kind: row.kind,
    amount: Number(row.amount),
  };
}

export function toOwnerShareDto(row: OwnerShareRow): PaymentOwnerShareDto {
  return {
    id: row.id,
    owner: { id: row.ownerPersonId, name: row.ownerName },
    kind: row.kind,
    grossAmount: Number(row.grossAmount),
    lateFeeAmount: Number(row.lateFeeAmount),
    feeAmount: Number(row.feeAmount),
    netAmount: Number(row.grossAmount + row.lateFeeAmount - row.feeAmount),
    settlementId: row.settlementId,
    voidedAt: row.voidedAt === null ? null : row.voidedAt.toISOString(),
  };
}

/**
 * Cobro completo. `ownerShares` va vacio para el rol `agent` (D48 O-46, minimo privilegio: los honorarios son informacion de la
 * inmobiliaria): el que llama decide con `includeOwnerShares`.
 */
export function toPaymentDto(input: {
  row: PaymentRow;
  allocations: readonly AllocationDetailRow[];
  ownerShares: readonly OwnerShareRow[];
  includeOwnerShares: boolean;
}): LeasePaymentDto {
  const { row } = input;
  return {
    ...toPaymentSummaryDto(row),
    lateFeeDestination: input.row.lateFeeDestination,
    allocations: input.allocations.map(toAllocationDto),
    ownerShares: input.includeOwnerShares ? input.ownerShares.map(toOwnerShareDto) : [],
    reversedAt: row.reversedAt === null ? null : row.reversedAt.toISOString(),
    reversalReasonCode: row.reversalReasonCode,
    reversalNote: row.reversalNote,
  };
}
