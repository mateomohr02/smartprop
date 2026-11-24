import { LISTING_SORTS, type ListingFilters } from "@smartprop/shared/site";
import { getLocations, getPropertyTypeOptions } from "@/lib/api/public-listings";
import { mediaBaseUrl } from "@/lib/images/media-url";
import { SearchForm } from "@/modules/search/components/search-form";
import { buildLocationOptions } from "@/modules/search/lib/filter-ui";
import { classicSectionViews } from "@/templates/classic/sections";
import type { SectionComponentProps } from "../section-props";

/** Vista del hero de `classic` (se exporta con el nombre historico para las pruebas). */
export { ClassicHero as HeroView } from "@/templates/classic/sections/hero";

const NO_FILTERS: ListingFilters = { sort: LISTING_SORTS[0], page: 1 };

/**
 * Hero de la home (contenedor: comportamiento). Con `showSearch` carga (por `cachedApiCall`, tags de listados y
 * ubicaciones) las ubicaciones y los tipos que hoy tienen publicaciones activas y arma la busqueda rapida
 * (`SearchForm`, un `<form method="get">` hacia el listado). La presentacion es la `hero` de la plantilla.
 */
export async function HeroSection({
  props,
  locale,
  defaultLocale,
  views = classicSectionViews,
}: SectionComponentProps<"hero">) {
  const [locations, types] = props.showSearch
    ? await Promise.all([getLocations(locale), getPropertyTypeOptions(locale)])
    : [null, null];
  const View = views.hero;
  return (
    <View
      props={props}
      locale={locale}
      defaultLocale={defaultLocale}
      imageSrc={props.backgroundImage ? mediaBaseUrl(props.backgroundImage.cloudinaryId) : null}
      search={
        locations && types ? (
          <SearchForm
            variant="hero"
            filters={NO_FILTERS}
            locale={locale}
            defaultLocale={defaultLocale}
            locationOptions={buildLocationOptions(locations)}
            types={types}
          />
        ) : null
      }
    />
  );
}
