import { LOCALES, type Locale, type SiteLocalesLike } from "@smartprop/shared/site";
import { LIVE_TTL_MS } from "./gone-gate";

/**
 * Compuerta de idiomas apagados: `/pt/...` en un sitio sin la feature `i18n` es 404 (el plan decide los idiomas).
 *
 * La pagina ya lo decide (`loadRouteSite` -> `notFound()`), pero una pagina de ISR puede quedar en cache con el idioma
 * activo DESPUES de que se lo apague: `revalidateTag` solo descarta lo que ya estaba guardado, y un render que empezo
 * antes de la invalidacion (por ejemplo el prefetch de `/pt` que dispara el selector de idioma de otra visita) escribe
 * su resultado con una marca de tiempo POSTERIOR y la cache lo da por fresco hasta la red de seguridad (1 h). Esa
 * pagina vieja no se puede distinguir de una buena desde adentro de la cache, asi que el `proxy`, que corre antes que
 * ella, confirma contra la configuracion del sitio que el idioma del prefijo sigue habilitado.
 *
 * Los idiomas se releen como mucho cada `LIVE_TTL_MS` (una consulta en vuelo por instancia, ver
 * `createLocalesReader`): es el retardo maximo con que un idioma apagado pasa a 404, y tambien con que uno recien
 * encendido deja de serlo. Falla ABIERTO: si no se pueden leer los idiomas, responde la pagina.
 */
export function createLocaleGate(deps: {
  readLocales(maxAgeMs: number): Promise<SiteLocalesLike | null>;
}) {
  /** `true` si el primer segmento es un idioma conocido que el sitio NO tiene habilitado. */
  return async function isDisabledLocalePath(pathname: string): Promise<boolean> {
    const segment = pathname.split("/")[1];
    if (!segment || !(LOCALES as readonly string[]).includes(segment)) return false;
    const siteLocales = await deps.readLocales(LIVE_TTL_MS);
    if (!siteLocales) return false;
    return !siteLocales.enabled.includes(segment as Locale);
  };
}
