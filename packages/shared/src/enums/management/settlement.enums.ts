import { z } from "zod";

/**
 * Estado de la liquidación a un propietario (`OwnerSettlement.status`, L18): `draft → issued → paid`; `void` desde
 * `draft` o `issued`; una `paid` vuelve a `issued` solo por la reversa del pago (solo `owner`).
 */
export const SETTLEMENT_STATUSES = ["draft", "issued", "paid", "void"] as const;
export const SettlementStatusSchema = z.enum(
  SETTLEMENT_STATUSES,
  "El estado de la liquidación no es válido",
);
export type SettlementStatus = z.infer<typeof SettlementStatusSchema>;

/**
 * Tipo de una línea de la liquidación (`SettlementLine.kind`). Todas llevan el importe **con signo**, tal como
 * suma al neto: `collection`, `late_fee` (del propietario) y `reversal` (parte negativa de un cobro revertido ya
 * liquidado, L22-07); `fee` y `expense` en negativo; `carryover` en negativo (lo que el propietario le debe a la
 * inmobiliaria de una liquidación anterior).
 */
export const SETTLEMENT_LINE_KINDS = [
  "collection",
  "late_fee",
  "fee",
  "expense",
  "carryover",
  "reversal",
] as const;
export const SettlementLineKindSchema = z.enum(
  SETTLEMENT_LINE_KINDS,
  "El tipo de línea de la liquidación no es válido",
);
export type SettlementLineKind = z.infer<typeof SettlementLineKindSchema>;

/** Qué origina una línea (`SettlementLine.referenceType`). El arrastre referencia a la liquidación anterior. */
export const SETTLEMENT_LINE_REFERENCE_TYPES = [
  "payment_owner_share",
  "expense_owner_share",
  "owner_settlement",
] as const;
export const SettlementLineReferenceTypeSchema = z.enum(
  SETTLEMENT_LINE_REFERENCE_TYPES,
  "El origen de la línea no es válido",
);
export type SettlementLineReferenceType = z.infer<typeof SettlementLineReferenceTypeSchema>;

/** Ítems que se pueden excluir de un borrador: el arrastre nunca se excluye (es una deuda del propietario). */
export const SETTLEMENT_EXCLUDABLE_REFERENCE_TYPES = [
  "payment_owner_share",
  "expense_owner_share",
] as const satisfies readonly (typeof SETTLEMENT_LINE_REFERENCE_TYPES)[number][];
export const SettlementExcludableReferenceTypeSchema = z.enum(
  SETTLEMENT_EXCLUDABLE_REFERENCE_TYPES,
  "El ítem no se puede excluir",
);
export type SettlementExcludableReferenceType = z.infer<
  typeof SettlementExcludableReferenceTypeSchema
>;

/**
 * Advertencias de una liquidación en pantalla (arquitectura «Gestión»); no impiden emitirla.
 * `owner_without_email`: no habrá envío y el PDF se entrega a mano (L18-11). `owner_without_cbu`: el pago se
 * hace por otro medio.
 */
export const SETTLEMENT_WARNING_CODES = ["owner_without_email", "owner_without_cbu"] as const;
export const SettlementWarningCodeSchema = z.enum(
  SETTLEMENT_WARNING_CODES,
  "La advertencia no es válida",
);
export type SettlementWarningCode = z.infer<typeof SettlementWarningCodeSchema>;
