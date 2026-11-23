import {
  MAX_SEARCH_IMPRESSION_LISTINGS,
  type BeaconEvent,
  type PublicSearchEvent,
} from "@smartprop/shared/metrics";
import {
  CURRENCY_MINOR_UNITS,
  hasActiveListingFilters,
  normalizeListingFilters,
  type ListingFilters,
  type Locale,
} from "@smartprop/shared/site";

/** Tope que acepta el contrato para la cantidad de resultados (`MAX_SEARCH_RESULT_COUNT`). */
const MAX_RESULT_COUNT = 100_000;

/**
 * El evento `search` de una busqueda del listado (D3), con los filtros ya normalizados: slugs del catalogo,
 * precios en la unidad minima de la moneda y la cantidad de resultados. Sin texto libre ni URL: una busqueda no
 * puede llevar datos personales. `null` si no hay nada que contar:
 *  - sin filtros (solo el listado, el orden o la vista de mapa no son una busqueda);
 *  - a partir de la pagina 2 (pasar de pagina no es otra busqueda).
 * Lo arma el servidor con los datos validados del listado; el navegador solo lo manda a `/api/e/s`.
 */
export function toSearchEvent(
  filters: ListingFilters,
  locale: Locale,
  resultCount: number,
): PublicSearchEvent | null {
  const f = normalizeListingFilters(filters);
  if (!hasActiveListingFilters(f) || f.page > 1) return null;
  // D32: el evento de busqueda NO acepta los filtros nuevos (comodidades, banos, superficie, expensas, financiacion).
  // Una busqueda que solo usa esos no tiene nada que informar: se omite en vez de contar una busqueda "sin filtros".
  const reported = [
    f.operation,
    f.propertyType,
    f.locality,
    f.neighborhood,
    f.priceMin,
    f.priceMax,
    f.rooms,
    f.bedrooms,
  ];
  if (reported.every((value) => value === undefined)) return null;
  return {
    locale,
    ...(f.operation ? { operation: f.operation } : {}),
    ...(f.propertyType ? { propertyType: f.propertyType } : {}),
    ...(f.locality ? { locality: f.locality } : {}),
    ...(f.neighborhood ? { neighborhood: f.neighborhood } : {}),
    ...(f.currency ? { currency: f.currency } : {}),
    ...(f.priceMin !== undefined ? { priceMin: f.priceMin * CURRENCY_MINOR_UNITS } : {}),
    ...(f.priceMax !== undefined ? { priceMax: f.priceMax * CURRENCY_MINOR_UNITS } : {}),
    ...(f.rooms !== undefined ? { rooms: f.rooms } : {}),
    ...(f.bedrooms !== undefined ? { bedrooms: f.bedrooms } : {}),
    resultCount: Math.min(Math.max(Math.trunc(resultCount), 0), MAX_RESULT_COUNT),
  };
}

/**
 * D34: el evento `search_impression` de UNA pagina de resultados: los ids de las publicaciones mostradas, sin
 * repetidos y hasta el tope del contrato. Solo ids (nada del visitante). `null` si no hay ninguna.
 */
export function toImpressionEvent(
  listingIds: readonly string[],
  locale: Locale,
): BeaconEvent | null {
  const unique = [...new Set(listingIds)].slice(0, MAX_SEARCH_IMPRESSION_LISTINGS);
  if (unique.length === 0) return null;
  return { type: "search_impression", pageType: "listing", locale, listingIds: unique };
}
