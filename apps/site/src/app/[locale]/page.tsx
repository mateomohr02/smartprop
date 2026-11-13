import type { Metadata } from "next";
import { buildPageAlternates } from "@/lib/seo/hreflang";
import { loadRouteSite } from "@/lib/site/route-site";
import { SectionRenderer } from "@/sections/registry";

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
    alternates: { canonical, ...(Object.keys(languages).length > 0 ? { languages } : {}) },
  };
}

/**
 * Home: dibuja las secciones visibles del tenant, en orden, con el registro de secciones. El diseno final de
 * S1 (imagenes, buscador, destacadas) llega en M4-04.
 */
export default async function HomePage({ params }: PageProps) {
  const { site, locale, defaultLocale } = await loadRouteSite(params);
  return <SectionRenderer sections={site.sections} locale={locale} defaultLocale={defaultLocale} />;
}
