import { z } from "zod";
import { SiteTemplateSchema } from "../../enums/site-template.enum.js";
import { hasFeature, type FeatureSet } from "../features.js";
import { SiteLocalesSchema, effectiveLocales } from "../locale.js";
import { PublicSectionSchema, visibleSections } from "../sections.schema.js";
import { SiteHostSchema } from "../site-host.js";
import { ThemeSchema } from "../theme.schema.js";
import {
  SiteBrandSchema,
  SiteContactSchema,
  SiteLegalSchema,
  SiteTrackingSchema,
  resolveSiteTemplate,
  type TenantSite,
} from "../tenant-site.schema.js";

/**
 * `GET /public/site` (cache tag `tenant:<id>:site`): la configuración PUBLICADA del sitio, lista para
 * renderizar. Es una lista blanca construida con `toPublicSiteDto`: no lleva `tenantId`, `draftConfig`,
 * secretos, plan, features ni emails que reciben leads. Solo trae las secciones VISIBLES (plan habilita Y
 * tenant activa) y los idiomas EFECTIVOS (sin la feature `i18n`, solo el principal).
 */
export const PublicSiteDtoSchema = z.object({
  /** `TenantSite.publishedVersion`: permite comprobar qué versión sirve el sitio (FUN-06). */
  version: z.number().int().min(1),
  /** `Tenant.domain`: base de canónicos, `metadataBase`, sitemap y robots. */
  canonicalHost: SiteHostSchema,
  brand: SiteBrandSchema,
  /**
   * D44: variante visual. Opcional (expand, D4): un sitio nuevo contra una API anterior no la recibe y usa
   * `classic`. La API nueva siempre la envía resuelta.
   */
  template: SiteTemplateSchema.optional(),
  /** Datos legales del tenant que el pie del sitio muestra (viven en `Tenant`, no en `TenantSite`). */
  broker: z.object({
    legalName: z.string().nullable(),
    licenseNumber: z.string().nullable(),
  }),
  locales: SiteLocalesSchema,
  theme: ThemeSchema,
  contact: SiteContactSchema,
  /** Si trae algún id, el sitio muestra el banner de cookies y no carga esos scripts hasta aceptar (RT-07). */
  tracking: SiteTrackingSchema,
  /** Lo que el sitio necesita saber del plan sin conocerlo: hoy, si muestra el enlace al blog. */
  capabilities: z.object({ blog: z.boolean() }),
  sections: z.array(PublicSectionSchema),
  legal: SiteLegalSchema,
});
export type PublicSiteDto = z.infer<typeof PublicSiteDtoSchema>;

export interface PublicSiteContext {
  version: number;
  /** `Tenant.domain`. */
  canonicalHost: string;
  /** Features habilitadas del tenant (`featuresSnapshot` + add-ons). */
  features: FeatureSet;
  legalName?: string | null;
  brokerLicense?: string | null;
}

/**
 * Proyección `publishedConfig` + datos del tenant → `PublicSiteDto`. Función pura: aplica D1.1 (visible =
 * plan habilita Y tenant activa), recorta los idiomas a los habilitados por el plan y valida el resultado
 * con el schema público (lo no declarado se descarta).
 */
export function toPublicSiteDto(site: TenantSite, ctx: PublicSiteContext): PublicSiteDto {
  const hasBlog = hasFeature(ctx.features, "blog");
  return PublicSiteDtoSchema.parse({
    version: ctx.version,
    canonicalHost: ctx.canonicalHost,
    brand: site.brand,
    template: resolveSiteTemplate(site),
    broker: { legalName: ctx.legalName ?? null, licenseNumber: ctx.brokerLicense ?? null },
    locales: effectiveLocales(site.locales, ctx.features),
    theme: site.theme,
    contact: site.contact,
    tracking: site.tracking,
    capabilities: { blog: hasBlog },
    sections: visibleSections(site.sections, ctx.features),
    legal: site.legal,
  });
}
