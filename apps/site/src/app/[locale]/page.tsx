import type { Metadata } from "next";
import { JsonLd } from "@/components/json-ld";
import { getPublicEnv } from "@/config/env";
import { metricsBeaconEnabled } from "@/config/metrics-beacon";
import { MetricsBeacon } from "@/modules/metrics/components/metrics-beacon";
import { localizedPath } from "@/i18n/routing";
import { mediaBaseUrl } from "@/lib/images/media-url";
import { buildPageAlternates } from "@/lib/seo/hreflang";
import { buildOrganizationJsonLd } from "@/lib/seo/json-ld";
import { loadRouteSite } from "@/lib/site/route-site";
import { QuickBar } from "@/modules/site-shell/components/quick-bar";
import { SectionRenderer } from "@/sections/registry";
import { getTemplate } from "@/templates/registry";

export function generateStaticParams(): Array<{ locale: string }> {
  return [];
}

type PageProps = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { site, locale } = await loadRouteSite(params);
  // La home existe en todos los idiomas habilitados, siempre en `/`.
  const pathByLocale = Object.fromEntries(site.locales.enabled.map((l) => [l, "/"]));
  const { canonical, languages } = buildPageAlternates(pathByLocale, locale, site.locales);
  return {
    title: { absolute: site.brand.name },
    openGraph: { title: site.brand.name, url: canonical, type: "website" },
    alternates: { canonical, ...(Object.keys(languages).length > 0 ? { languages } : {}) },
  };
}

/**
 * Home (S1): dibuja las secciones visibles del tenant, en orden, con el registro de secciones (hero con buscador,
 * destacadas, servicios, quienes somos). Incluye los datos estructurados `Organization` de la inmobiliaria.
 */
export default async function HomePage({ params }: PageProps) {
  const { site, locale, defaultLocale, preview } = await loadRouteSite(params);
  const siteUrl = `${getPublicEnv().NEXT_PUBLIC_SITE_URL}${localizedPath("/", locale, defaultLocale)}`;
  const template = await getTemplate(site);
  const logo = site.brand.logo?.light;
  const logoUrl = logo ? mediaBaseUrl(logo.cloudinaryId) : null;
  return (
    <>
      {metricsBeaconEnabled() && preview === null ? (
        <MetricsBeacon pageType="home" locale={locale} />
      ) : null}
      <JsonLd data={buildOrganizationJsonLd(site, siteUrl, logoUrl)} />
      <QuickBar site={site} locale={locale} template={template} />
      <SectionRenderer
        sections={site.sections}
        locale={locale}
        defaultLocale={defaultLocale}
        views={template.sections}
      />
    </>
  );
}
