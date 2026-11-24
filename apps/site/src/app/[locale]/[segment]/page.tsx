import {
  canonicalListingQuery,
  hasActiveListingFilters,
  parseListingFilters,
} from "@smartprop/shared/site";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { buildPageAlternates } from "@/lib/seo/hreflang";
import { NOINDEX } from "@/lib/seo/page-metadata";
import {
  GONE_NOTICE,
  legalRoute,
  listingsRoute,
  resolveSegment,
  type SegmentRoute,
} from "@/lib/routes/site-routes";
import { loadRouteSite } from "@/lib/site/route-site";
import { metricsBeaconEnabled } from "@/config/metrics-beacon";
import { MetricsBeacon } from "@/modules/metrics/components/metrics-beacon";
import {
  ListingsContent,
  type RawSearchParams,
} from "@/modules/search/components/listings-content";
import { parseView, VIEW_PARAM } from "@/modules/search/lib/filter-ui";
import { getTemplate } from "@/templates/registry";

/**
 * El listado lee `searchParams` (filtros en la URL): una pagina que los usa no puede generarse como ISR, asi que la
 * ruta se renderiza por pedido. No consulta la API cada vez: todas las lecturas salen de `cachedApiCall` (cache con
 * tags que invalida `/api/revalidate`). Los legales y el aviso comparten la ruta y tambien se renderizan por pedido
 * (barato: texto de la configuracion ya cacheada).
 */
export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ locale: string; segment: string }>;
  searchParams: Promise<RawSearchParams>;
};

async function resolve(params: PageProps["params"]) {
  const route = await loadRouteSite(params);
  const { segment } = await params;
  const resolved: SegmentRoute | null = resolveSegment(segment, route.locale);
  // Un segmento desconocido es 404 sin consultar la API (y antes de que empiece el stream: el estado es el real).
  if (!resolved) notFound();
  return { ...route, resolved };
}

export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const { site, locale, resolved } = await resolve(params);
  const enabled = site.locales.enabled;

  if (resolved.kind === "legal") {
    const doc = site.legal[resolved.doc];
    if (!doc) return { robots: NOINDEX };
    const title = (doc.title[locale] ?? doc.title[site.locales.default] ?? "").trim();
    const { canonical, languages } = buildPageAlternates(
      Object.fromEntries(enabled.map((l) => [l, legalRoute(resolved.doc, l)])),
      locale,
      site.locales,
    );
    return {
      title,
      alternates: { canonical, ...(Object.keys(languages).length > 0 ? { languages } : {}) },
    };
  }

  if (resolved.kind === GONE_NOTICE) return { robots: NOINDEX };

  // Listado: el canonico lleva solo los filtros validos y normalizados; con filtros o en la vista de mapa no se indexa.
  const t = await getTranslations({ locale, namespace: "listings" });
  const raw = await searchParams;
  const filters = parseListingFilters(raw);
  const query = canonicalListingQuery(raw);
  const { canonical, languages } = buildPageAlternates(
    Object.fromEntries(enabled.map((l) => [l, listingsRoute(l)])),
    locale,
    site.locales,
  );
  const indexable = !hasActiveListingFilters(filters) && parseView(raw[VIEW_PARAM]) === "list";
  return {
    title: t("title"),
    alternates: {
      canonical: query ? `${canonical}?${query}` : canonical,
      ...(Object.keys(languages).length > 0 ? { languages } : {}),
    },
    ...(indexable ? {} : { robots: NOINDEX }),
  };
}

/**
 * Paginas de un solo segmento: listado (S2), legales y el aviso de "propiedad no disponible" (que el 410 del
 * `proxy` muestra). El segmento se resuelve por idioma contra una tabla cerrada (`resolveSegment`).
 */
export default async function SegmentPage({ params, searchParams }: PageProps) {
  const { site, locale, defaultLocale, preview, resolved } = await resolve(params);

  const template = await getTemplate(site);
  if (resolved.kind === GONE_NOTICE) return <template.GoneNotice />;

  if (resolved.kind === "legal") {
    const doc = site.legal[resolved.doc];
    if (!doc) notFound();
    return (
      <>
        {metricsBeaconEnabled() && preview === null ? (
          <MetricsBeacon pageType="legal" locale={locale} />
        ) : null}
        <template.LegalPage doc={doc} locale={locale} defaultLocale={defaultLocale} />
      </>
    );
  }

  const t = await getTranslations({ locale, namespace: "listings" });
  const raw = await searchParams;
  // Clave del `Suspense` = la query: cada cambio de filtros, orden, pagina o vista monta un limite NUEVO y React
  // muestra su esqueleto al instante (un limite que ya mostro contenido conserva lo viejo hasta tener lo nuevo, y
  // el toque en "Mapa" parecia no hacer nada).
  const suspenseKey = JSON.stringify(Object.entries(raw).sort(([a], [b]) => a.localeCompare(b)));
  const mapView = parseView(raw[VIEW_PARAM]) === "map";
  return (
    <>
      {metricsBeaconEnabled() && preview === null ? (
        <MetricsBeacon pageType="listing" locale={locale} />
      ) : null}
      <template.ListingsPage title={t("title")}>
        <Suspense
          key={suspenseKey}
          fallback={<template.ListingsLoading loadingLabel={t("loading")} mapView={mapView} />}
        >
          <ListingsContent
            site={site}
            locale={locale}
            searchParams={Promise.resolve(raw)}
            template={template}
          />
        </Suspense>
      </template.ListingsPage>
    </>
  );
}
