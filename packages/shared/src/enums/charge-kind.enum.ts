import { z } from "zod";

/**
 * Tipo de pago único (`Charge.kind`, D43.1): la configuración inicial (D14) o el prorrateo de un upgrade a mitad
 * de período. Una sola definición: texto + `CHECK` en la base.
 */
export const CHARGE_KINDS = ["setup", "proration"] as const;
export const ChargeKindSchema = z.enum(CHARGE_KINDS, "El tipo de cobro no es válido");
export type ChargeKind = z.infer<typeof ChargeKindSchema>;
