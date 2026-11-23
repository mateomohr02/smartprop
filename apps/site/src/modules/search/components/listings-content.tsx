import { parseListingFilters, type Locale, type PublicSiteDto } from "@smartprop/shared/site";
import Link from "next/link";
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
import { LazyMap } from "@/modules/map/components/lazy-map";
import { SearchBeacon, SearchImpressionBeacon } from "@/modules/metrics/components/metrics-beacon";
import { ListingGrid } from "@/modules/property/components/listing-grid";
import { toMapPoint } from "@/modules/property/lib/view";
import {
  buildLocationOptions,
  listingsHref,
  parseView,
  VIEW_PARAM,
  type ListingView,
} from "../lib/filter-ui";
import { toImpressionEvent, toSearchEvent } from "../lib/search-event";
import { BrandMark } from "@/modules/site-shell/components/brand-mark";
import { FiltersDisclosure } from "./filters-disclosure";
import { ListingsEmpty } from "./listings-empty";
import { Pagination } from "./pagination";
import { SearchForm } from "./search-form";

export type RawSearchParams = Record<string, string | string[] | undefined>;

/**
 * Contenido del listado (S2). Lee los filtros de la URL con `parseListingFilters` (nunca lanza: un parametro
 * invalido se descarta), pide la pagina, las ubicaciones, los tipos y, en la vista de mapa, los puntos. Todo por
 * `cachedApiCall` con la query canonica. Un error de la API se propaga a `error.tsx` (estado "error de carga").
 * Es un componente aparte, dentro de un `<Suspense>`, para que la pagina pueda responder 404 antes de que empiece el
 * stream y mostrar el estado "cargando" mientras llegan los datos.
 */
export async function ListingsContent({
  site,
  locale,
  searchParams,
}: {
  site: PublicSiteDto;
  locale: Locale;
  searchParams: Promise<RawSearchParams>;
}) {
  const raw = await searchParams;
  const filters = parseListingFilters(raw);
  const view: ListingView = parseView(raw[VIEW_PARAM]);
  const def = site.locales.default;
  const mapConfig = getMediaConfig().map;
  const showMap = view === "map" && mapConfig !== null;

  const [t, page, locations, types, amenities, map] = await Promise.all([
    getTranslations({ locale, namespace: "listings" }),
    getListingsPage(filters, locale),
    getLocations(locale),
    getPropertyTypeOptions(locale),
    getAmenityOptions(locale),
    showMap ? getMapPoints(filters, locale) : Promise.resolve(null),
  ]);
  const tc = await getTranslations({ locale, namespace: "card" });
  const ui = await loadMessages(locale);

  const viewLink = (target: ListingView) =>
    listingsHref(filters, locale, def, target === "map" ? { [VIEW_PARAM]: "mapa" } : {});
  const viewClass = (active: boolean) =>
    `inline-flex min-h-11 items-center rounded-md px-5 text-sm font-semibold transition-colors ${
      active ? "bg-primary text-on-primary" : "text-foreground hover:bg-background"
    }`;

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

  const activeCount = Object.entries(filters).filter(
    ([key, value]) => key !== "sort" && key !== "page" && value !== undefined,
  ).length;

  return (
    <div className="sp-wrap grid items-start gap-5 pt-6 pb-16 md:grid-cols-[19rem_1fr] md:gap-10 md:pt-8">
      {searchEvent ? <SearchBeacon event={searchEvent} /> : null}
      {impressionEvent ? <SearchImpressionBeacon event={impressionEvent} /> : null}
      <aside aria-label={t("title")}>
        <FiltersDisclosure
          label={ui.search.filters}
          closeLabel={ui.search.closeFilters}
          activeCount={activeCount}
          brand={<BrandMark site={site} locale={locale} />}
        >
          <SearchForm
            variant="filters"
            filters={filters}
            locale={locale}
            defaultLocale={def}
            locationOptions={buildLocationOptions(locations)}
            types={types}
            amenities={amenities}
            view={view}
          />
        </FiltersDisclosure>
      </aside>

      <div>
        <div className="flex flex-wrap items-center justify-between gap-3 md:min-h-11">
          <p aria-live="polite" className="sp-num text-foreground font-semibold">
            {t("count", { count: page.total })}
          </p>
          {mapConfig ? (
            <nav aria-label={t("viewLabel")} className="bg-surface flex gap-0.5 rounded-lg p-1">
              <Link
                href={viewLink("list")}
                prefetch={false}
                aria-current={view === "list" ? "page" : undefined}
                className={viewClass(view === "list")}
              >
                {t("viewList")}
              </Link>
              <Link
                href={viewLink("map")}
                prefetch={false}
                aria-current={view === "map" ? "page" : undefined}
                className={viewClass(view === "map")}
              >
                {t("viewMap")}
              </Link>
            </nav>
          ) : null}
        </div>

        <div className="mt-4">
          {showMap && map && mapConfig ? (
            <>
              {map.truncated ? (
                <p className="text-muted mb-2 text-sm">
                  {t("mapTruncated", { count: map.points.length })}
                </p>
              ) : null}
              {map.points.length === 0 ? (
                <p role="status" className="bg-surface text-foreground rounded-xl p-6 text-center">
                  {t("mapEmpty")}
                </p>
              ) : (
                <LazyMap
                  eager
                  labels={ui.map}
                  className="border-line h-[32rem] w-full overflow-hidden rounded-xl border"
                  tileUrl={mapConfig.tileUrl}
                  attribution={mapConfig.attribution}
                  points={map.points.map((point) =>
                    toMapPoint(
                      point,
                      formatPublicPrice(point.price, locale) ?? tc("consultPrice"),
                      locale,
                      def,
                    ),
                  )}
                />
              )}
            </>
          ) : page.items.length === 0 ? (
            <ListingsEmpty contact={site.contact} locale={locale} defaultLocale={def} />
          ) : (
            <ListingGrid
              items={page.items}
              locale={locale}
              defaultLocale={def}
              heading="h2"
              preloadFirst
            />
          )}
        </div>

        {showMap ? null : (
          <Pagination
            filters={filters}
            page={page.page}
            totalPages={page.totalPages}
            locale={locale}
            defaultLocale={def}
            view={view}
          />
        )}
      </div>
    </div>
  );
}
