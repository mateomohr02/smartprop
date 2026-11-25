import Image from "next/image";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { mediaBaseUrl } from "@/lib/images/media-url";
import { ArrowLeftIcon } from "@/modules/ui/icons";
import { formatPostDate, ShareButtons, TiptapContent } from "../behavior";
import type { BlogIndexViewProps, BlogPostViewProps } from "../types";
import { Dim, H1, H2, WRAP } from "./parts";
import { EssentialPostList } from "./post-card";

const PAGER_LINK = "sp-btn sp-btn-outline sp-btn-sm border-2 border-foreground";

/** Lista del blog (S5): titulo con su linea de medida, notas como un indice (o el aviso de que no hay) y paginacion. */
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
    <div className={`${WRAP} pt-8 pb-4 sm:pt-12`}>
      <div className="flex items-center gap-6">
        <h1 className={H1}>{t("title")}</h1>
        <Dim className="text-foreground hidden min-w-8 flex-1 sm:block" />
      </div>
      {posts.length === 0 ? (
        <div role="status" className="border-foreground mt-8 border-t-2 pt-8 pb-10">
          <p
            aria-hidden="true"
            className="ess-num text-[clamp(5rem,2rem+12vw,10rem)] leading-[0.85] font-bold tracking-[-0.04em]"
          >
            0
          </p>
          <p className={`${H2} mt-6 max-w-[22ch]`}>{t("empty")}</p>
        </div>
      ) : (
        <div className="mt-6 sm:mt-10">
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

/** Cuerpo de una nota (Tiptap con lista blanca de nodos): lectura de 17 px; las citas abren con una regla gruesa. */
const BODY_CLASS =
  "mt-10 max-w-[46rem] text-[1.0625rem] leading-relaxed [&_a]:underline [&_a]:underline-offset-4 [&_blockquote]:border-foreground [&_blockquote]:my-8 [&_blockquote]:border-t-2 [&_blockquote]:pt-4 [&_blockquote]:text-2xl [&_blockquote]:leading-snug [&_blockquote]:font-semibold [&_h2]:mt-12 [&_h2]:text-[1.75rem] [&_h2]:leading-tight [&_h2]:font-bold [&_h2]:tracking-[-0.03em] [&_h3]:mt-8 [&_h3]:text-xl [&_h3]:font-bold [&_hr]:border-foreground [&_hr]:my-10 [&_li]:my-1 [&_ol]:my-4 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-4 [&_ul]:my-4 [&_ul]:list-disc [&_ul]:pl-6";

/** Nota del blog (S5): titulo enorme, fecha en cifras, portada con su linea de medida, cuerpo, compartir y otros idiomas. */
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
    <article className={`${WRAP} pt-2 pb-8`}>
      <Link
        href={backHref}
        className="text-muted hover:text-foreground inline-flex min-h-11 items-center gap-1.5 text-sm font-medium transition-colors"
      >
        <ArrowLeftIcon width={16} height={16} />
        {t("back")}
      </Link>

      <header className="mt-2 max-w-[60rem]">
        <p className="text-muted ess-num text-sm">
          <time dateTime={post.publishedAt}>{formatPostDate(post.publishedAt, locale)}</time>
          {" / "}
          {t("readingMinutes", { minutes: post.readingMinutes })}
        </p>
        <h1
          className={`mt-3 font-bold tracking-[-0.04em] text-balance ${
            post.title.length <= 70
              ? "text-[clamp(2.25rem,1.2rem+4.2vw,4.5rem)] leading-[0.98]"
              : "text-[clamp(1.875rem,1.1rem+2.6vw,3.25rem)] leading-[1.02]"
          }`}
        >
          {post.title}
        </h1>
      </header>

      {coverSrc ? (
        <div className="mt-8">
          <div className="bg-surface relative aspect-[16/9] overflow-hidden sm:aspect-[21/9]">
            <Image
              src={coverSrc}
              alt={post.cover?.alt ?? ""}
              fill
              preload
              sizes="(min-width: 1344px) 1344px, 100vw"
              className="object-cover"
            />
          </div>
          <Dim className="text-foreground mt-2 w-full" />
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

      <div className="border-foreground mt-12 flex max-w-[46rem] flex-col gap-4 border-t-2 pt-5">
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
            className="sp-link text-foreground inline-flex min-h-11 items-center gap-1.5 font-semibold"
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
