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
import type { TemplateViews } from "@/templates/types";

const NO_FILTERS: ListingFilters = { sort: LISTING_SORTS[0], page: 1 };

/**
 * Contenedor (comportamiento) de la barra rapida de la portada: carga ubicaciones, tipos y comodidades, arma el
 * panel de filtros (`FiltersDisclosure` + `SearchForm`, D41) y se lo da a la vista de la plantilla. Solo se ve en
 * pantallas chicas; la vista decide como.
 */
export async function QuickBar({
  site,
  locale,
  template,
}: {
  site: PublicSiteDto;
  locale: Locale;
  template: Pick<TemplateViews, "QuickBar" | "Brand">;
}) {
  const def = site.locales.default;
  const [t, tl, ts, locations, types, amenities] = await Promise.all([
    getTranslations({ locale, namespace: "layout.quickBar" }),
    getTranslations({ locale, namespace: "listings" }),
    getTranslations({ locale, namespace: "search" }),
    getLocations(locale),
    getPropertyTypeOptions(locale),
    getAmenityOptions(locale),
  ]);
  const { QuickBar: View, Brand } = template;
  return (
    <View
      label={t("label")}
      mapLabel={t("map")}
      filterLabel={t("filter")}
      pendingLabel={tl("navigating")}
      mapHref={listingsHref({ sort: LISTING_SORTS[0], page: 1 }, locale, def, {
        [VIEW_PARAM]: "mapa",
      })}
      filters={
        <FiltersDisclosure
          variant="home"
          label={t("filter")}
          closeLabel={ts("closeFilters")}
          brand={<Brand site={site} locale={locale} />}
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
      }
    />
  );
}
