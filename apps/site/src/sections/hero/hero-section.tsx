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
  const hasSearch = Boolean(search);
  return (
    <section data-section="hero">
      <div
        className={`bg-primary text-on-primary relative isolate overflow-hidden px-4 pt-12 sm:pt-24 ${
          hasSearch ? "pb-28 sm:pb-36" : "pb-12 sm:pb-24"
        }`}
      >
        {imageSrc ? (
          <>
            <Image
              src={imageSrc}
              alt=""
              fill
              sizes="100vw"
              preload
              className="-z-20 object-cover"
            />
            <div aria-hidden="true" className="bg-foreground/60 absolute inset-0 -z-10" />
          </>
        ) : null}
        <div className="mx-auto max-w-6xl">
          <h1
            className={`max-w-3xl text-[2rem] leading-[1.1] font-bold text-balance sm:text-6xl ${
              imageSrc ? "text-background" : ""
            }`}
          >
            {sectionText(props.headline, locale, defaultLocale)}
          </h1>
          {subheadline ? (
            <p
              className={`mt-4 max-w-xl text-base sm:text-xl ${imageSrc ? "text-background/90" : "opacity-90"}`}
            >
              {subheadline}
            </p>
          ) : null}
        </div>
      </div>
      {search ? (
        <div className="relative z-10 -mt-20 px-4 sm:-mt-24">
          <div className="bg-background text-foreground border-line mx-auto max-w-6xl rounded-lg border p-4 shadow-md sm:p-6">
            {search}
          </div>
        </div>
      ) : null}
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
