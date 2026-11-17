import {
  LISTING_SORTS,
  LISTING_URL_PARAMS,
  MAX_FILTER_COUNT,
  MAX_FILTER_PRICE,
  OPERATION_URL_VALUES,
  SORT_URL_VALUES,
  type ListingFilters,
  type Locale,
  type PublicRef,
} from "@smartprop/shared/site";
import { LISTING_OPERATIONS, PRICE_CURRENCIES } from "@smartprop/shared/enums";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { listingsPath } from "@/lib/routes/site-routes";
import {
  countFiltersForType,
  locationValue,
  VIEW_PARAM,
  listingsHref,
  type ListingView,
  type LocationOption,
} from "../lib/filter-ui";
import { SearchIcon } from "@/modules/ui/icons";
import { LocationField } from "./location-field";

const CONTROL = "sp-control";
const LABEL = "mb-1.5 block text-sm font-semibold";
const COUNT_CHOICES = Array.from({ length: Math.min(5, MAX_FILTER_COUNT) }, (_, i) => i + 1);

/**
 * Formulario de busqueda (S1 buscador del hero y S2 filtros). Es un `<form method="get">` que apunta al listado:
 * funciona sin JavaScript y los filtros quedan en la URL (compartibles e indexables, D8). Los parametros sin valor
 * se descartan despues con el 301 a la URL canonica (`proxy.ts`). Los filtros de ambientes y dormitorios se
 * muestran segun el tipo elegido (decision del humano).
 */
