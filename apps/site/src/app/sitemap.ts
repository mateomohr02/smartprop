import { buildHreflangAlternates, type Locale } from "@smartprop/shared/site";
import type { MetadataRoute } from "next";
import { getPublicEnv } from "@/config/env";
import { localizedPath } from "@/i18n/routing";
import { getPublicSite } from "@/lib/api/public";
import { getSitemap } from "@/lib/api/public-listings";
import { blogPath, postPath } from "@/lib/routes/blog-routes";
import { detailPath, legalPath, listingsPath } from "@/lib/routes/site-routes";

/**
 * `sitemap.xml` por deploy (D1.2). Dinamico: el build no consulta la API (los datos son del tenant). Las lecturas
 * salen de `cachedApiCall` (tags `tenant:<id>:sitemap` y `:site`), asi que el mismo webhook que regenera las paginas
 * lo actualiza y pedirlo no llama a la API cada vez. Incluye las paginas fijas por idioma y las publicaciones
 * `published` con traduccion publica; las pausadas y cerradas NO figuran (la API no las devuelve). Cada version de
 * idioma es una entrada con TODAS las alternativas (`hreflang`: `es-AR`, `pt-BR`, `en` y `x-default` hacia el idioma
 * principal).
 */
export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // Sitio de demo (D44): no se ofrece nada a los buscadores (`robots.txt` tampoco lo anuncia).
  if (getPublicEnv().isDemoSite) return [];
  const [data, site] = await Promise.all([getSitemap(), getPublicSite()]);
  const base = getPublicEnv().NEXT_PUBLIC_SITE_URL;
  const abs = (path: string) => `${base}${path}`;
  const def = data.locales.default;
  const enabled = data.locales.enabled;
  const entries: MetadataRoute.Sitemap = [];

  /** Una entrada por version de idioma, cada una con todas las alternativas (solo si hay mas de un idioma). */
  const addPage = (
    versions: ReadonlyArray<{ locale: Locale; path: string }>,
    lastModified: Date,
  ): void => {
    const languages: Record<string, string> = {};
    if (versions.length > 1) {
      for (const alt of buildHreflangAlternates(
        versions.map((v) => ({ locale: v.locale, slug: v.path })),
        def,
      )) {
        languages[alt.hreflang] = abs(alt.slug);
      }
    }
    for (const version of versions) {
      entries.push({
        url: abs(version.path),
        lastModified,
        ...(Object.keys(languages).length > 0 ? { alternates: { languages } } : {}),
      });
    }
  };

  const siteUpdated = new Date(data.siteUpdatedAt);
  const fixed = (path: (locale: Locale) => string): void =>
    addPage(
      enabled.map((locale) => ({ locale, path: path(locale) })),
      siteUpdated,
    );
  fixed((locale) => localizedPath("/", locale, def));
  fixed((locale) => listingsPath(locale, def));
  // El blog solo figura con la feature `blog` (la API tampoco manda `posts` sin ella).
  if (site.capabilities.blog) fixed((locale) => blogPath(locale, def));
  fixed((locale) => legalPath("terms", locale, def));
  fixed((locale) => legalPath("privacy", locale, def));
  if (site.legal.cookies) fixed((locale) => legalPath("cookies", locale, def));

  for (const listing of data.listings) {
    addPage(
      listing.alternates.map((alternate) => ({
        locale: alternate.locale,
        path: detailPath(listing.operation, alternate.slug, alternate.locale, def),
      })),
      new Date(listing.updatedAt),
    );
  }

  // Notas del blog: solo publicadas, con una entrada por idioma con traduccion aprobada (hreflang solo de esos).
  if (site.capabilities.blog) {
    for (const post of data.posts ?? []) {
      addPage(
        post.alternates.map((alternate) => ({
          locale: alternate.locale,
          path: postPath(alternate.slug, alternate.locale, def),
        })),
        new Date(post.updatedAt),
      );
    }
  }
  return entries;
}
