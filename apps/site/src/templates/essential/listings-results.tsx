import Link from "next/link";
import { useTranslations } from "next-intl";
import { listingsPath } from "@/lib/routes/site-routes";
import type { ListingView } from "@/modules/search/lib/filter-ui";
import {
  FiltersDisclosure,
  LazyMap,
  listingsHref,
  Pagination,
  PendingLink,
  SearchForm,
  SortSelect,
  VIEW_PARAM,
  whatsappHref,
} from "../behavior";
import type { ListingsResultsViewProps } from "../types";
import { EssentialBrand } from "./brand";
import { EssentialListingGrid } from "./listing-grid";
import { H2, WRAP } from "./parts";

/** Panel de filtros (comportamiento compartido): sin esquinas, marco de tinta de 2 px y controles con filete de tinta. */
const FILTERS_SKIN =
  "md:[&>div:last-child]:rounded-none md:[&>div:last-child]:border-2 md:[&>div:last-child]:border-foreground [&_.sp-control]:border-foreground";

const viewClass = (active: boolean) =>
  `inline-flex min-h-11 items-center px-4 text-sm font-semibold transition-colors ${
    active ? "bg-foreground text-background" : "text-foreground hover:bg-surface"
  }`;

/**
 * Resultados del listado (S2): panel de filtros a la izquierda (pegajoso en escritorio); a la derecha una barra con el
 * conteo en cifras, el orden y el selector lista/mapa, y debajo el indice de filas (o el mapa, o el estado vacio) con
 * su paginacion. Filtros, orden, paginas y vista salen de los componentes de `behavior.ts`.
 */
export function EssentialListingsResults({
  site,
  locale,
  defaultLocale,
  filters,
  view,
  showMap,
  activeFilterCount,
  results,
  filterOptions,
  sort,
  mapConfig,
  map,
  ui,
}: ListingsResultsViewProps) {
  const t = useTranslations("listings");
  const te = useTranslations("listings.empty");
  const viewLink = (target: ListingView) =>
    listingsHref(filters, locale, defaultLocale, target === "map" ? { [VIEW_PARAM]: "mapa" } : {});
  return (
    <div
      className={`${WRAP} grid items-start gap-4 pt-2 pb-4 md:grid-cols-[19rem_minmax(0,1fr)] md:gap-10`}
    >
      <aside aria-label={t("title")} className={`md:sticky md:top-[4.5rem] ${FILTERS_SKIN}`}>
        <FiltersDisclosure
          label={ui.search.filters}
          closeLabel={ui.search.closeFilters}
          activeCount={activeFilterCount}
          brand={<EssentialBrand site={site} locale={locale} />}
        >
          <SearchForm
            variant="filters"
            filters={filters}
            locale={locale}
            defaultLocale={defaultLocale}
            locationOptions={filterOptions.locationOptions}
            types={filterOptions.types}
            amenities={filterOptions.amenities}
            view={view}
          />
        </FiltersDisclosure>
      </aside>

      <div className="min-w-0">
        <div className="border-foreground flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b-2 pb-2.5">
          <p aria-live="polite" className="ess-num text-lg font-bold">
            {t("count", { count: results.total })}
          </p>
          <div className="flex flex-wrap items-center gap-3 [&_.sp-control]:border-foreground">
            <SortSelect
              action={sort.action}
              label={ui.search.sort}
              submitLabel={ui.search.apply}
              name={sort.name}
              value={sort.value}
              options={sort.options}
              hidden={sort.keptParams}
            />
            {mapConfig ? (
              <nav aria-label={t("viewLabel")} className="border-foreground flex border-2">
                <PendingLink
                  href={viewLink("list")}
                  pendingLabel={t("navigating")}
                  aria-current={view === "list" ? "page" : undefined}
                  className={viewClass(view === "list")}
                >
                  {t("viewList")}
                </PendingLink>
                <PendingLink
                  href={viewLink("map")}
                  pendingLabel={t("navigating")}
                  aria-current={view === "map" ? "page" : undefined}
                  className={viewClass(view === "map")}
                >
                  {t("viewMap")}
                </PendingLink>
              </nav>
            ) : null}
          </div>
        </div>

        <div className="mt-3 md:mt-0">
          {showMap && map && mapConfig ? (
            <div className="md:mt-6">
              {map.truncated ? (
                <p className="text-muted mb-2 text-sm">
                  {t("mapTruncated", { count: map.points.length })}
                </p>
              ) : null}
              {map.points.length === 0 ? (
                <p role="status" className="border-foreground border-2 p-6 text-center">
                  {t("mapEmpty")}
                </p>
              ) : (
                <LazyMap
                  eager
                  labels={ui.map}
                  className="border-foreground h-[28rem] w-full overflow-hidden border-2 md:h-[calc(100vh-14rem)] md:min-h-[28rem]"
                  tileUrl={mapConfig.tileUrl}
                  attribution={mapConfig.attribution}
                  points={map.points}
                />
              )}
            </div>
          ) : results.items.length === 0 ? (
            <div role="status" className="pt-8 pb-10 sm:pt-12">
              <p
                aria-hidden="true"
                className="ess-num text-[clamp(5rem,2rem+12vw,10rem)] leading-[0.85] font-bold tracking-[-0.04em]"
              >
                0
              </p>
              <h2 className={`${H2} mt-6 max-w-[22ch]`}>{te("title")}</h2>
              <p className="text-muted mt-2">{te("hint")}</p>
              <div className="mt-6 flex flex-wrap gap-3">
                <Link
                  href={listingsPath(locale, defaultLocale)}
                  className="sp-btn sp-btn-outline sp-btn-sm"
                >
                  {te("clear")}
                </Link>
                {site.contact.whatsapp ? (
                  <a
                    href={whatsappHref(site.contact.whatsapp, te("whatsapp"))}
                    rel="noopener noreferrer"
                    className="sp-btn sp-btn-primary sp-btn-sm"
                  >
                    {te("whatsapp")}
                  </a>
                ) : null}
              </div>
            </div>
          ) : (
            <EssentialListingGrid
              items={results.items}
              locale={locale}
              defaultLocale={defaultLocale}
              heading="h2"
              preloadFirst
              context="results"
            />
          )}
        </div>

        {showMap ? null : (
          <div className="[&_a]:border-foreground [&_a]:hover:bg-foreground [&_a]:hover:text-background [&_a]:rounded-none [&_a]:border-2">
            <Pagination
              filters={filters}
              page={results.page}
              totalPages={results.totalPages}
              locale={locale}
              defaultLocale={defaultLocale}
              view={view}
            />
          </div>
        )}
      </div>
    </div>
  );
}