export function SearchForm({
  variant,
  filters,
  locale,
  defaultLocale,
  locationOptions,
  types,
  view = "list",
}: {
  /** `hero`: S1 (operacion, tipo, ubicacion, dormitorios). `filters`: S2 (todo). */
  variant: "hero" | "filters";
  filters: ListingFilters;
  locale: Locale;
  defaultLocale: Locale;
  locationOptions: readonly LocationOption[];
  types: readonly PublicRef[];
  view?: ListingView;
}) {
  const t = useTranslations("search");
  const to = useTranslations("operation");
  const ts = useTranslations("sort");
  const p = LISTING_URL_PARAMS;
  const counts = countFiltersForType(filters.propertyType);
  const full = variant === "filters";
  const countField = (name: string, label: string, value: number | undefined) => (
    <div key={name}>
      <label htmlFor={`f-${name}`} className={LABEL}>
        {label}
      </label>
      <select id={`f-${name}`} name={name} defaultValue={value ?? ""} className={CONTROL}>
        <option value="">{t("anyCount")}</option>
        {COUNT_CHOICES.map((n) => (
          <option key={n} value={n}>
            {t("countPlus", { count: n })}
          </option>
        ))}
      </select>
    </div>
  );

  const fields = full
    ? "flex flex-col gap-5 md:gap-4"
    : "grid grid-cols-2 items-end gap-3 lg:grid-cols-[1fr_1fr_1.3fr_0.8fr_auto] lg:gap-4";
  return (
    <form
      method="get"
      action={listingsPath(locale, defaultLocale)}
      role="search"
      aria-label={t("label")}
      className={full ? "flex min-h-0 flex-1 flex-col md:block" : undefined}
    >
      <div
        className={full ? "flex-1 overflow-y-auto px-4 py-5 md:overflow-visible md:p-0" : undefined}
      >
        <div className={fields}>
          <div>
            <label htmlFor="f-operacion" className={LABEL}>
              {t("operation")}
            </label>
            <select
              id="f-operacion"
              name={p.operation}
              defaultValue={filters.operation ? OPERATION_URL_VALUES[filters.operation] : ""}
              className={CONTROL}
            >
              <option value="">{t("anyOperation")}</option>
              {LISTING_OPERATIONS.map((op) => (
                <option key={op} value={OPERATION_URL_VALUES[op]}>
                  {to(op)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="f-tipo" className={LABEL}>
              {t("type")}
            </label>
            <select
              id="f-tipo"
              name={p.propertyType}
              defaultValue={filters.propertyType ?? ""}
              className={CONTROL}
            >
              <option value="">{t("anyType")}</option>
              {types.map((type) => (
                <option key={type.slug} value={type.slug}>
                  {type.name}
                </option>
              ))}
            </select>
          </div>

          <LocationField
            className={full ? undefined : "col-span-2 lg:col-span-1"}
            hideHint={!full}
            options={locationOptions}
            value={locationValue(filters)}
            selectClassName={CONTROL}
            labels={{
              location: t("location"),
              anyLocation: t("anyLocation"),
              locationHint: t("locationHint"),
            }}
          />

          {full ? (
            <fieldset>
              <legend className={LABEL}>{t("price")}</legend>
              <div className="grid grid-cols-[6.5rem_1fr_1fr] gap-2">
                <div>
                  <label htmlFor="f-moneda" className="sr-only">
                    {t("currency")}
                  </label>
                  <select
                    id="f-moneda"
                    name={p.currency}
                    defaultValue={filters.currency?.toLowerCase() ?? ""}
                    className={CONTROL}
                  >
                    <option value="">{t("anyCurrency")}</option>
                    {PRICE_CURRENCIES.map((currency) => (
                      <option key={currency} value={currency.toLowerCase()}>
                        {currency}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="f-min" className="sr-only">
                    {t("priceMin")}
                  </label>
                  <input
                    id="f-min"
                    name={p.priceMin}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={MAX_FILTER_PRICE}
                    step={1}
                    placeholder={t("min")}
                    defaultValue={filters.priceMin ?? ""}
                    className={CONTROL}
                  />
                </div>
                <div>
                  <label htmlFor="f-max" className="sr-only">
                    {t("priceMax")}
                  </label>
                  <input
                    id="f-max"
                    name={p.priceMax}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={MAX_FILTER_PRICE}
                    step={1}
                    placeholder={t("max")}
                    defaultValue={filters.priceMax ?? ""}
                    className={CONTROL}
                  />
                </div>
              </div>
              <p className="text-muted mt-1.5 text-xs">{t("currencyHint")}</p>
            </fieldset>
          ) : null}

          {counts.bedrooms ? countField(p.bedrooms, t("bedrooms"), filters.bedrooms) : null}
          {full && counts.rooms ? countField(p.rooms, t("rooms"), filters.rooms) : null}

          {full ? (
            <div>
              <label htmlFor="f-orden" className={LABEL}>
                {t("sort")}
              </label>
              <select
                id="f-orden"
                name={p.sort}
                defaultValue={SORT_URL_VALUES[filters.sort]}
                className={CONTROL}
              >
                {LISTING_SORTS.filter((sort) => sort === "recent" || filters.currency).map(
                  (sort) => (
                    <option key={sort} value={SORT_URL_VALUES[sort]}>
                      {ts(sort)}
                    </option>
                  ),
                )}
              </select>
            </div>
          ) : null}

          {view === "map" ? <input type="hidden" name={VIEW_PARAM} value="mapa" /> : null}

          {full ? null : (
            <button
              type="submit"
              className="bg-primary text-on-primary hover:bg-primary/90 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md px-6 font-semibold transition-colors"
            >
              <SearchIcon />
              {t("submit")}
            </button>
          )}
        </div>
      </div>

      {full ? (
        <div className="border-line bg-background flex gap-3 border-t px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:mt-5 md:border-0 md:p-0">
          <Link
            href={listingsHref(
              { sort: LISTING_SORTS[0], page: 1 },
              locale,
              defaultLocale,
              view === "map" ? { [VIEW_PARAM]: "mapa" } : {},
            )}
            className="border-line hover:bg-surface inline-flex min-h-11 flex-[2] items-center justify-center rounded-md border px-3 font-semibold whitespace-nowrap transition-colors"
          >
            {t("clear")}
          </Link>
          <button
            type="submit"
            className="bg-primary text-on-primary hover:bg-primary/90 inline-flex min-h-11 flex-[3] items-center justify-center rounded-md px-4 font-semibold transition-colors"
          >
            {t("apply")}
          </button>
        </div>
      ) : null}
    </form>
  );
}
