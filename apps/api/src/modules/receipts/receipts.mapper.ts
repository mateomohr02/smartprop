import { formatReceiptNumber, type ReceiptDto } from "@smartprop/shared";
import type {
  ReceiptAllocationRow,
  ReceiptRow,
} from "../../db/repositories/management/receipts.repository.js";

/**
 * Filas -> `ReceiptDto` (lista blanca de campos: sin `tenantId`, sin la clave del objeto ni el id del documento). El recibo es para el
 * inquilino: ni honorarios ni partes por propietario (D48 O-46).
 */
export function toReceiptDto(
  row: ReceiptRow,
  allocations: readonly ReceiptAllocationRow[],
): ReceiptDto {
  return {
    id: row.id,
    paymentId: row.paymentId,
    pointOfSale: row.pointOfSale,
    number: row.number,
    label: formatReceiptNumber(row.pointOfSale, row.number),
    issuedOn: row.issuedOn,
    voidedAt: row.voidedAt ? row.voidedAt.toISOString() : null,
    hasDocument: row.documentId !== null,
    contractNumber: row.contractNumber,
    property: { id: row.propertyId, address: row.propertyAddress },
    lessee: { id: row.lesseeId, name: row.lesseeName },
    currency: row.currency,
    amount: row.amount,
    principalAmount: row.principalAmount,
    lateFeeAmount: row.lateFeeAmount,
    receivedOn: row.receivedOn,
    method: row.method,
    reference: row.reference,
    allocations: allocations.map((allocation) => ({
      id: allocation.id,
      installmentId: allocation.installmentId,
      periodMonth: allocation.periodMonth,
      installmentLineId: allocation.installmentLineId,
      lineKind: allocation.lineKind,
      kind: allocation.kind,
      amount: allocation.amount,
    })),
  };
}

/** Nombre del PDF (el de la descarga y el del `Document`): sin datos personales. La version anulada lleva `-anulado`. */
export function receiptPdfFileName(
  row: Pick<ReceiptRow, "pointOfSale" | "number">,
  voided: boolean,
): string {
  const point = String(row.pointOfSale).padStart(4, "0");
  const number = String(row.number).padStart(8, "0");
  return `recibo-${point}-${number}${voided ? "-anulado" : ""}.pdf`;
}
