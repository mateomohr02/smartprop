import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { getListingsPage } from "@/lib/api/public-listings";
import { listingsPath } from "@/lib/routes/site-routes";
import { ArrowRightIcon } from "@/modules/ui/icons";
import { ListingGrid } from "@/modules/property/components/listing-grid";
import { sectionText, type SectionComponentProps } from "../section-props";

/**
 * "Destacadas" (S1): las publicaciones con `isFeatured`, desde `GET /public/listings?featured=true` (tag
 * `tenant:<id>:listings`, asi que se actualiza con el mismo webhook que el listado). La cantidad la fija la config
 * (`maxItems`). Sin publicaciones destacadas la seccion no se dibuja (un titulo sin tarjetas no aporta).
 */
export async function FeaturedListingsSection({
  props,
  locale,
  defaultLocale,
}: SectionComponentProps<"featured_listings">) {
  const page = await getListingsPage({ sort: "recent", page: 1 }, locale, {
    featured: true,
    pageSize: props.maxItems,
  });
  if (page.items.length === 0) return null;
  const t = await getTranslations({ locale, namespace: "listings" });
  return (
    <section
      data-section="featured_listings"
      className="bg-background text-foreground pt-16 pb-16 sm:pt-20 sm:pb-24"
    >
      <div className="sp-wrap">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <h2 className="sp-title">{sectionText(props.title, locale, defaultLocale)}</h2>
          <Link
            href={listingsPath(locale, defaultLocale)}
            className="text-primary sp-link inline-flex min-h-11 items-center gap-2 font-semibold"
          >
            {t("viewAll")}
            <ArrowRightIcon width={18} height={18} />
          </Link>
        </div>
        <div className="mt-8 sm:mt-10">
          <ListingGrid
            items={page.items}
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
