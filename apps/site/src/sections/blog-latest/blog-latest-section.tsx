import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ApiNotFoundError } from "@/lib/api/errors";
import { getPostsPage } from "@/lib/api/public-posts";
import { blogPath } from "@/lib/routes/blog-routes";
import { ArrowRightIcon } from "@/modules/ui/icons";
import { PostGrid } from "@/modules/blog/components/post-card";
import { sectionText, type SectionComponentProps } from "../section-props";

/**
 * "Del blog" (S1, feature `blog`): las ultimas notas publicadas en el idioma de la pagina, desde
 * `GET /public/posts` (tag `tenant:<id>:posts`, asi que se actualiza con el mismo webhook que la lista del blog).
 * La API solo entrega esta seccion si el plan tiene la feature (`visibleSections`); la cantidad la fija la config
 * (`maxItems`). Sin notas en este idioma la seccion no se dibuja (un titulo sin tarjetas no aporta).
 */
export async function BlogLatestSection({
  props,
  locale,
  defaultLocale,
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
  return (
    <section data-section="blog_latest" className="bg-surface text-foreground px-4 py-14 sm:py-20">
      <div className="mx-auto max-w-6xl">
        <h2 className="text-center text-2xl font-bold sm:text-4xl">
          {sectionText(props.title, locale, defaultLocale)}
        </h2>
        <div className="mt-8 sm:mt-10">
          <PostGrid posts={page.items} locale={locale} defaultLocale={defaultLocale} heading="h3" />
        </div>
        <div className="mt-8 flex justify-center">
          <Link
            href={blogPath(locale, defaultLocale)}
            className="border-foreground/40 hover:bg-background inline-flex min-h-12 items-center gap-2 rounded-md border px-6 font-semibold transition-colors"
          >
            {t("viewAll")}
            <ArrowRightIcon width={18} height={18} />
          </Link>
        </div>
      </div>
    </section>
  );
}
