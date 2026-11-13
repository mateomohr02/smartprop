import {
  HREFLANG_X_DEFAULT,
  LOCALE_HREFLANG,
  type Locale,
  type SiteLocalesLike,
} from "@smartprop/shared/site";
import { localizedPath } from "@/i18n/routing";

export interface PageAlternates {
  /** Ruta canonica de la pagina en el idioma pedido (relativa; `metadataBase` la vuelve absoluta). */
  canonical: string;
  /** `hreflang` -> ruta. Vacio si la pagina existe en un solo idioma. */
  languages: Record<string, string>;
}

/**
 * Canonico y `hreflang` de una pagina (D1.4: `es-AR`, `pt-BR`, `en`, `x-default`). `pathByLocale` trae SOLO los
 * idiomas en que la pagina existe y es publica (ej. una publicacion con traduccion aprobada, con su slug
 * traducido); la home pasa la misma ruta (`/`) para cada idioma habilitado. `x-default` apunta al idioma
 * principal si la pagina existe en el.
 */
export function buildPageAlternates(
  pathByLocale: Partial<Record<Locale, string>>,
  current: Locale,
  locales: SiteLocalesLike,
): PageAlternates {
  const own = pathByLocale[current];
  if (own === undefined) throw new Error("La pagina no existe en el idioma actual");
  const href = (locale: Locale) => localizedPath(pathByLocale[locale]!, locale, locales.default);

  const available = locales.enabled.filter((l) => pathByLocale[l] !== undefined);
  const languages: Record<string, string> = {};
  if (available.length > 1) {
    for (const locale of available) languages[LOCALE_HREFLANG[locale]] = href(locale);
    if (pathByLocale[locales.default] !== undefined) {
      languages[HREFLANG_X_DEFAULT] = href(locales.default);
    }
  }
  return { canonical: href(current), languages };
}
