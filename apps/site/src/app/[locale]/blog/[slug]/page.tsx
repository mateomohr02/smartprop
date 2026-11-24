import type { Metadata } from "next";
import { notFound } from "next/navigation";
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
import { metricsBeaconEnabled } from "@/config/metrics-beacon";
import { MetricsBeacon } from "@/modules/metrics/components/metrics-beacon";
import { getTemplate } from "@/templates/registry";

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

  const template = await getTemplate(site);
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
        <template.ListingCard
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
    <>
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
      <template.BlogPost
        site={site}
        locale={locale}
        defaultLocale={defaultLocale}
        post={post}
        pageUrl={pageUrl}
        backHref={blogPath(locale, defaultLocale)}
        listingsHref={listingsPath(locale, defaultLocale)}
        coverSrc={coverBase}
        siteHost={siteHost}
        otherLanguages={otherLanguages.map((alternate) => ({
          locale: alternate.locale,
          href: postPath(alternate.slug, alternate.locale, defaultLocale),
        }))}
        renderListing={renderListing}
      />
    </>
  );
}
