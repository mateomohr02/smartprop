import { z } from "zod";

/** Lado de un movimiento del libro. Un movimiento nunca es negativo: la reversa invierte el lado. */
export const LEDGER_DIRECTIONS = ["debit", "credit"] as const;
export const LedgerDirectionSchema = z.enum(
  LEDGER_DIRECTIONS,
  "El lado del movimiento no es válido",
);
export type LedgerDirection = z.infer<typeof LedgerDirectionSchema>;
