import { z } from "zod";

/** Motivo de una reversa. Sin texto libre: podría contener datos personales (modelo-datos §8.3.1). */
export const REVERSAL_REASON_CODES = [
  "wrong_amount",
  "wrong_account",
  "wrong_contract",
  "duplicate",
  "entered_in_error",
  "other",
] as const;
export const ReversalReasonCodeSchema = z.enum(
  REVERSAL_REASON_CODES,
  "El motivo de la reversa no es válido",
);
export type ReversalReasonCode = z.infer<typeof ReversalReasonCodeSchema>;
