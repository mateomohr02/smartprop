import { cashAccountLedgerCode, type CashAccountDto } from "@smartprop/shared";
import type { CashAccountRecord } from "../../db/repositories/management/cash.repository.js";

/** Lista blanca: sin `tenantId` ni el id de la cuenta del libro. El saldo lo da el libro. */
export function toCashAccountDto(row: CashAccountRecord, balance: number): CashAccountDto {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    custody: row.custody,
    currency: row.currency,
    bankName: row.bankName,
    accountLast4: row.accountLast4,
    isActive: row.isActive,
    ledgerAccountCode: cashAccountLedgerCode(row.kind, row.custody),
    balance,
    createdAt: row.createdAt.toISOString(),
  };
}
