import type { PublicPostCardDto } from "@smartprop/shared/blog";
import type { Locale } from "@smartprop/shared/site";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { mediaBaseUrl } from "@/lib/images/media-url";
import { postPath } from "@/lib/routes/blog-routes";
import { formatPostDate, ListingImage } from "../behavior";

export type PostCardVariant = "lead" | "feature" | "grid" | "row";

/**
 * Tarjeta de una nota. `lead`: portada grande con titular grande (la primera de una lista); la fecha y la lectura van bajo el titular; `feature`: como `lead`
 * pero en dos columnas desde 1024 px (portada a la izquierda, texto a la derecha); `grid`: portada y texto apilados; `row`: miniatura a la izquierda y texto a la derecha (lista lateral). Un solo enlace (el titulo) cubre toda
 * la tarjeta con un pseudo-elemento; la portada es decorativa si la nota no declara `alt`.
 */
export function EditorialPostCard({
  post,
  locale,
  defaultLocale,
  heading,
  variant = "grid",
  preload = false,
}: {
  post: PublicPostCardDto;
  locale: Locale;
  defaultLocale: Locale;
  heading: "h2" | "h3";
  variant?: PostCardVariant;
  preload?: boolean;
}) {
  const t = useTranslations("blog");
  const Heading = heading;
  const row = variant === "row";
  const feature = variant === "feature";
  const lead = variant === "lead" || feature;
  return (
    <article
      data-post-card=""
      className={`ed-card text-foreground has-[:focus-visible]:outline-foreground relative flex w-full outline-offset-8 has-[:focus-visible]:outline-2 ${
        row
          ? "gap-5"
          : feature
            ? "flex-col lg:grid lg:grid-cols-12 lg:items-end lg:gap-x-12"
            : "flex-col"
      }`}
    >
      <div
        className={`ed-photo bg-surface relative shrink-0 ${
          row
            ? "aspect-square w-28 sm:w-36"
            : feature
              ? "aspect-[4/3] w-full lg:col-span-7"
              : lead
                ? "aspect-[4/3] w-full"
                : "aspect-[3/2] w-full"
        }`}
      >
        <ListingImage
          src={post.cover ? mediaBaseUrl(post.cover.cloudinaryId) : null}
          alt={post.cover?.alt ?? null}
          sizes={
            lead
              ? "(min-width: 1024px) 55vw, 100vw"
              : row
                ? "144px"
                : "(min-width: 1024px) 30vw, (min-width: 640px) 50vw, 100vw"
          }
          preload={preload}
        />
      </div>
      <div
        className={`flex min-w-0 flex-col gap-2.5 ${row ? "justify-center" : feature ? "mt-5 lg:col-span-5 lg:mt-0 lg:pb-4" : "mt-5"}`}
      >
        <Heading
          className={`font-heading font-normal tracking-[-0.015em] text-balance ${
            lead
              ? "text-[clamp(1.875rem,1.4rem+1.8vw,3rem)] leading-[1.05]"
              : row
                ? "text-xl leading-tight"
                : "text-[1.625rem] leading-[1.12]"
          }`}
        >
          <Link
            href={postPath(post.slug, locale, defaultLocale)}
            className="decoration-1 underline-offset-[0.2em] after:absolute after:inset-0 hover:underline focus-visible:outline-none"
          >
            {post.title}
          </Link>
        </Heading>
        <p className="text-muted text-sm">
          <time dateTime={post.publishedAt}>{formatPostDate(post.publishedAt, locale)}</time>
          <span aria-hidden="true"> · </span>
          {t("readingMinutes", { minutes: post.readingMinutes })}
        </p>
        {post.excerpt && !row ? (
          <p className={`text-muted line-clamp-3 ${lead ? "max-w-[52ch] text-lg" : ""}`}>
            {post.excerpt}
          </p>
        ) : null}
      </div>
    </article>
  );
}
