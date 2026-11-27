import { z } from "zod";

/** Qué clase de operación originó un asiento (modelo-datos §8.3.1). */
export const LEDGER_TRANSACTION_KINDS = [
  "installment_issue",
  "lease_payment",
  "expense_register",
  "expense_payment",
  "settlement_payment",
  "cash_transfer",
  "deposit_received",
  "deposit_returned",
  "opening_balance",
  "reversal",
] as const;
export const LedgerTransactionKindSchema = z.enum(
  LEDGER_TRANSACTION_KINDS,
  "El tipo de asiento no es válido",
);
export type LedgerTransactionKind = z.infer<typeof LedgerTransactionKindSchema>;
