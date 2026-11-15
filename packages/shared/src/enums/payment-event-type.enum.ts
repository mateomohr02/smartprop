import { z } from "zod";

/**
 * Tipos de notificación (webhook) de Mercado Pago que SmartProp procesa (F06). Cualquier otro `type` se
 * responde 200 sin hacer nada (no se reintenta) y no cambia estados. Una sola definición.
 *  - `payment`: un pago.
 *  - `subscription_authorized_payment`: un cobro recurrente de la suscripción.
 *  - `subscription_preapproval`: cambio de estado de la suscripción (autorizada, pausada, cancelada).
 */
export const PAYMENT_EVENT_TYPES = [
  "payment",
  "subscription_authorized_payment",
  "subscription_preapproval",
] as const;
export const PaymentEventTypeSchema = z.enum(
  PAYMENT_EVENT_TYPES,
  "El tipo de evento de pago no es válido",
);
export type PaymentEventType = z.infer<typeof PaymentEventTypeSchema>;
