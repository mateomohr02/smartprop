import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ApiNotFoundError } from "@/lib/api/errors";
import { BLOG_PAGE_SIZE, getPostsPage } from "@/lib/api/public-posts";
import { BLOG_PAGE_PARAM, blogPath, blogRoute, parseBlogPage } from "@/lib/routes/blog-routes";
import { buildPageAlternates } from "@/lib/seo/hreflang";
import { NOINDEX } from "@/lib/seo/page-metadata";
import { loadRouteSite } from "@/lib/site/route-site";
import { PostGrid } from "@/modules/blog/components/post-card";
import { metricsBeaconEnabled } from "@/config/metrics-beacon";
import { MetricsBeacon } from "@/modules/metrics/components/metrics-beacon";

/**
 * La lista lee `?pagina=` (paginacion con enlaces reales): una pagina que usa `searchParams` no puede ser ISR, asi
 * que se renderiza por pedido. No consulta la API cada vez: la lectura sale de `cachedApiCall` (cache con tag
 * `tenant:<id>:posts` que invalida `/api/revalidate`).
 */
export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** Lectura de la pagina pedida; una pagina fuera de rango o la feature apagada son 404. */
async function load(params: PageProps["params"], searchParams: PageProps["searchParams"]) {
  const route = await loadRouteSite(params);
  if (!route.site.capabilities.blog) notFound();
  const page = parseBlogPage((await searchParams)[BLOG_PAGE_PARAM]);
  let data;
  try {
    data = await getPostsPage(route.locale, page, BLOG_PAGE_SIZE);
  } catch (error) {
    if (error instanceof ApiNotFoundError) notFound();
    throw error;
  }
  if (page > 1 && data.items.length === 0) notFound();
  return { ...route, page, data };
}

export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const { site, locale, page, data } = await load(params, searchParams);
  const t = await getTranslations({ locale, namespace: "blog" });
  // El blog existe en todos los idiomas habilitados, siempre en `/blog`.
  const { canonical, languages } = buildPageAlternates(
    Object.fromEntries(site.locales.enabled.map((l) => [l, blogRoute()])),
    locale,
    site.locales,
  );
  return {
    title: t("title"),
    description: t("description", { name: site.brand.name }),
    alternates: {
      canonical: page > 1 ? `${canonical}?${BLOG_PAGE_PARAM}=${String(page)}` : canonical,
      ...(Object.keys(languages).length > 0 ? { languages } : {}),
    },
    // Sin notas en este idioma no hay nada que indexar.
    ...(data.total === 0 ? { robots: NOINDEX } : {}),
  };
}

/** Lista del blog (S5): notas publicadas con traduccion publica en el idioma de la pagina, de la mas reciente a la mas antigua. */
export default async function BlogPage({ params, searchParams }: PageProps) {
  const { locale, defaultLocale, preview, page, data } = await load(params, searchParams);
  const t = await getTranslations({ locale, namespace: "blog" });
  const base = blogPath(locale, defaultLocale);
  const href = (target: number) =>
    target <= 1 ? base : `${base}?${BLOG_PAGE_PARAM}=${String(target)}`;
  const link =
    "border-line hover:bg-surface inline-flex min-h-11 items-center rounded-md border px-5 font-semibold transition-colors";

  return (
    <div className="mx-auto max-w-6xl px-4 pt-8 pb-12 sm:pt-12">
      {metricsBeaconEnabled() && preview === null ? (
        <MetricsBeacon pageType="blog" locale={locale} />
      ) : null}
      <h1 className="text-3xl font-bold sm:text-4xl">{t("title")}</h1>
      {data.items.length === 0 ? (
        <p className="text-muted mt-6">{t("empty")}</p>
      ) : (
        <div className="mt-6">
          <PostGrid
            posts={data.items}
            locale={locale}
            defaultLocale={defaultLocale}
            heading="h2"
            preloadFirst
          />
        </div>
      )}
      {data.totalPages > 1 ? (
        <nav aria-label={t("pagination")} className="mt-8 flex items-center justify-between gap-4">
          {page > 1 ? (
            <Link href={href(page - 1)} rel="prev" className={link}>
              {t("prev")}
            </Link>
          ) : (
            <span />
          )}
          <p className="sp-num text-muted text-sm">{t("page", { page, pages: data.totalPages })}</p>
          {page < data.totalPages ? (
            <Link href={href(page + 1)} rel="next" className={link}>
              {t("next")}
            </Link>
          ) : (
            <span />
          )}
        </nav>
      ) : null}
    </div>
  );
}
