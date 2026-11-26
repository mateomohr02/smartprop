import { useTranslations } from "next-intl";
import { PendingLink } from "@/modules/ui/components/pending-link";
import { LazyMap } from "@/modules/map/components/lazy-map";
import { ListingGrid } from "@/modules/property/components/listing-grid";
import { FiltersDisclosure } from "@/modules/search/components/filters-disclosure";
import { ListingsEmpty } from "@/modules/search/components/listings-empty";
import { Pagination } from "@/modules/search/components/pagination";
import { SearchForm } from "@/modules/search/components/search-form";
import { SortSelect } from "@/modules/search/components/sort-select";
import { listingsHref, VIEW_PARAM, type ListingView } from "@/modules/search/lib/filter-ui";
import { BrandMark } from "@/modules/site-shell/components/brand-mark";
import type { ListingsResultsViewProps } from "../types";

const viewClass = (active: boolean) =>
  `inline-flex min-h-11 items-center rounded-md px-5 text-sm font-semibold transition-colors ${
    active ? "bg-primary text-on-primary" : "text-foreground hover:bg-background"
  }`;

/**
 * Resultados del listado (S2): panel de filtros a la izquierda; a la derecha el conteo, el orden, el selector
 * lista/mapa y la grilla (o el mapa, o el estado vacio) con su paginacion. Todo el comportamiento (filtros en la URL,
 * orden, paginas, vista) lo dan los componentes de `behavior.ts`; esta vista solo los acomoda.
 */
export function ClassicListingsResults({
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
  const viewLink = (target: ListingView) =>
    listingsHref(filters, locale, defaultLocale, target === "map" ? { [VIEW_PARAM]: "mapa" } : {});
  return (
    <div className="sp-wrap grid items-start gap-5 pt-6 pb-16 md:grid-cols-[19rem_1fr] md:gap-10 md:pt-8">
      {/* Se estira a toda la fila (la grilla es `items-start`) para que el panel de filtros pueda quedar fijo. */}
      <aside aria-label={t("title")} className="md:self-stretch">
        <FiltersDisclosure
          label={ui.search.filters}
          closeLabel={ui.search.closeFilters}
          activeCount={activeFilterCount}
          brand={<BrandMark site={site} locale={locale} />}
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

      <div>
        <div className="flex flex-wrap items-center justify-between gap-3 md:min-h-11">
          <p aria-live="polite" className="sp-num text-foreground font-semibold">
            {t("count", { count: results.total })}
          </p>
          <div className="flex flex-wrap items-center gap-3">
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
              <nav aria-label={t("viewLabel")} className="bg-surface flex gap-0.5 rounded-lg p-1">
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
                  points={map.points}
                />
              )}
            </>
          ) : results.items.length === 0 ? (
            <ListingsEmpty contact={site.contact} locale={locale} defaultLocale={defaultLocale} />
          ) : (
            <ListingGrid
              items={results.items}
              locale={locale}
              defaultLocale={defaultLocale}
              heading="h2"
              preloadFirst
            />
          )}
        </div>

        {showMap ? null : (
          <Pagination
            filters={filters}
            page={results.page}
            totalPages={results.totalPages}
            locale={locale}
            defaultLocale={defaultLocale}
            view={view}
          />
        )}
      </div>
    </div>
  );
}
