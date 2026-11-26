import Link from "next/link";
import { useTranslations } from "next-intl";
import { listingsPath } from "@/lib/routes/site-routes";
import { mediaBaseUrl } from "@/lib/images/media-url";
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
import { EditorialBrand } from "./brand";
import { EditorialListingCard } from "./listing-card";
import { ED_LABEL, ED_WRAP } from "./ui";

const viewClass = (active: boolean) =>
  `inline-flex min-h-11 items-center border-b-2 px-0.5 transition-colors ${ED_LABEL} ${
    active
      ? "border-foreground text-foreground"
      : "text-muted hover:text-foreground border-transparent"
  }`;

/**
 * Resultados del listado: el panel de filtros en una columna a la izquierda; a la derecha la barra del conteo (serif),
 * el orden y el selector lista/mapa (pestanas subrayadas), y las tarjetas de foto vertical en dos o tres columnas, el
 * mapa o el estado vacio, con su paginacion. Todo el comportamiento (filtros en la URL, orden, paginas, vista) lo dan
 * los componentes de `behavior.ts`; esta vista solo los acomoda.
 */
export function EditorialListingsResults({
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
  const viewLink = (target: "list" | "map") =>
    listingsHref(filters, locale, defaultLocale, target === "map" ? { [VIEW_PARAM]: "mapa" } : {});
  return (
    <div
      className={`${ED_WRAP} grid items-start gap-6 pt-4 pb-24 md:grid-cols-[19rem_1fr] md:gap-x-12 lg:pb-32`}
    >
      {/* Se estira a toda la fila (la grilla es `items-start`) para que el panel de filtros pueda quedar fijo. */}
      <aside aria-label={t("title")} className="md:self-stretch">
        <FiltersDisclosure
          label={ui.search.filters}
          closeLabel={ui.search.closeFilters}
          activeCount={activeFilterCount}
          brand={<EditorialBrand site={site} locale={locale} />}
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
        <div className="border-line flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b pb-4 md:min-h-14">
          <p
            aria-live="polite"
            className="font-heading sp-num text-[1.75rem] leading-none font-normal"
          >
            {t("count", { count: results.total })}
          </p>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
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
              <nav aria-label={t("viewLabel")} className="flex gap-5">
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

        <div className="mt-8 sm:mt-10">
          {showMap && map && mapConfig ? (
            <>
              {map.truncated ? (
                <p className="text-muted mb-3 text-sm">
                  {t("mapTruncated", { count: map.points.length })}
                </p>
              ) : null}
              {map.points.length === 0 ? (
                <p role="status" className="bg-surface text-foreground p-8 text-center">
                  {t("mapEmpty")}
                </p>
              ) : (
                <LazyMap
                  eager
                  labels={ui.map}
                  className="border-line h-[32rem] w-full overflow-hidden border"
                  tileUrl={mapConfig.tileUrl}
                  attribution={mapConfig.attribution}
                  points={map.points}
                />
              )}
            </>
          ) : results.items.length === 0 ? (
            <div
              role="status"
              className="grid items-center gap-x-14 gap-y-10 py-6 sm:py-10 lg:grid-cols-[minmax(0,18rem)_1fr]"
            >
              {/* Lamina en blanco: el marco vacio de una foto (decorativo). */}
              <div
                aria-hidden="true"
                className="border-line bg-surface relative hidden aspect-[4/5] w-full max-w-72 border lg:block"
              >
                <div className="border-line absolute inset-4 border" />
              </div>
              <div>
                <h2 className="font-heading max-w-[16ch] text-[clamp(2rem,1.4rem+2.4vw,3.5rem)] leading-[1.05] font-light text-balance">
                  {te("title")}
                </h2>
                <p className="text-muted mt-5 max-w-[48ch] text-lg">{te("hint")}</p>
                <div className="mt-10 flex flex-wrap items-center gap-x-8 gap-y-3">
                  <Link
                    href={listingsPath(locale, defaultLocale)}
                    className={`sp-link inline-flex min-h-11 items-center ${ED_LABEL}`}
                  >
                    {te("clear")}
                  </Link>
                  {site.contact.whatsapp ? (
                    <a
                      href={whatsappHref(site.contact.whatsapp, te("whatsapp"))}
                      rel="noopener noreferrer"
                      className={`bg-foreground text-background hover:bg-foreground/85 inline-flex min-h-12 items-center px-6 transition-colors active:translate-y-px ${ED_LABEL}`}
                    >
                      {te("whatsapp")}
                    </a>
                  ) : null}
                </div>
              </div>
            </div>
          ) : (
            <ul className="grid gap-x-6 gap-y-16 [--ed-title:1.5rem] sm:grid-cols-2 xl:grid-cols-3">
              {results.items.map((item, index) => (
                <li key={item.id} className="flex [--ed-ratio:4/5]">
                  <EditorialListingCard
                    item={item}
                    imageSrc={item.cover ? mediaBaseUrl(item.cover.cloudinaryId) : null}
                    locale={locale}
                    defaultLocale={defaultLocale}
                    heading="h2"
                    preload={index === 0}
                  />
                </li>
              ))}
            </ul>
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
