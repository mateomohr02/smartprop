import type { Locale, PublicListingCardDto } from "@smartprop/shared/site";
import { mediaBaseUrl } from "@/lib/images/media-url";
import { EssentialListingCard } from "./listing-card";

/**
 * Columnas segun el lugar y la cantidad. El listado es un indice: una columna de filas anchas en escritorio y de a dos
 * en tabletas. La home reparte las destacadas para que nunca quede media fila vacia: con 1 o 2 la ficha es una fila
 * ancha; con 3 son tres columnas; con 4, cuatro (dos en pantallas medianas); con 5 o 6, tres; mas, cuatro.
 */
function columns(context: "home" | "results", count: number): string {
  if (context === "results") {
    return "grid gap-x-6 sm:grid-cols-2 sm:gap-y-9 md:grid-cols-1 md:gap-y-0 [&>li:first-child>article]:border-t-0";
  }
  if (count <= 1) return "grid max-w-4xl";
  if (count === 2) return "grid gap-x-10 lg:grid-cols-2";
  const wide =
    count === 3
      ? "lg:grid-cols-3"
      : count === 4
        ? "xl:grid-cols-4"
        : count <= 6
          ? "lg:grid-cols-3"
          : "lg:grid-cols-3 xl:grid-cols-4";
  return `grid gap-x-6 sm:grid-cols-2 sm:gap-y-9 ${wide}`;
}

/** Indice de tarjetas: filas en pantallas chicas, fichas en grilla, filas anchas en el listado de escritorio. */
export function EssentialListingGrid({
  items,
  locale,
  defaultLocale,
  heading,
  preloadFirst = false,
  context,
}: {
  items: readonly PublicListingCardDto[];
  locale: Locale;
  defaultLocale: Locale;
  heading: "h2" | "h3";
  preloadFirst?: boolean;
  context: "home" | "results";
}) {
  return (
    <ul className={columns(context, items.length)}>
      {items.map((item, index) => (
        <li key={item.id} className="@container flex">
          <EssentialListingCard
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

/** Esqueleto con la forma final del indice (filas de la misma altura minima: sin salto de layout). */
export function EssentialGridSkeleton({
  count = 6,
  context,
}: {
  count?: number;
  context: "home" | "results";
}) {
  return (
    <ul aria-hidden="true" className={columns(context, count)}>
      {Array.from({ length: count }, (_, i) => (
        <li key={i} className="@container flex">
          <div className="border-line flex w-full flex-row gap-3 border-t py-3 sm:flex-col sm:gap-0 sm:border-t-0 sm:py-0 @xl:flex-row @xl:gap-6 @xl:border-foreground @xl:border-t @xl:py-5">
            <div className="sp-skeleton min-h-[6.5rem] w-[7.5rem] shrink-0 sm:aspect-[4/3] sm:min-h-0 sm:w-full @xl:w-[17rem]" />
            <div className="flex flex-1 flex-col gap-2 sm:pt-3">
              <div className="sp-skeleton h-4 w-1/5" />
              <div className="sp-skeleton h-6 w-2/5" />
              <div className="sp-skeleton h-4 w-4/5" />
              <div className="sp-skeleton h-3 w-1/3" />
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}
