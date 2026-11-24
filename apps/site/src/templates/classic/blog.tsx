import Image from "next/image";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ShareButtons } from "@/modules/blog/components/share-buttons";
import { PostGrid } from "@/modules/blog/components/post-card";
import { TiptapContent } from "@/modules/blog/components/tiptap-content";
import { formatPostDate } from "@/modules/blog/lib/format-date";
import { mediaBaseUrl } from "@/lib/images/media-url";
import { ArrowLeftIcon } from "@/modules/ui/icons";
import type { BlogIndexViewProps, BlogPostViewProps } from "../types";

const PAGER_LINK =
  "border-line hover:bg-surface inline-flex min-h-11 items-center rounded-md border px-5 font-semibold transition-colors";

/** Lista del blog (S5): titulo, grilla de notas (o el aviso de que no hay) y paginacion con enlaces reales. */
export function ClassicBlogIndex({
  posts,
  locale,
  defaultLocale,
  page,
  totalPages,
  prevHref,
  nextHref,
}: BlogIndexViewProps) {
  const t = useTranslations("blog");
  return (
    <div className="mx-auto max-w-6xl px-4 pt-8 pb-12 sm:pt-12">
      <h1 className="text-3xl font-bold sm:text-4xl">{t("title")}</h1>
      {posts.length === 0 ? (
        <p className="text-muted mt-6">{t("empty")}</p>
      ) : (
        <div className="mt-6">
          <PostGrid
            posts={posts}
            locale={locale}
            defaultLocale={defaultLocale}
            heading="h2"
            preloadFirst
          />
        </div>
      )}
      {totalPages > 1 ? (
        <nav aria-label={t("pagination")} className="mt-8 flex items-center justify-between gap-4">
          {prevHref ? (
            <Link href={prevHref} rel="prev" className={PAGER_LINK}>
              {t("prev")}
            </Link>
          ) : (
            <span />
          )}
          <p className="sp-num text-muted text-sm">{t("page", { page, pages: totalPages })}</p>
          {nextHref ? (
            <Link href={nextHref} rel="next" className={PAGER_LINK}>
              {t("next")}
            </Link>
          ) : (
            <span />
          )}
        </nav>
      ) : null}
    </div>
  );
}

const BODY_CLASS =
  "mt-8 text-lg leading-relaxed [&_a]:text-primary [&_a]:underline [&_blockquote]:border-line [&_blockquote]:my-6 [&_blockquote]:border-l-2 [&_blockquote]:pl-4 [&_blockquote]:italic [&_h2]:mt-10 [&_h2]:text-2xl [&_h2]:font-semibold [&_h3]:mt-8 [&_h3]:text-xl [&_h3]:font-semibold [&_hr]:my-8 [&_li]:my-1 [&_ol]:my-4 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-4 [&_ul]:my-4 [&_ul]:list-disc [&_ul]:pl-6";

/**
 * Nota del blog (S5): portada, titulo, fecha, cuerpo (`TiptapContent`, lista blanca), compartir y otros idiomas. El
 * autor no se muestra (decision de M7).
 */
export function ClassicBlogPost({
  post,
  locale,
  backHref,
  listingsHref,
  coverSrc,
  siteHost,
  otherLanguages,
  pageUrl,
  renderListing,
}: BlogPostViewProps) {
  const t = useTranslations("blog");
  const tp = useTranslations("property");
  const tc = useTranslations("listings");
  return (
    <article className="mx-auto max-w-[720px] px-4 pt-3 pb-14">
      <Link
        href={backHref}
        className="text-muted hover:text-foreground inline-flex min-h-11 items-center gap-1.5 text-sm font-medium transition-colors"
      >
        <ArrowLeftIcon width={18} height={18} />
        {t("back")}
      </Link>

      {coverSrc ? (
        <div className="bg-surface relative mt-2 aspect-[16/9] overflow-hidden rounded-lg">
          <Image
            src={coverSrc}
            alt={post.cover?.alt ?? ""}
            fill
            preload
            sizes="(min-width: 768px) 720px, 100vw"
            className="object-cover"
          />
        </div>
      ) : null}

      <header className="mt-6">
        <h1 className="text-[1.75rem] leading-tight font-bold text-balance sm:text-4xl">
          {post.title}
        </h1>
        <p className="text-muted mt-3 text-sm">
          <time dateTime={post.publishedAt}>{formatPostDate(post.publishedAt, locale)}</time>
          {" · "}
          {t("readingMinutes", { minutes: post.readingMinutes })}
        </p>
      </header>

      <div className={BODY_CLASS}>
        <TiptapContent
          doc={post.contentJson}
          resolveImage={mediaBaseUrl}
          renderListing={renderListing}
          siteHost={siteHost}
        />
      </div>

      <div className="border-line mt-10 flex flex-col gap-6 border-t pt-6">
        <ShareButtons
          url={pageUrl}
          title={post.title}
          labels={{
            share: t("share"),
            whatsapp: t("shareWhatsapp"),
            copyLink: t("copyLink"),
            copied: t("copied"),
            copyFailed: t("copyFailed"),
          }}
        />
        <p>
          <Link
            href={listingsHref}
            data-track="post_interaction"
            className="text-primary inline-flex min-h-11 items-center gap-1.5 font-semibold underline-offset-4 hover:underline"
          >
            {tc("viewAll")}
          </Link>
        </p>
        {otherLanguages.length > 0 ? (
          <nav aria-label={t("availableIn")}>
            <p className="font-semibold">{t("availableIn")}</p>
            <ul className="mt-1 flex flex-wrap gap-4">
              {otherLanguages.map((alternate) => (
                <li key={alternate.locale}>
                  <Link
                    href={alternate.href}
                    lang={alternate.locale}
                    hrefLang={alternate.locale}
                    className="text-primary inline-flex min-h-11 items-center font-medium underline underline-offset-4"
                  >
                    {tp(`languages.${alternate.locale}`)}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}
      </div>
    </article>
  );
}
