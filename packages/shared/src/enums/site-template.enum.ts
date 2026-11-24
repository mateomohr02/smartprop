import { z } from "zod";

/**
 * Variante visual del sitio de una inmobiliaria (`TenantSite.template`, D44 punto 1). Solo cambia el diseño:
 * mismas secciones, datos, endpoints, métricas, filtros, i18n y SEO. El código de cada variante vive en
 * `apps/site` y lo elige este dato (sin forks por cliente). La fija el superadmin; el tenant no la cambia.
 *  - `classic`: la plantilla de D36 (valor por defecto).
 *  - `editorial`, `essential`: variantes nuevas de D44.
 * Texto + `CHECK` en la base de datos (lo hace el backend).
 */
export const SITE_TEMPLATES = ["classic", "editorial", "essential"] as const;
export const SiteTemplateSchema = z.enum(SITE_TEMPLATES, "La plantilla del sitio no es válida");
export type SiteTemplate = z.infer<typeof SiteTemplateSchema>;

/** Plantilla cuando `TenantSite.template` falta (expand, D4): la de D36. */
export const DEFAULT_SITE_TEMPLATE: SiteTemplate = "classic";
