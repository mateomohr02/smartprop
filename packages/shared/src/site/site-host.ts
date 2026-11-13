import { z } from "zod";

/**
 * Dominio propio de un tenant (`Tenant.domain`, canónico: con o sin `www`, el que el 301 del sitio impone).
 * Solo un nombre DNS en minúsculas: sin esquema, puerto, ruta, usuario ni IP literal. Es la misma regla que
 * aplica el cliente de revalidación de la API (`isValidSiteHost`): una sola definición.
 */
export const SITE_HOST_REGEX = /^(?=.{4,253}$)(?!-)([a-z0-9-]{1,63}(?<!-)\.)+[a-z]{2,63}$/;

export const SiteHostSchema = z
  .string("El dominio es obligatorio")
  .regex(SITE_HOST_REGEX, "El dominio no es válido (ej. inmobiliariamohr.com.ar)");
export type SiteHost = z.infer<typeof SiteHostSchema>;

/** Origen canónico (`https://<dominio>`): base de `metadataBase`, canónicos, sitemap y robots (D1.2). */
export function canonicalOrigin(host: SiteHost): string {
  return `https://${host}`;
}
