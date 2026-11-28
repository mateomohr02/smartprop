import { z } from "zod";

/**
 * Clase de traspaso entre cajas (`CashTransfer.kind`, modelo-datos §8.3.1): `deposit` (efectivo → banco, misma
 * custodia), `between_accounts` (misma custodia y moneda) y `own_funds_withdrawal` (terceros → propio: asiento E).
 */
export const CASH_TRANSFER_KINDS = ["deposit", "between_accounts", "own_funds_withdrawal"] as const;
export const CashTransferKindSchema = z.enum(
  CASH_TRANSFER_KINDS,
  "La clase de traspaso no es válida",
);
export type CashTransferKind = z.infer<typeof CashTransferKindSchema>;

/** Estado de un traspaso (`CashTransfer.status`): `posted → reversed`. */
export const CASH_TRANSFER_STATUSES = ["posted", "reversed"] as const;
export const CashTransferStatusSchema = z.enum(
  CASH_TRANSFER_STATUSES,
  "El estado del traspaso no es válido",
);
export type CashTransferStatus = z.infer<typeof CashTransferStatusSchema>;
