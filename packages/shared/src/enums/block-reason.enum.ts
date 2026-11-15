import { z } from "zod";

/**
 * Motivo por el que un tenant tiene el panel bloqueado (H1 de D21: ve la pantalla de pago dentro de `/panel`).
 *  - `payment_overdue`: falta de pago (L11: `blocked`, `site_suspended`).
 *  - `subscription_canceled`: suscripción dada de baja (`canceled`).
 *  - `admin_action`: lo decidió el superadmin.
 */
export const BLOCK_REASONS = ["payment_overdue", "subscription_canceled", "admin_action"] as const;
export const BlockReasonSchema = z.enum(BLOCK_REASONS, "El motivo de bloqueo no es válido");
export type BlockReason = z.infer<typeof BlockReasonSchema>;
