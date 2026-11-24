import { getTranslations } from "next-intl/server";
import { ApiNotFoundError } from "@/lib/api/errors";
import { getPostsPage } from "@/lib/api/public-posts";
import { blogPath } from "@/lib/routes/blog-routes";
import { classicSectionViews } from "@/templates/classic/sections";
import { sectionText, type SectionComponentProps } from "../section-props";

/**
 * "Del blog" (S1, feature `blog`; contenedor): las ultimas notas publicadas en el idioma de la pagina, desde
 * `GET /public/posts` (tag `tenant:<id>:posts`, asi que se actualiza con el mismo webhook que la lista del blog).
 * La API solo entrega esta seccion si el plan tiene la feature (`visibleSections`); la cantidad la fija la config
 * (`maxItems`). Sin notas en este idioma la seccion no se dibuja (un titulo sin tarjetas no aporta). La
 * presentacion es la `blog_latest` de la plantilla.
 */
export async function BlogLatestSection({
  props,
  locale,
  defaultLocale,
  views = classicSectionViews,
}: SectionComponentProps<"blog_latest">) {
  let page;
  try {
    page = await getPostsPage(locale, 1, props.maxItems);
  } catch (error) {
    // La feature se apago entre la config cacheada y esta lectura: la seccion desaparece, la home sigue.
    if (error instanceof ApiNotFoundError) return null;
    throw error;
  }
  if (page.items.length === 0) return null;
  const t = await getTranslations({ locale, namespace: "blog" });
  const View = views.blog_latest;
  return (
    <View
      title={sectionText(props.title, locale, defaultLocale)}
      posts={page.items}
      locale={locale}
      defaultLocale={defaultLocale}
      viewAllHref={blogPath(locale, defaultLocale)}
      viewAllLabel={t("viewAll")}
    />
  );
}
