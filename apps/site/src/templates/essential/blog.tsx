import Image from "next/image";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { mediaBaseUrl } from "@/lib/images/media-url";
import { ArrowLeftIcon } from "@/modules/ui/icons";
import { formatPostDate, ShareButtons, TiptapContent } from "../behavior";
import type { BlogIndexViewProps, BlogPostViewProps } from "../types";
import { H1, WRAP } from "./parts";
import { EssentialPostList } from "./post-card";

const PAGER_LINK = "sp-btn sp-btn-outline sp-btn-sm";

/** Lista del blog (S5): titulo, notas como filas (o el aviso de que no hay) y paginacion con enlaces reales. */
export function EssentialBlogIndex({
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
    <div className={`${WRAP} pt-6 pb-4 sm:pt-8`}>
      <h1 className={`${H1} border-foreground border-b pb-3`}>{t("title")}</h1>
      {posts.length === 0 ? (
        <p
          role="status"
          className="text-muted border-line mt-6 rounded-md border border-dashed p-8"
        >
          {t("empty")}
        </p>
      ) : (
        <div className="mt-4">
          <EssentialPostList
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
          <p className="ess-num text-muted text-sm">{t("page", { page, pages: totalPages })}</p>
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
  "mt-6 text-[1.0625rem] leading-relaxed [&_a]:text-primary [&_a]:underline [&_blockquote]:border-foreground [&_blockquote]:my-6 [&_blockquote]:border-l [&_blockquote]:pl-4 [&_h2]:mt-9 [&_h2]:text-2xl [&_h2]:font-semibold [&_h3]:mt-7 [&_h3]:text-xl [&_h3]:font-semibold [&_hr]:my-8 [&_li]:my-1 [&_ol]:my-4 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-4 [&_ul]:my-4 [&_ul]:list-disc [&_ul]:pl-6";

/** Nota del blog (S5): portada, titulo, fecha, cuerpo (`TiptapContent`, lista blanca), compartir y otros idiomas. */
export function EssentialBlogPost({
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
    <article className="mx-auto w-full max-w-[46rem] px-4 pt-2 pb-8 sm:px-6">
      <Link
        href={backHref}
        className="text-muted hover:text-foreground inline-flex min-h-11 items-center gap-1.5 text-sm font-medium transition-colors"
      >
        <ArrowLeftIcon width={16} height={16} />
        {t("back")}
      </Link>

      <header className="mt-1">
        <h1 className={`${H1} text-balance`}>{post.title}</h1>
        <p className="text-muted ess-num border-foreground mt-3 border-b pb-3 text-sm">
          <time dateTime={post.publishedAt}>{formatPostDate(post.publishedAt, locale)}</time>
          {" / "}
          {t("readingMinutes", { minutes: post.readingMinutes })}
        </p>
      </header>

      {coverSrc ? (
        <div className="bg-surface border-line relative mt-5 aspect-[16/9] overflow-hidden rounded-md border">
          <Image
            src={coverSrc}
            alt={post.cover?.alt ?? ""}
            fill
            preload
            sizes="(min-width: 768px) 46rem, 100vw"
            className="object-cover"
          />
        </div>
      ) : null}

      <div className={BODY_CLASS}>
        <TiptapContent
          doc={post.contentJson}
          resolveImage={mediaBaseUrl}
          renderListing={renderListing}
          siteHost={siteHost}
        />
      </div>

      <div className="border-line mt-10 flex flex-col gap-4 border-t pt-5">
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
            className="text-foreground inline-flex min-h-11 items-center gap-1.5 font-semibold underline underline-offset-4"
          >
            {tc("viewAll")}
          </Link>
        </p>
        {otherLanguages.length > 0 ? (
          <nav aria-label={t("availableIn")}>
            <p className="text-sm font-semibold">{t("availableIn")}</p>
            <ul className="flex flex-wrap gap-x-5">
              {otherLanguages.map((alternate) => (
                <li key={alternate.locale}>
                  <Link
                    href={alternate.href}
                    lang={alternate.locale}
                    hrefLang={alternate.locale}
                    className="text-foreground inline-flex min-h-11 items-center font-medium underline underline-offset-4"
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
