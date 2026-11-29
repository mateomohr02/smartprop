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
/** Topes de las dos caches: `other` (rotan rapido, un barrido de slugs las llena) y `gone` (1 h) van SEPARADAS. */
export const MAX_OTHER_ENTRIES = 500;
export const MAX_GONE_ENTRIES = 2_000;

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

function setBounded<V>(map: Map<string, V>, key: string, value: V, max: number): void {
  map.delete(key); // reinsertar = el mas reciente al final (el primero es el mas viejo)
  if (map.size >= max) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

/**
 * Lector de los idiomas del sitio con cache LOCAL y una sola consulta en vuelo. Lo comparten la compuerta del 410 y la
 * de idiomas apagados (`locale-gate.ts`). `maxAgeMs` es cuanto vale lo ya leido para quien pregunta (por defecto
 * `LOCALES_TTL_MS`): quien necesita enterarse antes de un cambio (idioma recien apagado) pide un plazo mas corto.
 */
export function createLocalesReader(deps: Pick<GoneGateDeps, "locales" | "now">) {
  let locales: { value: SiteLocalesLike; readAt: number } | undefined;
  let localesInFlight: Promise<SiteLocalesLike | null> | undefined;

  return function readLocales(maxAgeMs: number = LOCALES_TTL_MS): Promise<SiteLocalesLike | null> {
    if (locales && deps.now() - locales.readAt < maxAgeMs) return Promise.resolve(locales.value);
    localesInFlight ??= deps.locales().then(
      (value) => {
        localesInFlight = undefined;
        if (value) locales = { value, readAt: deps.now() };
        return value;
      },
      () => {
        localesInFlight = undefined;
        return null;
      },
    );
    return localesInFlight;
  };
}

export function createGoneGate(
  deps: GoneGateDeps,
  readLocales: ReturnType<typeof createLocalesReader> = createLocalesReader(deps),
) {
  // `gone` es definitivo y se guarda aparte: un barrido de slugs inexistentes no puede desalojarlo.
  const gone = new Map<string, number>();
  const other = new Map<string, number>();
  // Consultas en vuelo por clave: N pedidos simultaneos de la misma URL hacen UNA llamada a la API.
  const inFlight = new Map<string, Promise<ListingState>>();

  function stateOf(key: string, locale: Locale, slug: string): Promise<ListingState> {
    const now = deps.now();
    if ((gone.get(key) ?? 0) > now) return Promise.resolve("gone");
    if ((other.get(key) ?? 0) > now) return Promise.resolve("other");
    const pending = inFlight.get(key);
    if (pending) return pending;
    const started = deps.lookup(locale, slug).then(
      (state) => {
        inFlight.delete(key);
        if (state === "gone") setBounded(gone, key, deps.now() + GONE_TTL_MS, MAX_GONE_ENTRIES);
        else setBounded(other, key, deps.now() + LIVE_TTL_MS, MAX_OTHER_ENTRIES);
        return state;
      },
      () => {
        inFlight.delete(key);
        return "other" as const;
      },
    );
    inFlight.set(key, started);
    return started;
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

    const state = await stateOf(`${locale}/${params.slug}`, locale, params.slug);
    return state === "gone" ? { noticePath: goneNoticePath(locale, siteLocales.default) } : null;
  };
}
