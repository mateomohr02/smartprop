import type { PublicPostCardDto } from "@smartprop/shared/blog";
import type { Locale } from "@smartprop/shared/site";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { mediaBaseUrl } from "@/lib/images/media-url";
import { postPath } from "@/lib/routes/blog-routes";
import { ListingImage } from "@/modules/property/components/listing-image";
import { formatPostDate } from "../lib/format-date";

/**
 * Tarjeta de una nota (lista del blog y seccion "Del blog"). Un solo enlace (el titulo) cubre toda la tarjeta con un
 * pseudo-elemento, como la tarjeta de propiedad. La portada es decorativa si la nota no declara `alt`.
 */
export function PostCard({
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
      className="border-foreground/15 bg-background text-foreground focus-within:ring-foreground relative flex w-full flex-col overflow-hidden rounded-md border focus-within:ring-2"
    >
      <div className="bg-surface relative aspect-[16/9]">
        <ListingImage
          src={post.cover ? mediaBaseUrl(post.cover.cloudinaryId) : null}
          alt={post.cover?.alt ?? null}
          sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
          preload={preload}
        />
      </div>
      <div className="flex flex-1 flex-col gap-2 p-4">
        <Heading className="text-lg leading-snug font-semibold">
          <Link
            href={postPath(post.slug, locale, defaultLocale)}
            className="after:absolute after:inset-0 focus-visible:outline-none"
          >
            {post.title}
          </Link>
        </Heading>
        {post.excerpt ? <p>{post.excerpt}</p> : null}
        <p className="mt-auto pt-2 text-sm">
          <time dateTime={post.publishedAt}>{formatPostDate(post.publishedAt, locale)}</time>
          {" · "}
          {t("readingMinutes", { minutes: post.readingMinutes })}
        </p>
      </div>
    </article>
  );
}

/** Grilla de tarjetas (1, 2 o 3 columnas segun el ancho). La primera portada puede ser el LCP de la pagina. */
export function PostGrid({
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
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {posts.map((post, index) => (
        <li key={post.id} className="flex">
          <PostCard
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
