import Link from "next/link";
import { ArrowRightIcon } from "@/modules/ui/icons";
import { ListingGrid } from "@/modules/property/components/listing-grid";
import type { FeaturedListingsViewProps } from "../../types";

/** "Destacadas" (S1): titulo, enlace «Ver todas» y la grilla balanceada (sin tarjeta huerfana). */
export function ClassicFeaturedListings({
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
      className="bg-background text-foreground pt-16 pb-16 sm:pt-20 sm:pb-24"
    >
      <div className="sp-wrap">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <h2 className="sp-title">{title}</h2>
          <Link
            href={viewAllHref}
            className="text-primary sp-link inline-flex min-h-11 items-center gap-2 font-semibold"
          >
            {viewAllLabel}
            <ArrowRightIcon width={18} height={18} />
          </Link>
        </div>
        <div className="mt-8 sm:mt-10">
          <ListingGrid
            items={items}
            locale={locale}
            defaultLocale={defaultLocale}
            heading="h3"
            balanced
          />
        </div>
      </div>
    </section>
  );
}
