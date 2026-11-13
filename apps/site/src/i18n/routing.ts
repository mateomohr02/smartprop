import { LOCALES, type Locale, type SiteLocalesLike } from "@smartprop/shared/site";

/**
 * URLs por idioma (D1.4 y decision de M4): el idioma principal del tenant va SIN prefijo (`/venta/casa-x`) y los
 * secundarios CON prefijo (`/pt/venda/casa-x`).
 *
 * El idioma principal es un dato del tenant (`TenantSite`), asi que el `proxy` (que no consulta la API, para que
 * las paginas en cache no dependan de ella) no puede saber cual es. Por eso reescribe toda URL sin prefijo a
 * `/_default/...`: el segmento `[locale]` vale `DEFAULT_SEGMENT` y el layout lo resuelve al idioma principal.
 */
export const DEFAULT_SEGMENT = "_default";

/** `true` si el segmento es un codigo de idioma conocido (`es`, `pt`, `en`). */
export function isLocaleSegment(segment: string | undefined): segment is Locale {
  return segment !== undefined && (LOCALES as readonly string[]).includes(segment);
}

/**
 * Idioma de una URL a partir del segmento `[locale]`: `_default` es el principal; un idioma habilitado es el
 * suyo; cualquier otro (`en` sin habilitar, `xx`, `_default2`) es `null` y la pagina responde 404.
 */
export function resolveRouteLocale(segment: string, locales: SiteLocalesLike): Locale | null {
  if (segment === DEFAULT_SEGMENT) return locales.default;
  return isLocaleSegment(segment) && locales.enabled.includes(segment) ? segment : null;
}

/**
 * Ruta publica de una pagina en un idioma: sin prefijo si es el principal. Es la forma canonica de toda URL
 * interna y de los `hreflang`; `path` empieza con `/` (`/` es la home).
 */
export function localizedPath(path: string, locale: Locale, defaultLocale: Locale): string {
  if (!path.startsWith("/")) throw new Error("La ruta debe empezar con '/'");
  if (locale === defaultLocale) return path;
  return path === "/" ? `/${locale}` : `/${locale}${path}`;
}
