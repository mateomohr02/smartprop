import {
  LISTING_SORTS,
  type ListingFilters,
  type Locale,
  type PublicSiteDto,
} from "@smartprop/shared/site";
import { getTranslations } from "next-intl/server";
import { getAmenityOptions, getLocations, getPropertyTypeOptions } from "@/lib/api/public-listings";
import { FiltersDisclosure } from "@/modules/search/components/filters-disclosure";
import { SearchForm } from "@/modules/search/components/search-form";
import { buildLocationOptions, listingsHref, VIEW_PARAM } from "@/modules/search/lib/filter-ui";
import { MapIcon } from "@/modules/ui/icons";
import { PendingLink } from "@/modules/ui/components/pending-link";
import { BrandMark } from "./brand-mark";

const NO_FILTERS: ListingFilters = { sort: LISTING_SORTS[0], page: 1 };

/**
 * Barra de dos acciones bajo la cabecera, solo en pantallas chicas. «Ver mapa» lleva al listado en la vista de mapa
 * (`?vista=mapa`) y muestra su estado pendiente al instante. «Filtrar» abre AHI MISMO, en la portada, el panel
 * completo de filtros (el mismo formulario del listado, D41): al aplicar, el formulario GET navega al listado con
 * los filtros en la URL. Antes llevaba al listado y habia que tocar «Filtros» de nuevo.
 */
export async function QuickBar({ site, locale }: { site: PublicSiteDto; locale: Locale }) {
  const def = site.locales.default;
  const [t, tl, ts, locations, types, amenities] = await Promise.all([
    getTranslations({ locale, namespace: "layout.quickBar" }),
    getTranslations({ locale, namespace: "listings" }),
    getTranslations({ locale, namespace: "search" }),
    getLocations(locale),
    getPropertyTypeOptions(locale),
    getAmenityOptions(locale),
  ]);
  return (
    <nav aria-label={t("label")} className="bg-surface border-line border-b py-2.5 md:hidden">
      <div className="sp-wrap flex gap-3">
        <div className="flex-1">
          <PendingLink
            href={listingsHref({ sort: LISTING_SORTS[0], page: 1 }, locale, def, {
              [VIEW_PARAM]: "mapa",
            })}
            pendingLabel={tl("navigating")}
            className="sp-btn sp-btn-outline sp-btn-sm w-full"
          >
            <MapIcon />
            {t("map")}
          </PendingLink>
        </div>
        <FiltersDisclosure
          variant="home"
          label={t("filter")}
          closeLabel={ts("closeFilters")}
          brand={<BrandMark site={site} locale={locale} />}
        >
          <SearchForm
            variant="filters"
            filters={NO_FILTERS}
            locale={locale}
            defaultLocale={def}
            locationOptions={buildLocationOptions(locations)}
            types={types}
            amenities={amenities}
          />
        </FiltersDisclosure>
      </div>
    </nav>
  );
}
