import { LOCALES, type Locale, type SiteLocalesLike } from "@smartprop/shared/site";
import { goneNoticePath, matchDetailPathname, parseDetailParams } from "@/lib/routes/site-routes";

/**
 * Compuerta del 410 (D1.3: una publicacion cerrada responde 410 Gone).
 *
 * Next.js no permite que una PAGINA elija su codigo HTTP (solo 404 por `notFound()`; con streaming ya enviado es
 * 200), asi que el 410 lo da el `proxy`. Como el proxy corre en un modulo aparte (no comparte `unstable_cache` ni
 * memoria con las paginas), la compuerta consulta la API (la misma ruta firmada del detalle) y guarda el resultado en
 * una cache LOCAL, corta y acotada:
 *  - `gone` es definitivo (una publicacion cerrada no se reabre, D15): 1 hora;
 *  - cualquier otra cosa (viva, 404, API caida) se recuerda `LIVE_TTL_MS`: es el retardo maximo con que un cierre
 *    reciente pasa de 200/404 a 410 en una instancia. Falla ABIERTO: si no se puede decidir, la pagina responde.
 * Solo se consulta para rutas con la forma `/<operacion>/<slug>` (con parametros validos): lo demas no llama a la API.
 */
export const GONE_TTL_MS = 60 * 60 * 1000;
export const LIVE_TTL_MS = 5_000;
export const LOCALES_TTL_MS = 60_000;
export const MAX_ENTRIES = 500;

export type ListingState = "gone" | "other";

export interface GoneGateDeps {
  /** Estado de la publicacion en ese idioma. NO debe lanzar. */
  lookup(locale: Locale, slug: string): Promise<ListingState>;
  /** Idiomas del sitio (para saber cual es el principal de una URL sin prefijo). `null` si no se pudieron leer. */
  locales(): Promise<SiteLocalesLike | null>;
  now(): number;
}

export interface GoneDecision {
  /** Ruta (en el idioma de la URL) de la pagina con el aviso que se muestra con el 410. */
  noticePath: string;
}

export function createGoneGate(deps: GoneGateDeps) {
  const states = new Map<string, { state: ListingState; expires: number }>();
  let locales: { value: SiteLocalesLike; expires: number } | undefined;

  async function readLocales(): Promise<SiteLocalesLike | null> {
    if (locales && locales.expires > deps.now()) return locales.value;
    const value = await deps.locales();
    if (value) locales = { value, expires: deps.now() + LOCALES_TTL_MS };
    return value;
  }

  function remember(key: string, state: ListingState): void {
    if (states.size >= MAX_ENTRIES) {
      const oldest = states.keys().next().value;
      if (oldest !== undefined) states.delete(oldest);
    }
    states.set(key, {
      state,
      expires: deps.now() + (state === "gone" ? GONE_TTL_MS : LIVE_TTL_MS),
    });
  }

  return async function decide(pathname: string): Promise<GoneDecision | null> {
    const match = matchDetailPathname(pathname);
    if (!match) return null;
    // Antes de consultar nada: una operacion o un slug que no valen en NINGUN idioma no necesita la API.
    const plausible = LOCALES.some((l) =>
      parseDetailParams({ operation: match.operation, slug: match.slug }, l),
    );
    if (!plausible) return null;
    const siteLocales = await readLocales();
    if (!siteLocales) return null;
    const locale = match.localeSegment ?? siteLocales.default;
    if (!siteLocales.enabled.includes(locale)) return null;
    // Parametros invalidos (operacion ajena al idioma, slug mal formado): la pagina responde 404 sin API.
    const params = parseDetailParams({ operation: match.operation, slug: match.slug }, locale);
    if (!params) return null;

    const key = `${locale}/${params.slug}`;
    const known = states.get(key);
    let state: ListingState;
    if (known && known.expires > deps.now()) {
      state = known.state;
    } else {
      state = await deps.lookup(locale, params.slug);
      remember(key, state);
    }
    return state === "gone" ? { noticePath: goneNoticePath(locale, siteLocales.default) } : null;
  };
}
