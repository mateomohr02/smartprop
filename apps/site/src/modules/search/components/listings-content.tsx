import {
  DEFAULT_LISTING_SORT,
  LISTING_SORTS,
  LISTING_URL_PARAMS,
  parseListingFilters,
  serializeListingFilters,
  SORT_URL_VALUES,
  type Locale,
  type PublicSiteDto,
} from "@smartprop/shared/site";
import { getTranslations } from "next-intl/server";
import { getMediaConfig } from "@/config/env";
import { metricsBeaconEnabled } from "@/config/metrics-beacon";
import { loadMessages } from "@/i18n/messages";
import {
  getAmenityOptions,
  getListingsPage,
  getLocations,
  getMapPoints,
  getPropertyTypeOptions,
} from "@/lib/api/public-listings";
import { formatPublicPrice } from "@/lib/format/price";
import { listingsPath } from "@/lib/routes/site-routes";
import { SearchBeacon, SearchImpressionBeacon } from "@/modules/metrics/components/metrics-beacon";
import { toMapPoint } from "@/modules/property/lib/view";
import type { TemplateViews } from "@/templates/types";
import { buildLocationOptions, parseView, VIEW_PARAM, type ListingView } from "../lib/filter-ui";
import { toImpressionEvent, toSearchEvent } from "../lib/search-event";

export type RawSearchParams = Record<string, string | string[] | undefined>;

/**
 * Contenido del listado (S2, contenedor). Lee los filtros de la URL con `parseListingFilters` (nunca lanza: un
 * parametro invalido se descarta), pide la pagina, las ubicaciones, los tipos y, en la vista de mapa, los puntos.
 * Todo por `cachedApiCall` con la query canonica. Un error de la API se propaga a `error.tsx` (estado "error de
 * carga"). Emite los beacons de busqueda y de impresiones (comportamiento) y le da los datos ya cargados a la
 * vista `ListingsResults` de la plantilla. Es un componente aparte, dentro de un `<Suspense>`, para que la pagina
 * pueda responder 404 antes de que empiece el stream y mostrar el estado "cargando" mientras llegan los datos.
 */
export async function ListingsContent({
  site,
  locale,
  searchParams,
  template,
}: {
  site: PublicSiteDto;
  locale: Locale;
  searchParams: Promise<RawSearchParams>;
  template: Pick<TemplateViews, "ListingsResults">;
}) {
  const raw = await searchParams;
  const filters = parseListingFilters(raw);
  const view: ListingView = parseView(raw[VIEW_PARAM]);
  const def = site.locales.default;
  const mapConfig = getMediaConfig().map;
  const showMap = view === "map" && mapConfig !== null;

  const [ts, page, locations, types, amenities, map] = await Promise.all([
    getTranslations({ locale, namespace: "sort" }),
    getListingsPage(filters, locale),
    getLocations(locale),
    getPropertyTypeOptions(locale),
    getAmenityOptions(locale),
    showMap ? getMapPoints(filters, locale) : Promise.resolve(null),
  ]);
  const tc = await getTranslations({ locale, namespace: "card" });
  const ui = await loadMessages(locale);

  // Solo con metricas habilitadas (produccion o modo local) y con filtros activos (una busqueda): ver `toSearchEvent`.
  const searchEvent = metricsBeaconEnabled() ? toSearchEvent(filters, locale, page.total) : null;

  // D34: las publicaciones que muestra ESTA pagina de resultados (la vista de mapa no muestra tarjetas).
  const impressionEvent =
    metricsBeaconEnabled() && !showMap && page.items.length > 0
      ? toImpressionEvent(
          page.items.map((item) => item.id),
          locale,
        )
      : null;

  // Orden (D41): todas las opciones de `LISTING_SORTS` (la API pone primero las destacadas en cualquiera). Los demas
  // filtros y la vista viajan como campos ocultos para conservarlos al cambiar el orden.
  const sortOptions = LISTING_SORTS.map((sort) => ({
    value: SORT_URL_VALUES[sort],
    label: ts(sort),
  }));
  const keptParams: Array<readonly [string, string]> = [
    ...new URLSearchParams(
      serializeListingFilters({ ...filters, sort: DEFAULT_LISTING_SORT, page: 1 }),
    ).entries(),
    ...(view === "map" ? ([[VIEW_PARAM, "mapa"]] as const) : []),
  ];

  const activeCount = Object.entries(filters).filter(
    ([key, value]) => key !== "sort" && key !== "page" && value !== undefined,
  ).length;

  const Results = template.ListingsResults;
  return (
    <>
      {searchEvent ? <SearchBeacon event={searchEvent} /> : null}
      {impressionEvent ? <SearchImpressionBeacon event={impressionEvent} /> : null}
      <Results
        site={site}
        locale={locale}
        defaultLocale={def}
        filters={filters}
        view={view}
        showMap={showMap}
        activeFilterCount={activeCount}
        results={{
          items: page.items,
          total: page.total,
          page: page.page,
          totalPages: page.totalPages,
        }}
        filterOptions={{ locationOptions: buildLocationOptions(locations), types, amenities }}
        sort={{
          action: listingsPath(locale, def),
          name: LISTING_URL_PARAMS.sort,
          value: SORT_URL_VALUES[filters.sort],
          options: sortOptions,
          keptParams,
        }}
        mapConfig={mapConfig}
        map={
          showMap && map
            ? {
                truncated: map.truncated,
                points: map.points.map((point) =>
                  toMapPoint(
                    point,
                    formatPublicPrice(point.price, locale) ?? tc("consultPrice"),
                    locale,
                    def,
                  ),
                ),
              }
            : null
        }
        ui={ui}
      />
    </>
  );
}
