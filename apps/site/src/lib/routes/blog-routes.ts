import { ListingSlugSchema } from "@smartprop/shared/inventory";
import type { Locale } from "@smartprop/shared/site";
import { localizedPath } from "@/i18n/routing";

/**
 * Rutas del blog (S5, M7-04): `/blog` y `/blog/<slug>` en el idioma principal; `/<locale>/blog...` en los
 * secundarios. El segmento `blog` es el mismo en todos los idiomas (la palabra es igual en es, pt y en); el slug de
 * la nota si es de cada idioma. Como la ruta de `app/[locale]/blog` es estatica, gana sobre `[segment]/[slug]`
 * (el detalle de una propiedad) sin tocar la tabla de segmentos.
 */
export const BLOG_SEGMENT = "blog";

/** Rutas SIN prefijo de idioma (lo que `buildPageAlternates` y el sitemap esperan). */
export const blogRoute = (): string => `/${BLOG_SEGMENT}`;
export const postRoute = (slug: string): string => `/${BLOG_SEGMENT}/${slug}`;

/** Rutas publicas (con el prefijo del idioma si no es el principal). */
export const blogPath = (locale: Locale, defaultLocale: Locale): string =>
  localizedPath(blogRoute(), locale, defaultLocale);
export const postPath = (slug: string, locale: Locale, defaultLocale: Locale): string =>
  localizedPath(postRoute(slug), locale, defaultLocale);

/** Slug de la URL del visitante, validado ANTES de armar la ruta de la API (forma invalida = 404 sin llamar). */
export function parsePostSlug(raw: string): string | null {
  const parsed = ListingSlugSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** Pagina del listado del blog de `?pagina=`: entero >= 1 y acotado; todo lo demas es la primera. */
export const BLOG_PAGE_PARAM = "pagina";
export const BLOG_MAX_PAGE = 1000;
export function parseBlogPage(raw: string | string[] | undefined): number {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined || !/^[1-9][0-9]{0,3}$/.test(value)) return 1;
  return Math.min(Number(value), BLOG_MAX_PAGE);
}
