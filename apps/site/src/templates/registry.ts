import type { SiteTemplate } from "@smartprop/shared/enums";
import { resolveSiteTemplate } from "@smartprop/shared/site";
import type { TemplateViews } from "./types";

/**
 * Registro de variantes de plantilla (D44). Cada variante se carga con `import()` dinamico: un sitio solo descarga el
 * codigo, el CSS y las fuentes de SU variante (Lighthouse y Core Web Vitals: las otras dos no viajan). El tipo
 * `Record<SiteTemplate, ...>` obliga a que cada valor de `SITE_TEMPLATES` (packages/shared) tenga su cargador: si
 * `shared` suma una variante y aca falta, no compila.
 *
 * El dato `TenantSite.template` (lo fija el superadmin) elige la variante; no hay codigo por cliente.
 */
const LOADERS: Record<SiteTemplate, () => Promise<TemplateViews>> = {
  classic: async () => (await import("./classic")).classicTemplate,
  editorial: async () => (await import("./editorial")).editorialTemplate,
  essential: async () => (await import("./essential")).essentialTemplate,
};

/** Carga la variante pedida. */
export function loadTemplate(id: SiteTemplate): Promise<TemplateViews> {
  return LOADERS[id]();
}

/**
 * Variante de un sitio: `site.template` o `classic` si falta (configs anteriores a D44, `resolveSiteTemplate`).
 * Acepta el `PublicSiteDto` o cualquier objeto con `template` opcional.
 */
export function getTemplate(site: { template?: SiteTemplate | undefined }): Promise<TemplateViews> {
  return loadTemplate(resolveSiteTemplate(site));
}
