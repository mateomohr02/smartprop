import { getTranslations } from "next-intl/server";
import { getListingsPage } from "@/lib/api/public-listings";
import { listingsPath } from "@/lib/routes/site-routes";
import { classicSectionViews } from "@/templates/classic/sections";
import { sectionText, type SectionComponentProps } from "../section-props";

/**
 * "Destacadas" (S1, contenedor): las publicaciones con `isFeatured`, desde `GET /public/listings?featured=true` (tag
 * `tenant:<id>:listings`, asi que se actualiza con el mismo webhook que el listado). La cantidad la fija la config
 * (`maxItems`). Sin publicaciones destacadas la seccion no se dibuja (un titulo sin tarjetas no aporta). La
 * presentacion es la `featured_listings` de la plantilla.
 */
export async function FeaturedListingsSection({
  props,
  locale,
  defaultLocale,
  views = classicSectionViews,
}: SectionComponentProps<"featured_listings">) {
  const page = await getListingsPage({ sort: "recent", page: 1 }, locale, {
    featured: true,
    pageSize: props.maxItems,
  });
  if (page.items.length === 0) return null;
  const t = await getTranslations({ locale, namespace: "listings" });
  const View = views.featured_listings;
  return (
    <View
      title={sectionText(props.title, locale, defaultLocale)}
      items={page.items}
      locale={locale}
      defaultLocale={defaultLocale}
      viewAllHref={listingsPath(locale, defaultLocale)}
      viewAllLabel={t("viewAll")}
    />
  );
}
