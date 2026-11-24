import type { FeaturedListingsViewProps } from "../../types";
import { EssentialListingGrid } from "../listing-grid";
import { SectionHead, WRAP } from "../parts";

/** "Destacadas": titulo con filete, «Ver todas» y la grilla densa de tarjetas. */
export function EssentialFeaturedListings({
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
      className="bg-background text-foreground pt-10 sm:pt-14"
    >
      <div className={WRAP}>
        <SectionHead title={title} href={viewAllHref} label={viewAllLabel} />
        <div className="mt-4 sm:mt-5">
          <EssentialListingGrid
            items={items}
            locale={locale}
            defaultLocale={defaultLocale}
            heading="h3"
            context="home"
          />
        </div>
      </div>
    </section>
  );
}
