import type { Locale, PublicListingCardDto } from "@smartprop/shared/site";
import { mediaBaseUrl } from "@/lib/images/media-url";
import { ListingCard, type CardHeading } from "./listing-card";

/** Grilla de tarjetas (1, 2 o 3 columnas segun el ancho). Arma la URL de cada portada con el cloud name del servidor. */
export function ListingGrid({
  items,
  locale,
  defaultLocale,
  heading,
  preloadFirst = false,
  centered = false,
}: {
  items: readonly PublicListingCardDto[];
  locale: Locale;
  defaultLocale: Locale;
  heading: CardHeading;
  /** La primera portada es el LCP de la pagina (listado): se precarga. */
  preloadFirst?: boolean;
  /** Con menos tarjetas que columnas, las filas incompletas quedan centradas bajo el titulo (banda de Destacadas). */
  centered?: boolean;
}) {
  return (
    <ul
      className={
        centered
          ? "flex flex-wrap justify-center gap-5"
          : "grid gap-5 sm:grid-cols-2 lg:grid-cols-3"
      }
    >
      {items.map((item, index) => (
        <li
          key={item.id}
          className={
            centered
              ? "flex w-full sm:w-[calc((100%-1.25rem)/2)] lg:w-[calc((100%-2.5rem)/3)]"
              : "flex"
          }
        >
          <ListingCard
            item={item}
            imageSrc={item.cover ? mediaBaseUrl(item.cover.cloudinaryId) : null}
            locale={locale}
            defaultLocale={defaultLocale}
            heading={heading}
            preload={preloadFirst && index === 0}
          />
        </li>
      ))}
    </ul>
  );
}

/** Esqueleto del listado: las mismas tarjetas con su forma final (sin salto de layout al llegar los datos). */
export function ListingGridSkeleton({ count = 6 }: { count?: number }) {
  return (
    <ul aria-hidden="true" className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: count }, (_, i) => (
        <li key={i} className="border-line flex flex-col overflow-hidden rounded-lg border">
          <div className="sp-skeleton aspect-[4/3] rounded-none" />
          <div className="flex flex-col gap-2 p-4">
            <div className="sp-skeleton h-8 w-1/3" />
            <div className="sp-skeleton h-5 w-4/5" />
            <div className="sp-skeleton h-4 w-1/2" />
            <div className="border-line mt-2 border-t pt-3">
              <div className="sp-skeleton h-4 w-2/3" />
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}
