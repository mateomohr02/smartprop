import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { JsonLd } from "@/components/json-ld";
import { loadMessages } from "@/i18n/messages";
import { getMediaConfig, getPublicEnv, getTurnstileSiteKey } from "@/config/env";
import { getListingDetail } from "@/lib/api/public-listings";
import { formatPublicPrice } from "@/lib/format/price";
import { cloudinaryOgImage } from "@/lib/images/cloudinary";
import { mediaBaseUrl } from "@/lib/images/media-url";
import {
  detailPath,
  detailRoute,
  legalPath,
  listingsPath,
  parseDetailParams,
} from "@/lib/routes/site-routes";
import { buildPageAlternates } from "@/lib/seo/hreflang";
import { buildListingJsonLd, listingMetaDescription } from "@/lib/seo/json-ld";
import { NOINDEX, openGraphLocale } from "@/lib/seo/page-metadata";
import { loadRouteSite } from "@/lib/site/route-site";
import { metricsBeaconEnabled } from "@/config/metrics-beacon";
import { MetricsBeacon } from "@/modules/metrics/components/metrics-beacon";
import type { GalleryImage } from "@/modules/property/components/property-gallery";
import { detailMapPoint, locationLabel } from "@/modules/property/lib/view";
import { getTemplate } from "@/templates/registry";

/**
 * ISR con vencimiento corto: una URL inventada que dio 404 no deja una pagina en disco por una hora. Regenerar es
 * barato (los datos salen de `unstable_cache`); el cambio real lo trae `/api/revalidate`.
 */
export const revalidate = 300;

export function generateStaticParams(): Array<{ locale: string; segment: string; slug: string }> {
  return [];
}

type PageProps = { params: Promise<{ locale: string; segment: string; slug: string }> };

/** Valida los parametros contra la tabla de rutas ANTES de cualquier llamada a la API (404 sin consultar). */
async function resolve(params: PageProps["params"]) {
  const route = await loadRouteSite(params);
  const raw = await params;
  const parsed = parseDetailParams({ operation: raw.segment, slug: raw.slug }, route.locale);
  if (!parsed) notFound();
  return { ...route, parsed };
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { site, locale, parsed } = await resolve(params);
  const lookup = await getListingDetail(locale, parsed.slug);
  if (lookup.kind !== "ok") return { robots: NOINDEX };
  const { listing } = lookup;

  const { canonical, languages } = buildPageAlternates(
    Object.fromEntries(
      listing.alternates.map((a) => [a.locale, detailRoute(listing.operation, a.slug, a.locale)]),
    ),
    locale,
    site.locales,
  );
  const cover = listing.media.find((m) => m.type !== "video");
  const base = cover ? mediaBaseUrl(cover.cloudinaryId) : null;
  const description = listingMetaDescription(listing);
  const title = listing.title;
  return {
    title,
    description,
    alternates: { canonical, ...(Object.keys(languages).length > 0 ? { languages } : {}) },
    openGraph: {
      title,
      description,
      type: "website",
      url: canonical,
      locale: openGraphLocale(locale),
      ...(base
        ? {
            images: [
              { url: cloudinaryOgImage(base), width: 1200, height: 630, alt: cover?.alt ?? title },
            ],
          }
        : {}),
    },
    twitter: { card: base ? "summary_large_image" : "summary", title, description },
  };
}

/**
 * Detalle de una publicacion (S3). `/<operacion>/<slug>` en el idioma principal y `/<locale>/<operacion>/<slug>` en
 * los secundarios. Datos por `getListingDetail` (cache con tag de listado; 404/410 son resultados, no excepciones):
 *  - inexistente, pausada, sin traduccion publica o parametros invalidos: 404;
 *  - cerrada: el `proxy` responde 410 con el aviso (S4); si la pagina llega a renderizarse igual muestra el mismo
 *    aviso sin indexar (ventana de unos segundos entre el cierre y la revalidacion);
 *  - una operacion distinta de la de la URL redirige (308) a la URL correcta.
 * Sin datos del agente: el contacto es el de la inmobiliaria.
 */
export default async function ListingDetailPage({ params }: PageProps) {
  const { site, locale, defaultLocale, preview, parsed } = await resolve(params);
  const lookup = await getListingDetail(locale, parsed.slug);
  if (lookup.kind === "not_found") notFound();
  const template = await getTemplate(site);
  if (lookup.kind === "gone") return <template.GoneNotice />;
  const { listing } = lookup;
  if (listing.operation !== parsed.operation) {
    permanentRedirect(detailPath(listing.operation, listing.slug, locale, defaultLocale));
  }

  const tp = await getTranslations({ locale, namespace: "card" });
  const ui = await loadMessages(locale);
  const env = getPublicEnv();
  const pagePath = detailPath(listing.operation, listing.slug, locale, defaultLocale);
  const pageUrl = `${env.NEXT_PUBLIC_SITE_URL}${pagePath}`;

  const images: GalleryImage[] = [];
  const imageUrls: string[] = [];
  for (const media of listing.media) {
    if (media.type === "video") continue;
    const base = mediaBaseUrl(media.cloudinaryId);
    if (!base) continue;
    images.push({ src: base, alt: media.alt });
    imageUrls.push(cloudinaryOgImage(base));
  }

  const priceText = formatPublicPrice(listing.price, locale);
  const where = locationLabel(listing.location);
  const address = listing.location.precision === "exact" ? listing.location.address : null;
  const mapConfig = getMediaConfig().map;
  const mapPoint = detailMapPoint(listing, priceText ?? tp("consultPrice"), defaultLocale);
  const otherLanguages = listing.alternates.filter((a) => a.locale !== locale);

  return (
    <>
      <JsonLd data={buildListingJsonLd({ listing, url: pageUrl, images: imageUrls.slice(0, 6) })} />
      {metricsBeaconEnabled() && preview === null ? (
        <MetricsBeacon pageType="property_detail" locale={locale} listingId={listing.id} />
      ) : null}
      <template.PropertyDetail
        site={site}
        locale={locale}
        defaultLocale={defaultLocale}
        listing={listing}
        pageUrl={pageUrl}
        backHref={listingsPath(locale, defaultLocale)}
        images={images}
        priceText={priceText}
        where={where || null}
        address={address}
        map={mapConfig && mapPoint ? { ...mapConfig, point: mapPoint } : null}
        otherLanguages={otherLanguages.map((alternate) => ({
          locale: alternate.locale,
          href: detailPath(listing.operation, alternate.slug, alternate.locale, defaultLocale),
        }))}
        inquiry={{
          listingId: listing.id,
          locale,
          consentTextVersion: site.legal.privacy.version,
          privacyHref: legalPath("privacy", locale, defaultLocale),
          turnstileSiteKey: getTurnstileSiteKey(),
        }}
        ui={ui}
      />
    </>
  );
}
