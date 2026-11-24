import type { Locale, PublicListingCardDto } from "@smartprop/shared/site";
import { mediaBaseUrl } from "@/lib/images/media-url";
import { EssentialListingCard } from "./listing-card";

/** Columnas por contexto: la home usa todo el ancho; el listado comparte el ancho con el panel de filtros. */
const GRID = {
  home: "grid gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3 xl:grid-cols-4",
  results: "grid gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-3",
} as const;

/** Grilla densa de tarjetas: una columna (filas) en pantallas chicas, hasta 4 en escritorio. */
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
  context: keyof typeof GRID;
}) {
  return (
    <ul className={GRID[context]}>
      {items.map((item, index) => (
        <li key={item.id} className="flex">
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

/** Esqueleto con la forma final de la grilla (misma altura minima de fila: sin salto de layout). */
export function EssentialGridSkeleton({
  count = 6,
  context,
}: {
  count?: number;
  context: keyof typeof GRID;
}) {
  return (
    <ul aria-hidden="true" className={GRID[context]}>
      {Array.from({ length: count }, (_, i) => (
        <li
          key={i}
          className="border-line flex flex-row overflow-hidden rounded-md border sm:flex-col"
        >
          <div className="sp-skeleton min-h-[7.5rem] w-[7.5rem] shrink-0 rounded-none sm:aspect-[4/3] sm:min-h-0 sm:w-full" />
          <div className="flex flex-1 flex-col gap-2 p-3">
            <div className="sp-skeleton h-3 w-1/4" />
            <div className="sp-skeleton h-5 w-1/2" />
            <div className="sp-skeleton h-4 w-4/5" />
            <div className="sp-skeleton h-3 w-1/3" />
          </div>
        </li>
      ))}
    </ul>
  );
}
