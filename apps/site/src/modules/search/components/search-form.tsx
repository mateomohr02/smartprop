import {
  FINANCING_URL_VALUE,
  LISTING_SORTS,
  LISTING_URL_PARAMS,
  MAX_FILTER_AMENITIES,
  MAX_FILTER_COUNT,
  MAX_FILTER_PRICE,
  MAX_FILTER_SURFACE_M2,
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
import { ChevronDownIcon, SearchIcon } from "@/modules/ui/icons";
import { LocationField } from "./location-field";
import { OpenFiltersButton } from "./open-filters-button";

const CONTROL = "sp-control";
const LABEL = "mb-1.5 block text-sm font-semibold";
const HERO_LABEL = "text-muted mb-1.5 block text-[0.8125rem] font-semibold";
const COUNT_CHOICES = Array.from({ length: Math.min(5, MAX_FILTER_COUNT) }, (_, i) => i + 1);
/** Cuadro de seleccion de una comodidad o del filtro de financiacion: el area entera es tocable (44 px). */
const CHECK_ROW =
  "hover:bg-surface flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 text-sm transition-colors";
const CHECK_BOX = "accent-primary size-5 shrink-0";
/**
 * Botones del pie del panel de filtros: el panel mide 19rem y recorta lo que sobresale (`overflow-hidden`). Con el
 * padding comun de `sp-btn` y una fuente mas ancha (la de reserva de Linux), «Limpiar filtros» no se podia achicar y
 * empujaba «Aplicar» fuera del borde. Menos padding horizontal y `min-w-0` (el texto puede partirse) lo evitan.
 */
const FOOTER_BTN = "min-w-0 px-3 text-center";

/**
 * Formulario de busqueda (S1 buscador rapido de la portada y S2 filtros). Es un `<form method="get">` que apunta al
 * listado: funciona sin JavaScript y los filtros quedan en la URL (compartibles e indexables, D8). Los parametros sin
 * valor se descartan despues con el 301 a la URL canonica (`proxy.ts`), que tambien junta las comodidades repetidas en
 * un solo parametro. Los filtros de ambientes, dormitorios y banos se muestran segun el tipo elegido (decision del
 * humano). El panel de filtros se arma en grupos (`sp-filter-group`): un filtro nuevo es un grupo mas.
 */
export function SearchForm({
  variant,
  filters,
  locale,
  defaultLocale,
  locationOptions,
  types,
  amenities = [],
  view = "list",
}: {
  /** `hero`: busqueda rapida (operacion, tipo, ubicacion). `filters`: el panel completo del listado. */
  variant: "hero" | "filters";
  filters: ListingFilters;
  locale: Locale;
  defaultLocale: Locale;
  locationOptions: readonly LocationOption[];
  types: readonly PublicRef[];
  /** Comodidades del catalogo con publicaciones activas (solo el panel de filtros). */
  amenities?: readonly PublicRef[];
  view?: ListingView;
}) {
  const t = useTranslations("search");
  const to = useTranslations("operation");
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
  const typeField = (
    <div>
      <label htmlFor={full ? "f-tipo" : "h-tipo"} className={full ? LABEL : HERO_LABEL}>
        {t("type")}
      </label>
      <select
        id={full ? "f-tipo" : "h-tipo"}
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
  );
  const locationField = (
    <LocationField
      labelClassName={full ? LABEL : HERO_LABEL}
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
  );
  const viewField = view === "map" ? <input type="hidden" name={VIEW_PARAM} value="mapa" /> : null;

  if (!full) {
    // Portada: la operacion es un control segmentado (radios nativos: funciona sin JavaScript). "Todas" es el valor
    // inicial y viaja vacio (la URL canonica lo descarta).
    const selectedOperation = filters.operation ? OPERATION_URL_VALUES[filters.operation] : "";
    const operations: ReadonlyArray<{ value: string; label: string }> = [
      { value: "", label: t("anyOperation") },
      ...LISTING_OPERATIONS.map((op) => ({ value: OPERATION_URL_VALUES[op], label: to(op) })),
    ];
    return (
      <form
        method="get"
        action={listingsPath(locale, defaultLocale)}
        role="search"
        aria-label={t("label")}
      >
        <fieldset className="min-w-0">
          <legend className="sr-only">{t("operation")}</legend>
          <div className="bg-surface grid grid-cols-2 gap-1 rounded-lg p-1 sm:inline-grid sm:grid-cols-4">
            {operations.map((operation) => (
              <label key={operation.value || "all"} className="relative flex cursor-pointer">
                <input
                  type="radio"
                  name={p.operation}
                  value={operation.value}
                  defaultChecked={operation.value === selectedOperation}
                  className="peer sr-only"
                />
                <span className="hover:bg-background/70 peer-checked:bg-primary peer-checked:text-on-primary peer-focus-visible:outline-foreground flex min-h-11 w-full items-center justify-center rounded-md px-3.5 text-center text-sm leading-tight font-semibold transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 sm:whitespace-nowrap">
                  {operation.label}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="mt-4 grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto] lg:gap-4">
          {typeField}
          {locationField}
          <button
            type="submit"
            className="sp-btn sp-btn-primary w-full sm:col-span-2 lg:col-span-1"
          >
            <SearchIcon />
            {t("submit")}
          </button>
        </div>
        {viewField}
        {/* Solo en pantallas chicas: abre el panel completo (la hoja del QuickBar) sin salir de la portada. */}
        <div className="mt-3 md:hidden">
          <OpenFiltersButton label={t("moreFilters")} />
        </div>
      </form>
    );
  }

  return (
    <form
      method="get"
      action={listingsPath(locale, defaultLocale)}
      role="search"
      aria-label={t("label")}
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-5 pb-8 md:p-5 md:pb-6">
        <div className="sp-filter-group">
          <div className="grid gap-4">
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
            {typeField}
            {locationField}
          </div>
        </div>

        <fieldset className="sp-filter-group min-w-0">
          <legend className="float-left mb-3 w-full">{t("price")}</legend>
          <div className="clear-both grid grid-cols-2 gap-2">
            <div className="col-span-2">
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
          <p className="text-muted mt-2 text-xs">{t("currencyHint")}</p>
        </fieldset>

        <div className="sp-filter-group">
          <div className="grid grid-cols-2 gap-x-3 gap-y-4">
            {counts.bedrooms ? countField(p.bedrooms, t("bedrooms"), filters.bedrooms) : null}
            {counts.rooms ? countField(p.rooms, t("rooms"), filters.rooms) : null}
            {counts.bedrooms || counts.rooms
              ? countField(p.bathrooms, t("bathrooms"), filters.bathrooms)
              : null}
            <div className={counts.bedrooms || counts.rooms ? "" : "col-span-2"}>
              <label htmlFor="f-sup" className={LABEL}>
                {t("surfaceMin")}
              </label>
              <input
                id="f-sup"
                name={p.totalM2Min}
                type="number"
                inputMode="numeric"
                min={1}
                max={MAX_FILTER_SURFACE_M2}
                step={1}
                placeholder={t("surfacePlaceholder")}
                defaultValue={filters.totalM2Min ?? ""}
                className={CONTROL}
              />
            </div>
          </div>
        </div>

        <div className="sp-filter-group">
          <label htmlFor="f-expensas" className={LABEL}>
            {t("expensesMax")}
          </label>
          <input
            id="f-expensas"
            name={p.expensesMax}
            type="number"
            inputMode="numeric"
            min={0}
            max={MAX_FILTER_PRICE}
            step={1}
            placeholder={t("expensesPlaceholder")}
            defaultValue={filters.expensesMax ?? ""}
            className={CONTROL}
          />
          <label className={`${CHECK_ROW} mt-3 -ml-2`}>
            <input
              type="checkbox"
              name={p.financing}
              value={FINANCING_URL_VALUE}
              defaultChecked={filters.financing === true}
              className={CHECK_BOX}
            />
            {t("financing")}
          </label>
        </div>

        {amenities.length > 0 ? (
          <details className="sp-filter-group" open={(filters.amenities?.length ?? 0) > 0}>
            <summary>
              {t("amenities")}
              <ChevronDownIcon className="text-muted transition-transform" />
            </summary>
            <p className="text-muted mt-1 mb-2 text-xs">
              {t("amenitiesHint", { max: MAX_FILTER_AMENITIES })}
            </p>
            <ul className="grid gap-x-2 sm:grid-cols-1 lg:grid-cols-1">
              {amenities.map((amenity) => (
                <li key={amenity.slug}>
                  <label className={`${CHECK_ROW} -ml-2`}>
                    <input
                      type="checkbox"
                      name={p.amenities}
                      value={amenity.slug}
                      defaultChecked={filters.amenities?.includes(amenity.slug) ?? false}
                      className={CHECK_BOX}
                    />
                    {amenity.name}
                  </label>
                </li>
              ))}
            </ul>
          </details>
        ) : null}

        {/* El orden se elige en la barra del listado (`SortSelect`); aca solo se conserva al aplicar filtros. */}
        <input type="hidden" name={p.sort} value={SORT_URL_VALUES[filters.sort]} />
        {viewField}
      </div>

      <div className="border-line bg-background flex shrink-0 gap-3 border-t px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:px-5">
        <Link
          href={listingsHref(
            { sort: LISTING_SORTS[0], page: 1 },
            locale,
            defaultLocale,
            view === "map" ? { [VIEW_PARAM]: "mapa" } : {},
          )}
          prefetch={false}
          className={`sp-btn sp-btn-outline flex-[2] ${FOOTER_BTN}`}
        >
          {t("clear")}
        </Link>
        <button type="submit" className={`sp-btn sp-btn-primary flex-[3] ${FOOTER_BTN}`}>
          {t("apply")}
        </button>
      </div>
    </form>
  );
}
