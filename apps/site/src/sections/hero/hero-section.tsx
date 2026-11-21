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
 * lleva una capa oscura para que el texto sobre ella cumpla el contraste; sin imagen el fondo es el color primario
 * del tema. `search` es el buscador (un `<form method="get">` hacia el listado): una tarjeta blanca que se apoya
 * sobre el borde inferior de la foto y cuya mitad de abajo cae sobre una banda del color primario, la misma que
 * sigue con "Destacadas".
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
    <section data-section="hero" {...(hasSearch ? { "data-has-search": "" } : {})}>
      <div
        className={`relative isolate overflow-hidden px-4 pt-14 text-center sm:pt-24 ${
          imageSrc
            ? "bg-primary text-on-primary"
            : "text-foreground bg-[color-mix(in_srgb,var(--color-primary)_7%,var(--color-background))]"
        } ${hasSearch ? "pb-36 sm:pb-40" : "pb-14 sm:pb-24"}`}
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
        <div className="mx-auto max-w-4xl">
          <h1
            className={`text-[1.875rem] leading-[1.12] font-bold text-balance sm:text-5xl lg:text-6xl ${
              imageSrc ? "text-background" : ""
            }`}
          >
            {sectionText(props.headline, locale, defaultLocale)}
          </h1>
          {subheadline ? (
            <p
              className={`mx-auto mt-4 max-w-xl text-base text-balance sm:text-xl ${imageSrc ? "text-background/90" : "text-foreground/80"}`}
            >
              {subheadline}
            </p>
          ) : null}
        </div>
      </div>
      {search ? (
        <div className="relative isolate -mt-28 px-4 pb-10 sm:-mt-24 sm:pb-12">
          <div
            aria-hidden="true"
            className="bg-primary absolute inset-x-0 top-28 bottom-0 -z-10 sm:top-24"
          />
          <div className="bg-background text-foreground mx-auto max-w-xl rounded-lg p-3.5 shadow-lg sm:p-5 lg:max-w-6xl">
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
