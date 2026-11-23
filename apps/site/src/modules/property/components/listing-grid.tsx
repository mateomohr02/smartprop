import type { Locale, PublicListingCardDto } from "@smartprop/shared/site";
import { mediaBaseUrl } from "@/lib/images/media-url";
import { ListingCard, type CardHeading } from "./listing-card";

const LG_COLUMNS = {
  1: "lg:grid-cols-1",
  2: "lg:grid-cols-2",
  3: "lg:grid-cols-3",
  4: "lg:grid-cols-4",
} as const;

/**
 * Columnas en escritorio para `count` tarjetas sin dejar una huerfana en la ultima fila: 3 por defecto y 4 cuando
 * con 3 sobraria una sola (4, 7, 10...). Con 1 o 2 tarjetas, una columna por tarjeta. (13 es el primer caso sin salida:
 * tanto 3 como 4 dejan una; no se da con las destacadas, que tienen tope de 12.)
 */
export function balancedColumns(count: number): keyof typeof LG_COLUMNS {
  if (count <= 1) return 1;
  if (count === 2) return 2;
  if (count % 3 === 1 && count % 4 !== 1) return 4;
  return 3;
}

/**
 * Grilla de tarjetas (1, 2 o 3 columnas segun el ancho). Arma la URL de cada portada con el cloud name del servidor.
 * Con `balanced` (secciones con pocas tarjetas, como "Destacadas") el numero de columnas en escritorio sale de la
 * cantidad (`balancedColumns`) y, en tablet (2 columnas) con una cantidad impar, la ultima tarjeta ocupa el ancho
 * completo: nunca queda una tarjeta sola a un costado.
 */
export function ListingGrid({
  items,
  locale,
  defaultLocale,
  heading,
  preloadFirst = false,
  balanced = false,
}: {
  items: readonly PublicListingCardDto[];
  locale: Locale;
  defaultLocale: Locale;
  heading: CardHeading;
  /** La primera portada es el LCP de la pagina (listado): se precarga. */
  preloadFirst?: boolean;
  /** Columnas segun la cantidad, sin tarjeta huerfana (banda de Destacadas). */
  balanced?: boolean;
}) {
  const count = items.length;
  const grid = balanced
    ? `grid gap-5 ${count > 1 ? "sm:grid-cols-2" : ""} ${LG_COLUMNS[balancedColumns(count)]}`
    : "grid gap-5 sm:grid-cols-2 lg:grid-cols-3";
  return (
    <ul className={grid}>
      {items.map((item, index) => (
        <li
          key={item.id}
          className={`flex ${balanced && count % 2 === 1 && index === count - 1 && count > 1 ? "sm:max-lg:col-span-2" : ""}`}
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
        <li key={i} className="border-line flex flex-col overflow-hidden rounded-xl border">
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
