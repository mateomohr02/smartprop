import { z } from "zod";

/** Tipo de una cuenta del libro (modelo-datos §8.3.1). El prefijo del código lo fija: 1 activo ... 5 gasto. */
export const LEDGER_ACCOUNT_TYPES = ["asset", "liability", "income", "expense", "equity"] as const;
export const LedgerAccountTypeSchema = z.enum(
  LEDGER_ACCOUNT_TYPES,
  "El tipo de cuenta no es válido",
);
export type LedgerAccountType = z.infer<typeof LedgerAccountTypeSchema>;
