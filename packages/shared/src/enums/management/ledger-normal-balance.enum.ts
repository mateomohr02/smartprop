import { z } from "zod";
import { type LedgerAccountType } from "./ledger-account-type.enum.js";

/**
 * Saldo normal de una cuenta: el lado en el que el saldo crece. `debit` para activo y gasto; `credit` para
 * pasivo, ingreso y patrimonio (CHECK cruzado con `type`, modelo-datos §8.3.1).
 */
export const LEDGER_NORMAL_BALANCES = ["debit", "credit"] as const;
export const LedgerNormalBalanceSchema = z.enum(
  LEDGER_NORMAL_BALANCES,
  "El saldo normal no es válido",
);
export type LedgerNormalBalance = z.infer<typeof LedgerNormalBalanceSchema>;

export const NORMAL_BALANCE_BY_ACCOUNT_TYPE = {
  asset: "debit",
  expense: "debit",
  liability: "credit",
  income: "credit",
  equity: "credit",
} as const satisfies Record<LedgerAccountType, LedgerNormalBalance>;
