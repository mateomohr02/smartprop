import type { Metadata } from "next";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { ROUTES } from "@/config/routes";
import { cn } from "@/lib/utils";
import { resolveTimezone } from "@/modules/lead/lib/datetime";
import { BlogLocked } from "@/modules/blog/components/blog-locked";
import { BlogMetrics } from "@/modules/blog/components/blog-metrics";
import { PostFiltersForm } from "@/modules/blog/components/post-filters";
import { PostPagination } from "@/modules/blog/components/post-pagination";
import { PostsTable } from "@/modules/blog/components/posts-table";
import {
  apiPostQuery,
  hasPostFilters,
  parsePostSearch,
  postListHref,
} from "@/modules/blog/lib/list-query";
import { MESSAGES } from "@/modules/blog/messages";
import { loadPostMetrics, loadPosts } from "@/modules/blog/server/loaders";
import { loadPanelSession, sessionTimezone } from "@/modules/shell/server/loaders";

export const metadata: Metadata = {
  title: "Blog",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * Blog · lista de notas con filtros (estado, idioma, texto) y paginacion en la URL, y las metricas por nota. Estados:
 * vacio, sin resultados, error, y "disponible en otro plan" si la API responde 403 `FEATURE_NOT_AVAILABLE`.
 * Todos los roles del inmueble operan el blog (D10); la API decide cada llamada.
 */
export default async function BlogPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const t = MESSAGES.list;
  const { filters, page, query } = parsePostSearch(await searchParams);
  const returnTo = `${ROUTES.blog}${postListHref(filters, page)}`;

  const [posts, metrics, session] = await Promise.all([
    loadPosts(apiPostQuery(query), returnTo),
    loadPostMetrics(returnTo),
    loadPanelSession(returnTo),
  ]);
  if (!posts.ok && posts.locked) return <BlogLocked />;

  const timeZone = resolveTimezone(sessionTimezone(session));
  const filtered = hasPostFilters(filters);
  const metricsByPost = metrics.ok
    ? new Map(metrics.data.items.map((row) => [row.postId, row]))
    : null;

  return (
    <section className="space-y-4" aria-labelledby="titulo-blog">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 id="titulo-blog" className="text-2xl font-semibold">
          {t.title}
        </h1>
        <Link href={ROUTES.blogNew} className={cn(buttonVariants())}>
          {t.newButton}
        </Link>
      </div>

      {!posts.ok ? (
        <Alert variant="error" className="space-y-2">
          <p className="font-medium">{t.errorTitle}</p>
          <p>{t.errorText}</p>
          <Link
            href={returnTo}
            className={cn(buttonVariants({ variant: "outline", size: "sm" }), "text-foreground")}
          >
            {t.retry}
          </Link>
        </Alert>
      ) : posts.data.total === 0 && !filtered ? (
        <div className="rounded-md border border-dashed border-border bg-surface p-8 text-center">
          <p className="text-base font-semibold">{t.emptyTitle}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t.emptyText}</p>
          <Link href={ROUTES.blogNew} className={cn(buttonVariants(), "mt-4")}>
            {t.emptyCta}
          </Link>
        </div>
      ) : (
        <>
          <BlogMetrics metrics={metrics.ok ? metrics.data : null} />
          {/* Con `key` el formulario se vuelve a montar con los filtros de la URL: "Quitar filtros" limpia los campos. */}
          <PostFiltersForm key={postListHref(filters, 1)} filters={filters} />
          {posts.data.items.length === 0 ? (
            <div className="rounded-md border border-dashed border-border bg-surface p-8 text-center">
              <p className="text-base font-semibold">{t.noResultsTitle}</p>
              <p className="mt-1 text-sm text-muted-foreground">{t.noResultsText}</p>
            </div>
          ) : (
            <PostsTable items={posts.data.items} metrics={metricsByPost} timeZone={timeZone} />
          )}
          <PostPagination
            filters={filters}
            page={posts.data.page}
            totalPages={posts.data.totalPages}
            total={posts.data.total}
          />
        </>
      )}
    </section>
  );
}
