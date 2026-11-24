import Image from "next/image";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { mediaBaseUrl } from "@/lib/images/media-url";
import { ArrowLeftIcon } from "@/modules/ui/icons";
import { formatPostDate, ShareButtons, TiptapContent } from "../behavior";
import type { BlogIndexViewProps, BlogPostViewProps } from "../types";
import { EditorialPostCard } from "./post-card";
import { ED_H1, ED_LABEL, ED_RULE, ED_WRAP } from "./ui";

const PAGER_LINK = `sp-link inline-flex min-h-11 items-center ${ED_LABEL}`;

/**
 * Lista del blog: titular de seccion enorme, la primera nota como portada grande y las demas en una grilla de tres
 * columnas, o el aviso de que no hay notas; paginacion con enlaces reales.
 */
export function EditorialBlogIndex({
  posts,
  locale,
  defaultLocale,
  page,
  totalPages,
  prevHref,
  nextHref,
}: BlogIndexViewProps) {
  const t = useTranslations("blog");
  const [lead, ...rest] = posts;
  return (
    <div className={`${ED_WRAP} pt-12 pb-24 sm:pt-16 lg:pb-32`}>
      <div className={`${ED_RULE} pt-8 sm:pt-10`}>
        <h1 className={ED_H1}>{t("title")}</h1>
      </div>
      {posts.length === 0 ? (
        <div
          role="status"
          className="mt-14 grid items-center gap-x-14 gap-y-8 lg:grid-cols-[minmax(0,18rem)_1fr]"
        >
          {/* Pagina en blanco: el marco vacio de una portada (decorativo). */}
          <div
            aria-hidden="true"
            className="border-line bg-surface relative hidden aspect-[4/5] w-full max-w-72 border lg:block"
          >
            <div className="border-line absolute inset-4 border" />
          </div>
          <p className="font-heading max-w-[20ch] text-[clamp(2rem,1.4rem+2.4vw,3.5rem)] leading-[1.05] font-light text-balance">
            {t("empty")}
          </p>
        </div>
      ) : (
        <div className="mt-12 sm:mt-16">
          {lead ? (
            <EditorialPostCard
              post={lead}
              locale={locale}
              defaultLocale={defaultLocale}
              heading="h2"
              variant="feature"
              preload
            />
          ) : null}
          {rest.length > 0 ? (
            <ul
              className={`border-line mt-16 grid gap-x-10 gap-y-14 border-t pt-12 sm:grid-cols-2 ${rest.length === 2 ? "" : "lg:grid-cols-3"}`}
            >
              {rest.map((post) => (
                <li key={post.id} className="flex">
                  <EditorialPostCard
                    post={post}
                    locale={locale}
                    defaultLocale={defaultLocale}
                    heading="h2"
                  />
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      )}
      {totalPages > 1 ? (
        <nav
          aria-label={t("pagination")}
          className="border-foreground mt-16 flex items-center justify-between gap-4 border-t pt-4"
        >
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

/**
 * Nota del blog: portada a todo el ancho, titular centrado en serif, fecha y lectura en versalitas, cuerpo en una
 * columna de lectura (`TiptapContent`, lista blanca de nodos), compartir y otros idiomas. El autor no se muestra
 * (decision de M7).
 */
export function EditorialBlogPost({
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
    <article className={`${ED_WRAP} pt-2 pb-20 sm:pb-28`}>
      <Link
        href={backHref}
        className={`text-muted hover:text-foreground inline-flex min-h-11 items-center gap-2 transition-colors ${ED_LABEL}`}
      >
        <ArrowLeftIcon width={18} height={18} />
        {t("back")}
      </Link>

      <header className="mx-auto mt-8 max-w-4xl text-center sm:mt-12">
        <h1 className="font-heading text-[clamp(2.25rem,1.3rem+4vw,4.75rem)] leading-[1.02] font-light tracking-[-0.03em] text-balance">
          {post.title}
        </h1>
        <p className="text-muted mt-6">
          <time dateTime={post.publishedAt}>{formatPostDate(post.publishedAt, locale)}</time>
          <span aria-hidden="true"> · </span>
          {t("readingMinutes", { minutes: post.readingMinutes })}
        </p>
      </header>

      {coverSrc ? (
        <div className="ed-photo bg-surface relative mt-10 aspect-[4/3] w-full sm:mt-14 sm:aspect-[16/9] lg:aspect-[2/1]">
          <Image
            src={coverSrc}
            alt={post.cover?.alt ?? ""}
            fill
            preload
            sizes="(min-width: 1408px) 1344px, 100vw"
            className="object-cover"
          />
        </div>
      ) : null}

      <div className="ed-prose mx-auto mt-12 max-w-[42rem] text-lg leading-[1.75] sm:mt-16 [&_a]:underline [&_a]:underline-offset-4 [&_hr]:my-10 [&_li]:my-1.5 [&_ol]:my-5 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-5 [&_ul]:my-5 [&_ul]:list-disc [&_ul]:pl-6">
        <TiptapContent
          doc={post.contentJson}
          resolveImage={mediaBaseUrl}
          renderListing={renderListing}
          siteHost={siteHost}
        />
      </div>

      <div className="border-foreground mx-auto mt-16 flex max-w-[42rem] flex-col gap-6 border-t pt-6">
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
            className={`sp-link inline-flex min-h-11 items-center ${ED_LABEL}`}
          >
            {tc("viewAll")}
          </Link>
        </p>
        {otherLanguages.length > 0 ? (
          <nav aria-label={t("availableIn")}>
            <p className={`text-muted ${ED_LABEL}`}>{t("availableIn")}</p>
            <ul className="mt-1 flex flex-wrap gap-x-6">
              {otherLanguages.map((alternate) => (
                <li key={alternate.locale}>
                  <Link
                    href={alternate.href}
                    lang={alternate.locale}
                    hrefLang={alternate.locale}
                    className="sp-link inline-flex min-h-11 items-center font-medium"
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
