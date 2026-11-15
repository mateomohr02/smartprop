import { z } from "zod";

/**
 * Estado del dominio de email de un tenant (D17, RT-09): `verified` solo cuando el proveedor confirmó el DKIM y el
 * SPF del dominio de la inmobiliaria. Mientras sea `unverified`, los emails de leads salen del dominio de respaldo
 * de SmartProp con el nombre de la inmobiliaria (L03).
 */
export const EMAIL_DOMAIN_STATUSES = ["unverified", "verified"] as const;
export const EmailDomainStatusSchema = z.enum(
  EMAIL_DOMAIN_STATUSES,
  "El estado del dominio de email no es válido",
);
export type EmailDomainStatus = z.infer<typeof EmailDomainStatusSchema>;
