import {
  serializeListingFilters,
  type ListingFilters,
  type Locale,
  type PublicLocationsDto,
} from "@smartprop/shared/site";
import { listingsPath } from "@/lib/routes/site-routes";

/**
 * Logica de presentacion de los filtros del listado (sin React). Los filtros viven en la URL (D8): los parsea y
 * serializa `packages/shared`; aca solo se decide que controles mostrar y se arman los enlaces.
 */

export interface CountFilterVisibility {
  rooms: boolean;
  bedrooms: boolean;
}

/** Tipos de inmueble que no tienen ambientes ni dormitorios (terrenos, campos, cocheras...). */
const NO_COUNTS = new Set(["terreno", "lote", "campo", "cochera", "galpon", "edificio"]);
/** Locales y oficinas se buscan por ambientes; casas y quintas, por dormitorios; departamentos, PH y duplex, por ambos. */
const ROOMS_ONLY = new Set(["local", "oficina"]);
const BEDROOMS_ONLY = new Set(["casa", "quinta"]);

/**
 * Que filtro de cantidad corresponde al tipo elegido (decision del humano: "la UI muestra el que corresponde al
 * tipo"). Sin tipo, o con un tipo que la plantilla no conoce (catalogo global, D16), se ofrecen los dos: no se
 * esconde un filtro que podria servir.
 */
export function countFiltersForType(typeSlug: string | undefined): CountFilterVisibility {
  if (typeSlug === undefined) return { rooms: true, bedrooms: true };
  if (NO_COUNTS.has(typeSlug)) return { rooms: false, bedrooms: false };
  if (ROOMS_ONLY.has(typeSlug)) return { rooms: true, bedrooms: false };
  if (BEDROOMS_ONLY.has(typeSlug)) return { rooms: false, bedrooms: true };
  return { rooms: true, bedrooms: true };
}

export interface LocationOption {
  /** `localidad` o `localidad/barrio`: lo que `LocationField` separa en los dos parametros de la URL. */
  value: string;
  label: string;
}

/** Opciones del filtro "Ubicacion": cada localidad con sus barrios debajo, con la cantidad de publicaciones. */
export function buildLocationOptions(locations: PublicLocationsDto): LocationOption[] {
  const nameCount = new Map<string, number>();
  for (const locality of locations.localities) {
    nameCount.set(locality.name, (nameCount.get(locality.name) ?? 0) + 1);
  }
  const options: LocationOption[] = [];
  for (const locality of locations.localities) {
    const name =
      (nameCount.get(locality.name) ?? 0) > 1
        ? `${locality.name} (${locality.provinceName})`
        : locality.name;
    options.push({ value: locality.slug, label: `${name} (${String(locality.count)})` });
    for (const neighborhood of locality.neighborhoods) {
      options.push({
        value: `${locality.slug}/${neighborhood.slug}`,
        label: `${name} · ${neighborhood.name} (${String(neighborhood.count)})`,
      });
    }
  }
  return options;
}

/** Valor del selector de ubicacion para unos filtros (`localidad` o `localidad/barrio`), o `""`. */
export function locationValue(filters: Pick<ListingFilters, "locality" | "neighborhood">): string {
  if (!filters.locality) return "";
  return filters.neighborhood ? `${filters.locality}/${filters.neighborhood}` : filters.locality;
}

/** Enlace al listado con unos filtros (forma canonica) y, opcionalmente, parametros propios del sitio (la vista). */
export function listingsHref(
  filters: ListingFilters,
  locale: Locale,
  defaultLocale: Locale,
  extra: Record<string, string> = {},
): string {
  const query = [serializeListingFilters(filters)];
  for (const [name, value] of Object.entries(extra)) {
    query.push(`${encodeURIComponent(name)}=${encodeURIComponent(value)}`);
  }
  const text = query.filter(Boolean).join("&");
  return `${listingsPath(locale, defaultLocale)}${text ? `?${text}` : ""}`;
}

/** Parametro propio del sitio (no es un filtro): `vista=mapa`. */
export const VIEW_PARAM = "vista";
export type ListingView = "list" | "map";

export function parseView(value: string | undefined | readonly string[]): ListingView {
  const first = Array.isArray(value)
    ? (value[0] as string | undefined)
    : (value as string | undefined);
  return first?.trim().toLowerCase() === "mapa" ? "map" : "list";
}
