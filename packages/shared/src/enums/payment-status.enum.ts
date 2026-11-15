import { z } from "zod";

/**
 * Estado de un cobro (`Payment.status`), normalizado: SmartProp no copia los estados crudos de Mercado Pago
 * (ver `normalizeMercadoPagoPaymentStatus`). Solo `approved` registra un pago.
 */
export const PAYMENT_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "cancelled",
  "refunded",
  "charged_back",
] as const;
export const PaymentStatusSchema = z.enum(PAYMENT_STATUSES, "El estado del pago no es válido");
export type PaymentStatus = z.infer<typeof PaymentStatusSchema>;
