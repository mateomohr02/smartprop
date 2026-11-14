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
import { useTranslations } from "next-intl";
import { listingsPath } from "@/lib/routes/site-routes";
import {
  countFiltersForType,
  locationValue,
  VIEW_PARAM,
  type ListingView,
  type LocationOption,
} from "../lib/filter-ui";
import { LocationField } from "./location-field";

const CONTROL =
  "border-foreground/50 bg-background text-foreground min-h-11 w-full rounded-md border px-3";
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
      <label htmlFor={`f-${name}`} className="mb-1 block text-sm font-semibold">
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

  return (
    <form
      method="get"
      action={listingsPath(locale, defaultLocale)}
      role="search"
      aria-label={t("label")}
      className={
        full
          ? "flex flex-col gap-4"
          : "grid gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(4,1fr)_auto] lg:items-end"
      }
    >
      <div>
        <label htmlFor="f-operacion" className="mb-1 block text-sm font-semibold">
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
        <label htmlFor="f-tipo" className="mb-1 block text-sm font-semibold">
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
          <legend className="mb-1 block text-sm font-semibold">{t("price")}</legend>
          <div className="grid grid-cols-[5.5rem_1fr_1fr] gap-2">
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
          <p className="mt-1 text-xs">{t("currencyHint")}</p>
        </fieldset>
      ) : null}

      {counts.bedrooms ? countField(p.bedrooms, t("bedrooms"), filters.bedrooms) : null}
      {full && counts.rooms ? countField(p.rooms, t("rooms"), filters.rooms) : null}

      {full ? (
        <div>
          <label htmlFor="f-orden" className="mb-1 block text-sm font-semibold">
            {t("sort")}
          </label>
          <select
            id="f-orden"
            name={p.sort}
            defaultValue={SORT_URL_VALUES[filters.sort]}
            className={CONTROL}
          >
            {LISTING_SORTS.filter((sort) => sort === "recent" || filters.currency).map((sort) => (
              <option key={sort} value={SORT_URL_VALUES[sort]}>
                {ts(sort)}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {view === "map" ? <input type="hidden" name={VIEW_PARAM} value="mapa" /> : null}

      <button
        type="submit"
        className="bg-primary text-on-primary min-h-11 rounded-md px-6 font-semibold"
      >
        {full ? t("apply") : t("submit")}
      </button>
    </form>
  );
}
