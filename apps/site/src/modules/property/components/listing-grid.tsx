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
}: {
  items: readonly PublicListingCardDto[];
  locale: Locale;
  defaultLocale: Locale;
  heading: CardHeading;
  /** La primera portada es el LCP de la pagina (listado): se precarga. */
  preloadFirst?: boolean;
}) {
  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((item, index) => (
        <li key={item.id} className="flex">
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
