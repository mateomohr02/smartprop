import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { JsonLd } from "@/components/json-ld";
import { getPublicEnv } from "@/config/env";
import { getPostDetail } from "@/lib/api/public-posts";
import { cloudinaryOgImage } from "@/lib/images/cloudinary";
import { mediaBaseUrl } from "@/lib/images/media-url";
import { blogPath, parsePostSlug, postPath, postRoute } from "@/lib/routes/blog-routes";
import { listingsPath } from "@/lib/routes/site-routes";
import { buildPageAlternates } from "@/lib/seo/hreflang";
import { buildPostJsonLd } from "@/lib/seo/json-ld";
import { NOINDEX, openGraphLocale } from "@/lib/seo/page-metadata";
import { loadRouteSite } from "@/lib/site/route-site";
import { ShareButtons } from "@/modules/blog/components/share-buttons";
import { TiptapContent } from "@/modules/blog/components/tiptap-content";
import { formatPostDate } from "@/modules/blog/lib/format-date";
import { metricsBeaconEnabled } from "@/config/metrics-beacon";
import { MetricsBeacon } from "@/modules/metrics/components/metrics-beacon";
import { ListingCard } from "@/modules/property/components/listing-card";
import { ArrowLeftIcon } from "@/modules/ui/icons";

/**
 * ISR con vencimiento corto (como el detalle de una propiedad): una URL inventada que dio 404 no deja una pagina en
 * disco por una hora. El cambio real lo trae `/api/revalidate` (tags `tenant:<id>:posts` y `post:<id>`).
 */
export const revalidate = 300;

/** Sin notas en el build: son datos del tenant. Cada nota se genera en el primer pedido y queda en cache. */
export function generateStaticParams(): Array<{ locale: string; slug: string }> {
  return [];
}

type PageProps = { params: Promise<{ locale: string; slug: string }> };

/** Valida idioma y slug ANTES de cualquier llamada a la API (404 sin consultar si no tienen la forma). */
async function resolve(params: PageProps["params"]) {
  const route = await loadRouteSite(params);
  if (!route.site.capabilities.blog) notFound();
  const slug = parsePostSlug((await params).slug);
  if (!slug) notFound();
  return { ...route, slug };
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { site, locale, slug } = await resolve(params);
  const lookup = await getPostDetail(locale, slug);
  if (lookup.kind !== "ok") return { robots: NOINDEX };
  const { post } = lookup;

  // hreflang SOLO de los idiomas con traduccion publica (la API ya filtra `alternates`).
  const { canonical, languages } = buildPageAlternates(
    Object.fromEntries(post.alternates.map((a) => [a.locale, postRoute(a.slug)])),
    locale,
    site.locales,
  );
  const base = post.cover ? mediaBaseUrl(post.cover.cloudinaryId) : null;
  return {
    title: post.metaTitle,
    description: post.metaDescription,
    alternates: { canonical, ...(Object.keys(languages).length > 0 ? { languages } : {}) },
    openGraph: {
      title: post.metaTitle,
      description: post.metaDescription,
      type: "article",
      url: canonical,
      locale: openGraphLocale(locale),
      publishedTime: post.publishedAt,
      modifiedTime: post.updatedAt,
      ...(base
        ? {
            images: [
              {
                url: cloudinaryOgImage(base),
                width: 1200,
                height: 630,
                alt: post.cover?.alt ?? post.title,
              },
            ],
          }
        : {}),
    },
    twitter: {
      card: base ? "summary_large_image" : "summary",
      title: post.metaTitle,
      description: post.metaDescription,
    },
  };
}

const BODY_CLASS =
  "mt-8 text-lg leading-relaxed [&_a]:text-primary [&_a]:underline [&_blockquote]:border-line [&_blockquote]:my-6 [&_blockquote]:border-l-2 [&_blockquote]:pl-4 [&_blockquote]:italic [&_h2]:mt-10 [&_h2]:text-2xl [&_h2]:font-semibold [&_h3]:mt-8 [&_h3]:text-xl [&_h3]:font-semibold [&_hr]:my-8 [&_li]:my-1 [&_ol]:my-4 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-4 [&_ul]:my-4 [&_ul]:list-disc [&_ul]:pl-6";

/**
 * Nota del blog (S5). `/blog/<slug>` en el idioma principal y `/<locale>/blog/<slug>` en los secundarios. Datos por
 * `getPostDetail` (404 es un resultado): borrador, archivada, sin traduccion publica en ese idioma, feature `blog`
 * apagada o inexistente responden el mismo 404 (la API no distingue). El cuerpo es un Server Component que dibuja el
 * documento con lista blanca (`TiptapContent`); el autor no se muestra (decision de M7).
 */
export default async function PostPage({ params }: PageProps) {
  const { site, locale, defaultLocale, preview, slug } = await resolve(params);
  const lookup = await getPostDetail(locale, slug);
  if (lookup.kind === "not_found") notFound();
  const { post } = lookup;

  const [t, tp, tc] = await Promise.all([
    getTranslations({ locale, namespace: "blog" }),
    getTranslations({ locale, namespace: "property" }),
    getTranslations({ locale, namespace: "listings" }),
  ]);
  const env = getPublicEnv();
  const pagePath = postPath(post.slug, locale, defaultLocale);
  const pageUrl = `${env.NEXT_PUBLIC_SITE_URL}${pagePath}`;
  const coverBase = post.cover ? mediaBaseUrl(post.cover.cloudinaryId) : null;
  const logo = site.brand.logo?.light;
  const logoBase = logo ? mediaBaseUrl(logo.cloudinaryId) : null;
  const siteHost = new URL(env.NEXT_PUBLIC_SITE_URL).hostname;
  const otherLanguages = post.alternates.filter((a) => a.locale !== locale);

  // Solo las publicaciones que la API entrego (publicas en este idioma): una tarjeta de otra no se dibuja.
  const listings = new Map(post.listings.map((l) => [l.id, l]));
  const renderListing = (listingId: string) => {
    const item = listings.get(listingId);
    if (!item) return null;
    return (
      <div data-track="post_interaction">
        <ListingCard
          item={item}
          imageSrc={item.cover ? mediaBaseUrl(item.cover.cloudinaryId) : null}
          locale={locale}
          defaultLocale={defaultLocale}
          heading="h2"
        />
      </div>
    );
  };

  return (
    <article className="mx-auto max-w-[720px] px-4 pt-3 pb-14">
      <JsonLd
        data={buildPostJsonLd({
          post,
          url: pageUrl,
          imageUrl: coverBase ? cloudinaryOgImage(coverBase) : null,
          publisherName: site.broker.legalName ?? site.brand.name,
          logoUrl: logoBase,
        })}
      />
      {metricsBeaconEnabled() && preview === null ? (
        <MetricsBeacon pageType="post_detail" locale={locale} postId={post.id} />
      ) : null}
      <Link
        href={blogPath(locale, defaultLocale)}
        className="text-muted hover:text-foreground inline-flex min-h-11 items-center gap-1.5 text-sm font-medium transition-colors"
      >
        <ArrowLeftIcon width={18} height={18} />
        {t("back")}
      </Link>

      {coverBase ? (
        <div className="bg-surface relative mt-2 aspect-[16/9] overflow-hidden rounded-lg">
          <Image
            src={coverBase}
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
            href={listingsPath(locale, defaultLocale)}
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
                    href={postPath(alternate.slug, alternate.locale, defaultLocale)}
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
