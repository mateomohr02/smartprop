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
      className="bg-background text-foreground px-4 py-14 sm:py-20"
    >
      <div className="mx-auto max-w-6xl">
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
          <h2 className="text-2xl font-bold sm:text-4xl">
            {sectionText(props.title, locale, defaultLocale)}
          </h2>
          <Link
            href={listingsPath(locale, defaultLocale)}
            className="text-primary hover:text-primary/80 inline-flex min-h-11 items-center gap-1.5 font-semibold underline-offset-4 transition-colors hover:underline"
          >
            {t("viewAll")}
            <ArrowRightIcon width={18} height={18} />
          </Link>
        </div>
        <div className="mt-6 sm:mt-8">
          <ListingGrid
            items={page.items}
            locale={locale}
            defaultLocale={defaultLocale}
            heading="h3"
          />
        </div>
      </div>
    </section>
  );
}
