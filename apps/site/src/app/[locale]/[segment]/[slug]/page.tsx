import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { JsonLd } from "@/components/json-ld";
import { loadMessages } from "@/i18n/messages";
import { getMediaConfig, getPublicEnv, getTurnstileSiteKey } from "@/config/env";
import { getListingDetail } from "@/lib/api/public-listings";
import { formatExpenses, formatPublicPrice } from "@/lib/format/price";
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
import { buildListingJsonLd, plainSummary } from "@/lib/seo/json-ld";
import { NOINDEX, openGraphLocale } from "@/lib/seo/page-metadata";
import { loadRouteSite } from "@/lib/site/route-site";
import { metricsBeaconEnabled } from "@/config/metrics-beacon";
import { MetricsBeacon } from "@/modules/metrics/components/metrics-beacon";
import { LazyMap } from "@/modules/map/components/lazy-map";
import { ContactBar } from "@/modules/property/components/contact-bar";
import { ContactPanel } from "@/modules/property/components/contact-panel";
import { GoneNotice } from "@/modules/property/components/gone-notice";
import { PropertyFacts } from "@/modules/property/components/property-facts";
import { PropertyGallery, type GalleryImage } from "@/modules/property/components/property-gallery";
import { splitParagraphs } from "@/modules/legal/components/legal-page";
import { detailMapPoint, locationLabel } from "@/modules/property/lib/view";
import { ArrowLeftIcon, BankIcon, CheckIcon, MapPinIcon, ReceiptIcon } from "@/modules/ui/icons";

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
  const description = plainSummary(listing.description);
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
  if (lookup.kind === "gone") return <GoneNotice />;
  const { listing } = lookup;
  if (listing.operation !== parsed.operation) {
    permanentRedirect(detailPath(listing.operation, listing.slug, locale, defaultLocale));
  }

  const [t, to, tp] = await Promise.all([
    getTranslations({ locale, namespace: "property" }),
    getTranslations({ locale, namespace: "operation" }),
    getTranslations({ locale, namespace: "card" }),
  ]);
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
    <article className="sp-wrap pt-3 pb-16">
      <JsonLd data={buildListingJsonLd({ listing, url: pageUrl, images: imageUrls.slice(0, 6) })} />
      {metricsBeaconEnabled() && preview === null ? (
        <MetricsBeacon pageType="property_detail" locale={locale} listingId={listing.id} />
      ) : null}
      <Link
        href={listingsPath(locale, defaultLocale)}
        className="text-muted hover:text-foreground inline-flex min-h-11 items-center gap-1.5 text-sm font-medium transition-colors"
      >
        <ArrowLeftIcon width={18} height={18} />
        {t("back")}
      </Link>

      <div className="mt-2 grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-10">
        <div className="min-w-0 space-y-10">
          <PropertyGallery images={images} labels={ui.gallery} />

          <header>
            <p className="flex flex-wrap items-center gap-2">
              <span className="bg-tertiary text-on-tertiary rounded-full px-3 py-1 text-xs font-semibold tracking-wide">
                {to(listing.operation)}
              </span>
              {listing.isFeatured ? (
                <span className="bg-secondary text-on-secondary rounded-full px-3 py-1 text-xs font-semibold">
                  {tp("featured")}
                </span>
              ) : null}
            </p>
            <h1 className="sp-title mt-3 text-balance">{listing.title}</h1>
            {where || address ? (
              <p className="text-muted mt-3 flex items-start gap-1.5">
                <MapPinIcon className="text-primary mt-0.5 shrink-0" />
                <span>
                  <span className="sr-only">{t("locationLabel")}: </span>
                  {[address, where].filter(Boolean).join(" · ")}
                </span>
              </p>
            ) : null}
            <div className="border-line mt-6 flex flex-wrap items-end gap-x-8 gap-y-3 border-y py-5">
              <p>
                <span className="sp-num font-heading block text-4xl font-bold sm:text-5xl">
                  {priceText ?? t("consultPrice")}
                </span>
              </p>
              {listing.expensesAmountArs !== null ? (
                <p className="text-muted sp-num flex items-center gap-2 pb-1.5">
                  <ReceiptIcon className="text-primary shrink-0" />
                  {t("expenses", { amount: formatExpenses(listing.expensesAmountArs, locale) })}
                </p>
              ) : null}
            </div>
            {listing.financingAvailable ? (
              <section
                aria-labelledby="financing-title"
                className="bg-tertiary-soft border-tertiary/30 mt-5 flex gap-4 rounded-xl border p-4 sm:p-5"
              >
                <span
                  aria-hidden="true"
                  className="bg-tertiary text-on-tertiary inline-flex size-11 shrink-0 items-center justify-center rounded-full"
                >
                  <BankIcon />
                </span>
                <div className="min-w-0">
                  <h2 id="financing-title" className="font-heading text-lg font-bold">
                    {t("financing")}
                  </h2>
                  {listing.financingDetail ? (
                    <p className="text-muted mt-1 text-pretty whitespace-pre-line">
                      {listing.financingDetail}
                    </p>
                  ) : null}
                </div>
              </section>
            ) : null}
          </header>

          <PropertyFacts listing={listing} />

          <section aria-labelledby="description-title">
            <h2 id="description-title" className="text-2xl font-bold">
              {t("description")}
            </h2>
            <div className="text-muted mt-3 max-w-prose space-y-3 leading-relaxed">
              {splitParagraphs(listing.description).map((paragraph, index) => (
                <p key={index} className="whitespace-pre-line">
                  {paragraph}
                </p>
              ))}
            </div>
          </section>

          {listing.amenities.length > 0 ? (
            <section aria-labelledby="amenities-title">
              <h2 id="amenities-title" className="text-2xl font-bold">
                {t("amenities")}
              </h2>
              <ul className="mt-3 flex flex-wrap gap-2">
                {listing.amenities.map((amenity) => (
                  <li
                    key={amenity.slug}
                    className="bg-primary-soft text-foreground inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-sm font-medium"
                  >
                    <CheckIcon width={16} height={16} className="text-primary" />
                    {amenity.name}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {listing.roomDetails.length > 0 ? (
            <section aria-labelledby="rooms-title">
              <h2 id="rooms-title" className="text-2xl font-bold">
                {t("roomDetails")}
              </h2>
              <ul className="border-line sp-num mt-3 grid grid-cols-2 gap-x-6 sm:grid-cols-3 [&>li]:border-b [&>li]:py-2">
                {listing.roomDetails.map((room) => (
                  <li key={room.slug}>
                    {room.quantity} × {room.name}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {mapConfig && mapPoint ? (
            <section aria-labelledby="map-title">
              <h2 id="map-title" className="text-2xl font-bold">
                {t("mapTitle")}
              </h2>
              {mapPoint.precision === "approximate" ? (
                <p className="text-muted mt-1 text-sm">{t("mapApproximate")}</p>
              ) : null}
              <LazyMap
                single
                labels={ui.map}
                className="border-line mt-3 h-72 w-full overflow-hidden rounded-xl border sm:h-80"
                tileUrl={mapConfig.tileUrl}
                attribution={mapConfig.attribution}
                points={[mapPoint]}
              />
            </section>
          ) : null}

          {otherLanguages.length > 0 ? (
            <nav aria-label={t("availableIn")}>
              <p className="font-semibold">{t("availableIn")}</p>
              <ul className="mt-1 flex flex-wrap gap-4">
                {otherLanguages.map((alternate) => (
                  <li key={alternate.locale}>
                    <Link
                      href={detailPath(
                        listing.operation,
                        alternate.slug,
                        alternate.locale,
                        defaultLocale,
                      )}
                      lang={alternate.locale}
                      hrefLang={alternate.locale}
                      className="text-primary inline-flex min-h-11 items-center font-medium underline underline-offset-4"
                    >
                      {t(`languages.${alternate.locale}`)}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ) : null}
        </div>

        <div className="lg:sticky lg:top-24 lg:self-start">
          <ContactPanel
            contact={site.contact}
            listingTitle={listing.title}
            pageUrl={pageUrl}
            inquiry={{
              listingId: listing.id,
              locale,
              consentTextVersion: site.legal.privacy.version,
              privacyHref: legalPath("privacy", locale, defaultLocale),
              turnstileSiteKey: getTurnstileSiteKey(),
            }}
          />
        </div>
      </div>
      <ContactBar contact={site.contact} listingTitle={listing.title} pageUrl={pageUrl} />
    </article>
  );
}
