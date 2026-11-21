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
      className="bg-primary text-on-primary px-4 pt-14 pb-16 sm:pt-20 sm:pb-24 [[data-has-search]+&]:pt-2 sm:[[data-has-search]+&]:pt-4"
    >
      <div className="mx-auto max-w-6xl">
        <h2 className="text-center text-2xl font-bold sm:text-4xl">
          {sectionText(props.title, locale, defaultLocale)}
        </h2>
        <div className="mt-8 sm:mt-10">
          <ListingGrid
            items={page.items}
            locale={locale}
            defaultLocale={defaultLocale}
            heading="h3"
            centered
          />
        </div>
        <div className="mt-8 flex justify-center">
          <Link
            href={listingsPath(locale, defaultLocale)}
            className="border-on-primary/60 hover:bg-on-primary/12 inline-flex min-h-12 items-center gap-2 rounded-md border px-6 font-semibold transition-colors"
          >
            {t("viewAll")}
            <ArrowRightIcon width={18} height={18} />
          </Link>
        </div>
      </div>
    </section>
  );
}
