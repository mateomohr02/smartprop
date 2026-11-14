import {
  LISTING_SORTS,
  type HeroProps,
  type ListingFilters,
  type Locale,
} from "@smartprop/shared/site";
import Image from "next/image";
import type { ReactNode } from "react";
import { getLocations, getPropertyTypeOptions } from "@/lib/api/public-listings";
import { mediaBaseUrl } from "@/lib/images/media-url";
import { SearchForm } from "@/modules/search/components/search-form";
import { buildLocationOptions } from "@/modules/search/lib/filter-ui";
import { sectionText, type SectionComponentProps } from "../section-props";

const NO_FILTERS: ListingFilters = { sort: LISTING_SORTS[0], page: 1 };

/**
 * Hero (S1), solo presentacion. Es el `h1` de la home. Con imagen de fondo (Cloudinary, es el LCP: se precarga)
 * lleva una capa del color primario para que el texto sobre ella cumpla el contraste; sin imagen el fondo es el
 * color primario del tema. `search` es el buscador (un `<form method="get">` hacia el listado).
 */
export function HeroView({
  props,
  locale,
  defaultLocale,
  imageSrc,
  search,
}: {
  props: HeroProps;
  locale: Locale;
  defaultLocale: Locale;
  imageSrc: string | null;
  search: ReactNode;
}) {
  const subheadline = sectionText(props.subheadline, locale, defaultLocale);
  return (
    <section
      data-section="hero"
      className="bg-primary text-on-primary relative isolate overflow-hidden px-4 py-14 sm:py-24"
    >
      {imageSrc ? (
        <>
          <Image src={imageSrc} alt="" fill sizes="100vw" preload className="-z-20 object-cover" />
          <div aria-hidden="true" className="bg-primary/85 absolute inset-0 -z-10" />
        </>
      ) : null}
      <div className="mx-auto max-w-6xl">
        <h1 className="text-3xl font-bold text-balance sm:text-5xl">
          {sectionText(props.headline, locale, defaultLocale)}
        </h1>
        {subheadline ? <p className="mt-4 max-w-2xl text-lg">{subheadline}</p> : null}
        {search ? (
          <div className="bg-background text-foreground mt-8 rounded-md p-4 shadow-lg">
            {search}
          </div>
        ) : null}
      </div>
    </section>
  );
}

/**
 * Hero de la home. Con `showSearch` carga (por `cachedApiCall`, tags de listados y ubicaciones) las ubicaciones y los
 * tipos que hoy tienen publicaciones activas para el buscador.
 */
export async function HeroSection({ props, locale, defaultLocale }: SectionComponentProps<"hero">) {
  const [locations, types] = props.showSearch
    ? await Promise.all([getLocations(locale), getPropertyTypeOptions(locale)])
    : [null, null];
  return (
    <HeroView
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
