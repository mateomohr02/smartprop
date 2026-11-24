import { z } from "zod";

/**
 * Estado de un pago único (`Charge.status`, D43.1). `pending` incluye los pagos «en acreditación» (medios offline
 * o `in_process`, D43.6): solo pasa a `paid` cuando la API consulta el pago aprobado. `waived` = bonificado por el
 * superadmin (solo configuración). `paid`, `expired`, `canceled` y `waived` son finales.
 */
export const CHARGE_STATUSES = ["pending", "paid", "expired", "canceled", "waived"] as const;
export const ChargeStatusSchema = z.enum(CHARGE_STATUSES, "El estado del cobro no es válido");
export type ChargeStatus = z.infer<typeof ChargeStatusSchema>;
