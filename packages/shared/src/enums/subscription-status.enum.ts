import { z } from "zod";

export const SUBSCRIPTION_STATUSES = ["active", "past_due", "canceled"] as const;
export const SubscriptionStatusSchema = z.enum(
  SUBSCRIPTION_STATUSES,
  "El estado de la suscripción no es válido",
);
export type SubscriptionStatus = z.infer<typeof SubscriptionStatusSchema>;
