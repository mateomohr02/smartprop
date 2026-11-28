import { z } from "zod";

/**
 * Estado de un ajuste de alquiler (`RentAdjustment.status`, modelo-datos §8.3.4):
 * `pending_index` (falta un valor de la ventana; **no se inventa**) → `proposed` (con vista previa) →
 * `applied` | `skipped`; `applied` → `reverted` solo si la cuota de ese período no se emitió (si se emitió, se
 * anula antes, L22). Las transiciones permitidas están en `ADJUSTMENT_STATUS_TRANSITIONS`.
 */
export const ADJUSTMENT_STATUSES = [
  "pending_index",
  "proposed",
  "applied",
  "skipped",
  "reverted",
] as const;
export const AdjustmentStatusSchema = z.enum(
  ADJUSTMENT_STATUSES,
  "El estado del ajuste no es válido",
);
export type AdjustmentStatus = z.infer<typeof AdjustmentStatusSchema>;

/** Cómo se fijó el monto nuevo: `index` (calculado con los niveles) o `manual` (lo fija el usuario con una nota). */
export const ADJUSTMENT_SOURCES = ["index", "manual"] as const;
export const AdjustmentSourceSchema = z.enum(
  ADJUSTMENT_SOURCES,
  "El origen del ajuste no es válido",
);
export type AdjustmentSource = z.infer<typeof AdjustmentSourceSchema>;

/** Motivo de omitir un ajuste (`RentAdjustment.skipReason`). */
export const ADJUSTMENT_SKIP_REASONS = [
  "agreed_no_adjustment",
  "contract_ending",
  "other",
] as const;
export const AdjustmentSkipReasonSchema = z.enum(
  ADJUSTMENT_SKIP_REASONS,
  "El motivo para omitir el ajuste no es válido",
);
export type AdjustmentSkipReason = z.infer<typeof AdjustmentSkipReasonSchema>;

/**
 * Qué pasó con el aviso al inquilino de un ajuste aplicado (solo lectura; L16-18 y L16-19): `queued` (se encoló
 * el email), `disabled` (el contrato no avisa) o `no_email` (el inquilino no tiene email). Se deduce al leer;
 * no es una columna.
 */
export const ADJUSTMENT_NOTICE_STATUSES = ["queued", "disabled", "no_email"] as const;
export const AdjustmentNoticeStatusSchema = z.enum(
  ADJUSTMENT_NOTICE_STATUSES,
  "El estado del aviso del ajuste no es válido",
);
export type AdjustmentNoticeStatus = z.infer<typeof AdjustmentNoticeStatusSchema>;
