import { z } from "zod";
import { ListingOperationSchema } from "../../enums/listing-operation.enum.js";
import { ListingSlugSchema } from "../../inventory/slug.js";
import { LocaleSchema, SiteLocalesSchema } from "../locale.js";

/**
 * `GET /public/sitemap` (cache tag `tenant:<id>:sitemap`): datos para `sitemap.ts`. Solo publicaciones
 * `published` con al menos una traducción pública (FUN-05: pausadas y cerradas no figuran; FUN-07: un
 * idioma sin traducción aprobada no figura). El sitio arma las URLs con su tabla de rutas y las
 * `alternates` con `buildHreflangAlternates` (agrega `x-default`).
 */
export const SitemapListingEntryDtoSchema = z.object({
  operation: ListingOperationSchema,
  /** `Listing.updatedAt` (D1.2: `lastModified = updatedAt`). */
  updatedAt: z.iso.datetime(),
  /** Un elemento por idioma público (incluido el principal, siempre presente). */
  alternates: z
    .array(z.object({ locale: LocaleSchema, slug: ListingSlugSchema }))
    .min(1)
    .refine(
      (list) => new Set(list.map((a) => a.locale)).size === list.length,
      "Hay idiomas repetidos",
    ),
});
export type SitemapListingEntryDto = z.infer<typeof SitemapListingEntryDtoSchema>;

export const SitemapDtoSchema = z.object({
  /** Idiomas efectivos del sitio (los que tienen páginas). */
  locales: SiteLocalesSchema,
  /** Cuándo cambió la configuración publicada: `lastModified` de las páginas estáticas. */
  siteUpdatedAt: z.iso.datetime(),
  listings: z.array(SitemapListingEntryDtoSchema),
});
export type SitemapDto = z.infer<typeof SitemapDtoSchema>;
