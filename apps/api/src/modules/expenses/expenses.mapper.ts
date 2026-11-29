import type { ExpenseDto, ExpenseReimbursementDto, ExpenseSummaryDto } from "@smartprop/shared";
import type {
  ExpenseReimbursementRow,
  ExpenseRow,
  ExpenseShareRow,
} from "../../db/repositories/management/expenses.repository.js";

/**
 * Filas -> DTOs de gastos (lista blanca de campos: sin `tenantId`, sin ids de asientos, sin la clave de idempotencia ni el
 * `requestHash`). Los montos salen como `number`: la gestion los acota a `MAX_MANAGEMENT_AMOUNT`, que cabe en un entero seguro.
 */

export function toExpenseSummaryDto(row: ExpenseRow): ExpenseSummaryDto {
  return {
    id: row.id,
    chargedTo: row.chargedTo,
    category: row.category,
    description: row.description,
    amount: Number(row.amount),
    currency: row.currency,
    incurredOn: row.incurredOn,
    status: row.status,
    property:
      row.propertyId !== null && row.propertyAddress !== null
        ? { id: row.propertyId, address: row.propertyAddress }
        : null,
    contract:
      row.contractId !== null && row.contractNumber !== null
        ? { id: row.contractId, number: row.contractNumber }
        : null,
    supplier:
      row.supplierId !== null && row.supplierName !== null
        ? { id: row.supplierId, name: row.supplierName }
        : null,
    paidOn: row.paidOn,
    createdAt: row.createdAt.toISOString(),
  };
}

function toReimbursementDto(row: ExpenseReimbursementRow): ExpenseReimbursementDto {
  return { templateId: row.templateId, periodMonth: row.periodMonth, amount: Number(row.amount) };
}

export function toExpenseDto(input: {
  row: ExpenseRow;
  shares: readonly ExpenseShareRow[];
  reimbursement: ExpenseReimbursementRow | null;
}): ExpenseDto {
  const { row } = input;
  return {
    ...toExpenseSummaryDto(row),
    paidCashAccount:
      row.paidCashAccountId !== null && row.paidCashAccountName !== null
        ? { id: row.paidCashAccountId, name: row.paidCashAccountName }
        : null,
    shares: input.shares.map((share) => ({
      id: share.id,
      owner: { id: share.ownerPersonId, name: share.ownerName },
      amount: Number(share.amount),
      settlementId: share.settlementId,
      voidedAt: share.voidedAt === null ? null : share.voidedAt.toISOString(),
    })),
    // Un gasto anulado ya no se reintegra: el cargo no se cobra (la generacion de cuotas lo saltea).
    reimbursement:
      input.reimbursement !== null && row.chargedTo === "lessee" && row.status !== "void"
        ? toReimbursementDto(input.reimbursement)
        : null,
    voidedAt: row.voidedAt === null ? null : row.voidedAt.toISOString(),
  };
}
