import { z } from "zod";

/** Entidad de negocio que originó un asiento (`LedgerTransaction.sourceType`). */
export const LEDGER_SOURCE_TYPES = [
  "installment",
  "lease_payment",
  "expense",
  "owner_settlement",
  "cash_transfer",
  "lease_contract",
  "import_job",
] as const;
export const LedgerSourceTypeSchema = z.enum(
  LEDGER_SOURCE_TYPES,
  "El origen del asiento no es válido",
);
export type LedgerSourceType = z.infer<typeof LedgerSourceTypeSchema>;
