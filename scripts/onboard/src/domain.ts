import { tenantEmailBaseDomain } from "@smartprop/shared";

/** Dominio base del email de un tenant (D17: el remitente sale del dominio de la inmobiliaria). */
export function emailBaseDomain(host: string): string {
  return tenantEmailBaseDomain(host);
}
