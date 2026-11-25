import type { PublicPostCardDto } from "@smartprop/shared/blog";
import type { Locale } from "@smartprop/shared/site";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { mediaBaseUrl } from "@/lib/images/media-url";
import { postPath } from "@/lib/routes/blog-routes";
import { formatPostDate, ListingImage } from "../behavior";

/**
 * Nota del blog como fila de indice: fecha y lectura en cifras mono a la izquierda, titulo y extracto en el centro y
 * una miniatura a la derecha. Un solo enlace (el titulo) cubre toda la fila. La fila se rellena con el color de
 * superficie al pasar el puntero y el titulo se subraya.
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
      className="group/post text-foreground relative grid w-full grid-cols-[minmax(0,1fr)_6rem] items-start gap-x-4 gap-y-1 border-t border-foreground py-4 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 sm:grid-cols-[minmax(0,1fr)_9rem] md:grid-cols-[9.5rem_minmax(0,1fr)_10rem] md:gap-x-8 md:py-6"
    >
      <p className="text-muted ess-num col-span-2 text-xs md:col-span-1 md:pt-1.5">
        <time dateTime={post.publishedAt}>{formatPostDate(post.publishedAt, locale)}</time>
        <span className="md:block">
          <span className="md:hidden">{" / "}</span>
          {t("readingMinutes", { minutes: post.readingMinutes })}
        </span>
      </p>
      <div className="min-w-0">
        <Heading className="text-lg leading-tight font-bold tracking-[-0.02em] sm:text-xl md:text-2xl">
          <Link
            href={postPath(post.slug, locale, defaultLocale)}
            className="decoration-2 underline-offset-4 group-hover/post:underline after:absolute after:inset-0 focus-visible:outline-none"
          >
            {post.title}
          </Link>
        </Heading>
        {post.excerpt ? (
          <p className="text-muted mt-2 line-clamp-2 max-w-[60ch] text-sm md:text-base">
            {post.excerpt}
          </p>
        ) : null}
      </div>
      <div className="bg-surface relative aspect-[4/3] w-full overflow-hidden">
        <ListingImage
          src={post.cover ? mediaBaseUrl(post.cover.cloudinaryId) : null}
          alt={post.cover?.alt ?? null}
          sizes="160px"
          preload={preload}
          className="motion-safe:transition-transform motion-safe:duration-500 motion-safe:group-hover/post:scale-[1.02]"
        />
      </div>
    </article>
  );
}

/** Notas como filas de un indice, de ancho completo, cerradas por un filete. */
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
    <ul className="border-foreground border-b">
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
