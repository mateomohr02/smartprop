import type { SectionComponentProps } from "../section-props";

/**
 * "Destacadas": ocupa su lugar en el registro. Las tarjetas dependen de `GET /public/listings` y de la
 * tarjeta de propiedad (S2), que llegan en M4-04; hasta entonces no dibuja nada (la seccion no rompe la home).
 */
export function FeaturedListingsSection(_props: SectionComponentProps<"featured_listings">) {
  return null;
}
