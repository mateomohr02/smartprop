import { z } from "zod";

/**
 * Eventos que mueven el ciclo de vida del tenant (L11). Los de plazo los dispara el job diario con el reloj
 * inyectado; `payment_registered` y `recontracted` los dispara un pago confirmado contra la API de MP.
 * Un pago rechazado NO es un evento: no cambia ningún estado (SEC-03).
 */
export const SUBSCRIPTION_LIFECYCLE_EVENTS = [
  "onboarding_completed",
  "payment_overdue",
  "payment_registered",
  "panel_block_due",
  "site_suspension_due",
  "cancellation_due",
  "purge_due",
  "recontracted",
] as const;
export const SubscriptionLifecycleEventSchema = z.enum(
  SUBSCRIPTION_LIFECYCLE_EVENTS,
  "El evento del ciclo de suscripción no es válido",
);
export type SubscriptionLifecycleEvent = z.infer<typeof SubscriptionLifecycleEventSchema>;
