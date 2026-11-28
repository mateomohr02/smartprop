import {
  installmentDaysOverdue,
  isInstallmentOverdue,
  type InstallmentDetailDto,
  type InstallmentLineDto,
  type InstallmentSummaryDto,
} from "@smartprop/shared";
import type {
  InstallmentLineRow,
  InstallmentRow,
} from "../../db/repositories/management/installments.repository.js";

/**
 * Filas -> DTOs de cuotas (lista blanca de campos: sin `tenantId` ni ids de asientos). El total de un borrador es provisional y puede
 * ser negativo en la base (D48 O-37) y el DTO lo publica tal cual (con el motivo `negative_total`). En cualquier otro estado el DTO no
 * admite negativos: una cuota anulada que nunca se emitio puede conservar el total negativo de su borrador y se muestra como 0.
 */

const nonNegative = (value: number): number => Math.max(0, value);

export function toInstallmentSummaryDto(row: InstallmentRow, today: string): InstallmentSummaryDto {
  const asInstallment = { status: row.status, dueDate: row.dueDate };
  const total = row.status === "draft" ? row.totalAmount : nonNegative(row.totalAmount);
  return {
    id: row.id,
    contractId: row.contractId,
    contractNumber: row.contractNumber,
    property: { id: row.propertyId, address: row.propertyAddress },
    lessee: { id: row.lesseeId, name: row.lesseeName },
    periodMonth: row.periodMonth,
    dueDate: row.dueDate,
    status: row.status,
    reviewReason: row.status === "draft" ? row.reviewReason : null,
    currency: row.currency,
    totalAmount: total,
    paidAmount: row.paidAmount,
    balanceAmount: nonNegative(total - row.paidAmount),
    isOverdue: isInstallmentOverdue(asInstallment, today),
    daysOverdue: installmentDaysOverdue(asInstallment, today),
  };
}

export function toInstallmentLineDto(row: InstallmentLineRow): InstallmentLineDto {
  return {
    id: row.id,
    position: row.position,
    kind: row.kind,
    description: row.description,
    amount: row.amount,
    templateId: row.templateId,
    reimbursesExpenseId: row.reimbursesExpenseId,
  };
}

export function toInstallmentDetailDto(
  row: InstallmentRow,
  lines: readonly InstallmentLineRow[],
  today: string,
): InstallmentDetailDto {
  return {
    ...toInstallmentSummaryDto(row, today),
    lines: lines.map(toInstallmentLineDto),
    interestFromDate: row.interestFromDate,
    lateFeeUnpaid: row.lateFeeUnpaid,
    issuedAt: row.issuedAt === null ? null : row.issuedAt.toISOString(),
    voidedAt: row.voidedAt === null ? null : row.voidedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
