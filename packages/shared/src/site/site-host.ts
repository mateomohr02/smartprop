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

/** Sufijo de los sitios de demo de SmartBusiness (D44 punto 3): `<slug>.demo.smartbusiness.ar`. */
export const DEMO_SITES_DOMAIN_SUFFIX = "demo.smartbusiness.ar";

const DEMO_LABEL_REGEX = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * `true` si el host es un sitio de demo (`<slug>.demo.smartbusiness.ar`, D44): lleva `noindex`. Ignora el
 * puerto y las mayúsculas; el sufijo se compara con el punto, así que `xdemo.smartbusiness.ar`, el dominio
 * `demo.smartbusiness.ar` solo o `demo.smartbusiness.ar.evil.com` no cuentan.
 */
export function isDemoSiteHost(host: string): boolean {
  const name = host
    .trim()
    .toLowerCase()
    .replace(/:\d{1,5}$/, "");
  const dotSuffix = `.${DEMO_SITES_DOMAIN_SUFFIX}`;
  if (!name.endsWith(dotSuffix)) return false;
  return DEMO_LABEL_REGEX.test(name.slice(0, -dotSuffix.length));
}
