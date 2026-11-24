import { mediaBaseUrl } from "@/lib/images/media-url";
import type { FeaturedListingsViewProps } from "../../types";
import { EditorialListingCard } from "../listing-card";
import { ArrowLink, ED_WRAP, SectionHead } from "../ui";

/**
 * Colocacion de la tarjeta `index` de `count` en la grilla de 12 columnas (>= 1024 px): bloques de tres, una grande
 * (7), una vertical (5, desplazada hacia abajo) y una a todo el ancho; si la ultima quedaria sola en su fila ocupa toda la fila. En pantallas
 * chicas todas van a una columna. `--ed-ratio` lo lee la tarjeta para fijar la proporcion de la foto.
 */
function place(index: number, count: number): string {
  const slot = index % 3;
  const alone = index === count - 1 && slot === 0;
  if (alone || slot === 2)
    return "lg:col-span-12 lg:[--ed-title:2.125rem] [--ed-ratio:4/5] md:[--ed-ratio:16/9] lg:[--ed-ratio:21/9]";
  if (slot === 0)
    return "lg:col-span-7 lg:self-start lg:[--ed-title:2.125rem] [--ed-ratio:4/5] md:[--ed-ratio:5/4]";
  return "lg:col-span-5 lg:self-start lg:pt-28 [--ed-ratio:4/5]";
}

/** Destacadas: titular con filete, enlace «Ver todas» y las tarjetas en una grilla asimetrica (la vertical baja un poco, como en una doble pagina). */
export function EditorialFeaturedListings({
  title,
  items,
  locale,
  defaultLocale,
  viewAllHref,
  viewAllLabel,
}: FeaturedListingsViewProps) {
  return (
    <section
      data-section="featured_listings"
      className="bg-background text-foreground py-20 sm:py-28 lg:py-32"
    >
      <div className={ED_WRAP}>
        <SectionHead title={title}>
          <ArrowLink href={viewAllHref}>{viewAllLabel}</ArrowLink>
        </SectionHead>
        <ul className="mt-12 grid gap-x-10 gap-y-16 md:grid-cols-2 lg:mt-16 lg:grid-cols-12 lg:gap-x-12 lg:gap-y-24">
          {items.map((item, index) => (
            <li
              key={item.id}
              className={`flex ${place(index, items.length)} ${index % 3 === 2 || (index === items.length - 1 && index % 3 === 0) ? "md:col-span-2" : ""}`}
            >
              <EditorialListingCard
                item={item}
                imageSrc={item.cover ? mediaBaseUrl(item.cover.cloudinaryId) : null}
                locale={locale}
                defaultLocale={defaultLocale}
                heading="h3"
              />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
