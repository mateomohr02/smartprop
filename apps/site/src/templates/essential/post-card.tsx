import type { PublicPostCardDto } from "@smartprop/shared/blog";
import type { Locale } from "@smartprop/shared/site";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { mediaBaseUrl } from "@/lib/images/media-url";
import { postPath } from "@/lib/routes/blog-routes";
import { formatPostDate, ListingImage } from "../behavior";

/**
 * Nota del blog como fila de indice: fecha y lectura en cifras, titulo, extracto y una miniatura a la derecha. Un solo
 * enlace (el titulo) cubre toda la fila.
 */
export function EssentialPostCard({
  post,
  locale,
  defaultLocale,
  heading,
  preload = false,
}: {
  post: PublicPostCardDto;
  locale: Locale;
  defaultLocale: Locale;
  heading: "h2" | "h3";
  preload?: boolean;
}) {
  const t = useTranslations("blog");
  const Heading = heading;
  return (
    <article
      data-post-card=""
      className="ess-card border-line bg-background text-foreground relative flex w-full items-start gap-4 rounded-md border p-3 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2"
    >
      <div className="min-w-0 flex-1">
        <p className="text-muted ess-num text-xs">
          <time dateTime={post.publishedAt}>{formatPostDate(post.publishedAt, locale)}</time>
          {" / "}
          {t("readingMinutes", { minutes: post.readingMinutes })}
        </p>
        <Heading className="mt-1 text-base leading-snug font-semibold tracking-[-0.01em]">
          <Link
            href={postPath(post.slug, locale, defaultLocale)}
            className="after:absolute after:inset-0 focus-visible:outline-none"
          >
            {post.title}
          </Link>
        </Heading>
        {post.excerpt ? (
          <p className="text-muted mt-1.5 line-clamp-2 text-sm">{post.excerpt}</p>
        ) : null}
      </div>
      <div className="ess-photo bg-surface relative h-[4.5rem] w-24 shrink-0 overflow-hidden rounded-sm sm:h-20 sm:w-28">
        <ListingImage
          src={post.cover ? mediaBaseUrl(post.cover.cloudinaryId) : null}
          alt={post.cover?.alt ?? null}
          sizes="112px"
          preload={preload}
        />
      </div>
    </article>
  );
}

/** Notas en una o dos columnas de filas. */
export function EssentialPostList({
  posts,
  locale,
  defaultLocale,
  heading,
  preloadFirst = false,
}: {
  posts: readonly PublicPostCardDto[];
  locale: Locale;
  defaultLocale: Locale;
  heading: "h2" | "h3";
  preloadFirst?: boolean;
}) {
  return (
    <ul className="grid gap-3 md:grid-cols-2 md:gap-4">
      {posts.map((post, index) => (
        <li key={post.id} className="flex">
          <EssentialPostCard
            post={post}
            locale={locale}
            defaultLocale={defaultLocale}
            heading={heading}
            preload={preloadFirst && index === 0}
          />
        </li>
      ))}
    </ul>
  );
}
