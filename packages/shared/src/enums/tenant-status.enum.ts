import { z } from "zod";

/** Ciclo de vida de un tenant (L11). Lo cambia solo el job de suscripciones o el superadmin. */
export const TENANT_STATUSES = [
  "provisioning",
  "active",
  "past_due",
  "blocked",
  "site_suspended",
  "canceled",
  "purged",
] as const;
export const TenantStatusSchema = z.enum(
  TENANT_STATUSES,
  "El estado de la inmobiliaria no es válido",
);
export type TenantStatus = z.infer<typeof TenantStatusSchema>;
