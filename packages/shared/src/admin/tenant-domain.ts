import { z } from "zod";
import { SiteHostSchema } from "../site/site-host.js";

/**
 * `Tenant.domain` al dar de alta o editar una inmobiliaria desde el backoffice (D1.5: el dominio propio es
 * OBLIGATORIO, no hay despliegue de producción sin él). Se apoya en `SiteHostSchema` (una sola definición del
 * formato: nombre DNS en minúsculas, sin esquema, puerto, ruta, usuario ni IP) y agrega lo que solo aplica a un
 * dominio de CLIENTE:
 *  - no puede ser el dominio de la plataforma ni un `*.vercel.app` (el 301 de D1.5 va DESDE vercel.app HACIA el
 *    dominio propio: un tenant con dominio vercel.app no tiene dominio propio);
 *  - no puede terminar en un TLD interno o reservado (`.local`, `.internal`, `.localhost`...): cierra la puerta
 *    al SSRF ciego del cliente de revalidación (deuda de M3 registrada en `estado.md`).
 * `.test` NO se rechaza a propósito: los E2E con fakes usan hosts `*.test`.
 *
 * La UNICIDAD la garantiza la base (índice único sobre `domainUniquenessKey`); acá solo se define la clave.
 */

/** Dominios que un cliente no puede reclamar (el propio y los de la infraestructura). */
export const FORBIDDEN_TENANT_DOMAIN_SUFFIXES = ["smartbusiness.ar", "vercel.app"] as const;

/** TLD internos o reservados (RFC 2606 / 6761 / 6762) que nunca son un dominio público de cliente. */
export const FORBIDDEN_TENANT_DOMAIN_TLDS = [
  "local",
  "internal",
  "localhost",
  "localdomain",
  "invalid",
  "example",
  "onion",
] as const;

export function isForbiddenTenantDomain(host: string): boolean {
  const lower = host.toLowerCase();
  if (
    FORBIDDEN_TENANT_DOMAIN_SUFFIXES.some(
      (suffix) => lower === suffix || lower.endsWith(`.${suffix}`),
    )
  ) {
    return true;
  }
  const tld = lower.slice(lower.lastIndexOf(".") + 1);
  return (FORBIDDEN_TENANT_DOMAIN_TLDS as readonly string[]).includes(tld);
}

export const TenantDomainSchema = z
  .string("El dominio es obligatorio")
  .trim()
  .toLowerCase()
  .pipe(SiteHostSchema)
  .refine((host) => !isForbiddenTenantDomain(host), {
    error: "Ese dominio no se puede usar: ingresá el dominio propio de la inmobiliaria",
  });
export type TenantDomain = z.infer<typeof TenantDomainSchema>;

/**
 * Clave de unicidad de `Tenant.domain`: el mismo sitio con o sin `www` es UN dominio (el canónico lo impone el
 * 301 del sitio). La base debe tener un índice único sobre esta clave; un choque responde 409 `CONFLICT` con el
 * error de campo `{ field: "domain", code: "DOMAIN_TAKEN" }`.
 */
export function domainUniquenessKey(host: string): string {
  const lower = host.trim().toLowerCase();
  return lower.startsWith("www.") ? lower.slice(4) : lower;
}

/** Dominio "base" (sin `www.`) sobre el que se evalúa si una dirección de email pertenece al tenant. */
export function tenantEmailBaseDomain(host: string): string {
  return domainUniquenessKey(host);
}

/** Código de error de campo del 409 por dominio repetido. */
export const DOMAIN_TAKEN_CODE = "DOMAIN_TAKEN";
