import { LISTING_OPERATIONS, type ListingOperation } from "@smartprop/shared/enums";
import { LOCALES, PublicListingParamsSchema, type Locale } from "@smartprop/shared/site";
import { z } from "zod";
import { localizedPath } from "@/i18n/routing";

/**
 * Tabla de rutas del sitio (D1.4 y decision de M4): el detalle vive en `/<operacion>/<slug>` en el idioma
 * principal y en `/<locale>/<operacion>/<slug>` en los secundarios; el segmento de operacion, el del listado y los
 * de los legales se traducen por idioma (la ruta de cada idioma es la que va en su `canonical` y su `hreflang`).
 *
 * Todo valor que llega de la URL del visitante se valida ACA, antes de armar una ruta de la API: un segmento
 * desconocido o un slug mal formado es 404 sin llamar a la API (condicion del security-reviewer).
 */

export const LEGAL_KINDS = ["terms", "privacy", "cookies"] as const;
export type LegalKind = (typeof LEGAL_KINDS)[number];

/** Pagina que explica que una publicacion ya no esta disponible (la usa el 410; ver `proxy.ts`). */
export const GONE_NOTICE = "gone-notice";

const LISTING_SEGMENT: Readonly<Record<Locale, string>> = {
  es: "propiedades",
  pt: "imoveis",
  en: "properties",
};

const OPERATION_SEGMENT: Readonly<Record<Locale, Readonly<Record<ListingOperation, string>>>> = {
  es: { sale: "venta", rent: "alquiler", temporary: "temporario" },
  pt: { sale: "venda", rent: "aluguel", temporary: "temporada" },
  en: { sale: "sale", rent: "rent", temporary: "short-term" },
};

const LEGAL_SEGMENT: Readonly<Record<Locale, Readonly<Record<LegalKind, string>>>> = {
  es: { terms: "terminos", privacy: "privacidad", cookies: "cookies" },
  pt: { terms: "termos", privacy: "privacidade", cookies: "cookies" },
  en: { terms: "terms", privacy: "privacy", cookies: "cookies" },
};

const GONE_NOTICE_SEGMENT: Readonly<Record<Locale, string>> = {
  es: "no-disponible",
  pt: "indisponivel",
  en: "unavailable",
};

export type SegmentRoute =
  { kind: "listing" } | { kind: "legal"; doc: LegalKind } | { kind: typeof GONE_NOTICE };

/** Un segmento de ruta de una pagina fija: minuscula, numeros y guiones, acotado. */
const SegmentSchema = z
  .string()
  .max(40)
  .regex(/^[a-z]+(?:-[a-z]+)*$/);

/** Pagina fija (listado, legal) a la que corresponde un segmento en ese idioma, o `null` (404 sin llamar a la API). */
export function resolveSegment(segment: string, locale: Locale): SegmentRoute | null {
  if (!SegmentSchema.safeParse(segment).success) return null;
  if (segment === LISTING_SEGMENT[locale]) return { kind: "listing" };
  if (segment === GONE_NOTICE_SEGMENT[locale]) return { kind: GONE_NOTICE };
  const doc = LEGAL_KINDS.find((kind) => LEGAL_SEGMENT[locale][kind] === segment);
  return doc ? { kind: "legal", doc } : null;
}

/** Operacion a la que corresponde el primer segmento de un detalle en ese idioma, o `null`. */
export function resolveOperationSegment(segment: string, locale: Locale): ListingOperation | null {
  if (!SegmentSchema.safeParse(segment).success) return null;
  return LISTING_OPERATIONS.find((op) => OPERATION_SEGMENT[locale][op] === segment) ?? null;
}

export interface DetailParams {
  operation: ListingOperation;
  slug: string;
}

/**
 * Parametros de una ruta de detalle ya validados: operacion del idioma y slug con la forma de la API
 * (`PublicListingParamsSchema`). `null` si algo no cumple: la pagina responde 404 sin consultar la API.
 */
export function parseDetailParams(
  raw: { operation: string; slug: string },
  locale: Locale,
): DetailParams | null {
  const operation = resolveOperationSegment(raw.operation, locale);
  if (!operation) return null;
  const params = PublicListingParamsSchema.safeParse({ locale, slug: raw.slug });
  return params.success ? { operation, slug: params.data.slug } : null;
}

/** Rutas SIN prefijo de idioma (lo que `buildPageAlternates` y el sitemap esperan; el prefijo lo agrega `localizedPath`). */
export const listingsRoute = (locale: Locale): string => `/${LISTING_SEGMENT[locale]}`;
export const detailRoute = (operation: ListingOperation, slug: string, locale: Locale): string =>
  `/${OPERATION_SEGMENT[locale][operation]}/${slug}`;
export const legalRoute = (doc: LegalKind, locale: Locale): string =>
  `/${LEGAL_SEGMENT[locale][doc]}`;

/** Rutas publicas (con el prefijo del idioma si no es el principal). */
export function listingsPath(locale: Locale, defaultLocale: Locale): string {
  return localizedPath(listingsRoute(locale), locale, defaultLocale);
}

export function detailPath(
  operation: ListingOperation,
  slug: string,
  locale: Locale,
  defaultLocale: Locale,
): string {
  return localizedPath(detailRoute(operation, slug, locale), locale, defaultLocale);
}

export function legalPath(doc: LegalKind, locale: Locale, defaultLocale: Locale): string {
  return localizedPath(legalRoute(doc, locale), locale, defaultLocale);
}

export function goneNoticePath(locale: Locale, defaultLocale: Locale): string {
  return localizedPath(`/${GONE_NOTICE_SEGMENT[locale]}`, locale, defaultLocale);
}

/**
 * Reconoce una ruta de detalle a partir de un pathname crudo (`/pt/venda/casa`, `/venta/casa`). Devuelve el
 * segmento de idioma (si lo lleva) y los dos segmentos; `null` si no tiene la forma (el `proxy` usa esto para no
 * hacer nada con rutas ajenas).
 */
export function matchDetailPathname(
  pathname: string,
): { localeSegment: Locale | null; operation: string; slug: string } | null {
  const parts = pathname.split("/").filter((part, index) => index > 0 || part !== "");
  const first = parts[0];
  const isLocale = first !== undefined && (LOCALES as readonly string[]).includes(first);
  const rest = isLocale ? parts.slice(1) : parts;
  if (rest.length !== 2) return null;
  const [operation, slug] = rest;
  if (operation === undefined || slug === undefined) return null;
  return { localeSegment: isLocale ? (first as Locale) : null, operation, slug };
}
