import { FilterDisclosure } from "@/components/ui/filter-disclosure";
import type { Metadata } from "next";
import Link from "next/link";
import { StateCard } from "@/components/ui/state-card";
import { NavIcon } from "@/modules/shell/components/nav-icons";
import { buttonVariants } from "@/components/ui/button";
import { ROUTES } from "@/config/routes";
import { cn } from "@/lib/utils";
import { resolveTimezone } from "@/modules/lead/lib/datetime";
import { BlogLocked } from "@/modules/blog/components/blog-locked";
import { BlogMetrics } from "@/modules/blog/components/blog-metrics";
import { PostFiltersForm } from "@/modules/blog/components/post-filters";
import { PostPagination } from "@/modules/blog/components/post-pagination";
import { PostsTable } from "@/modules/blog/components/posts-table";
import { TableToolbar } from "@/components/ui/table-controls";
import { POST_EXTRA_COLUMNS, postColumns } from "@/modules/blog/lib/table-columns";
import { loadUserLookup } from "@/modules/lead/server/loaders";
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

  const [posts, metrics, session, authors] = await Promise.all([
    loadPosts(apiPostQuery(query), returnTo),
    loadPostMetrics(returnTo),
    loadPanelSession(returnTo),
    loadUserLookup(returnTo),
  ]);
  if (!posts.ok && posts.locked) return <BlogLocked />;

  const timeZone = resolveTimezone(sessionTimezone(session));
  const filtered = hasPostFilters(filters);
  const columns = postColumns(authors);
  const metricsByPost = metrics.ok
    ? new Map(metrics.data.items.map((row) => [row.postId, row]))
    : null;

  return (
    <section className="space-y-4" aria-labelledby="titulo-blog">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 id="titulo-blog" className="text-2xl font-bold md:text-3xl">
          {t.title}
        </h1>
        <Link href={ROUTES.blogNew} className={cn(buttonVariants())}>
          {t.newButton}
        </Link>
      </div>

      {!posts.ok ? (
        <StateCard
          role="alert"
          tone="error"
          icon={<NavIcon name="alert" className="size-7" />}
          title={t.errorTitle}
          action={
            <Link href={returnTo} className={cn(buttonVariants())}>
              {t.retry}
            </Link>
          }
        >
          {t.errorText}
        </StateCard>
      ) : posts.data.total === 0 && !filtered ? (
        <StateCard
          icon={<NavIcon name="article" className="size-7" />}
          title={t.emptyTitle}
          action={
            <Link href={ROUTES.blogNew} className={cn(buttonVariants())}>
              {t.emptyCta}
            </Link>
          }
        >
          {t.emptyText}
        </StateCard>
      ) : (
        <>
          <BlogMetrics metrics={metrics.ok ? metrics.data : null} />
          {/* Con `key` el formulario se vuelve a montar con los filtros de la URL: "Quitar filtros" limpia los campos. */}
          <FilterDisclosure active={filtered}>
            <PostFiltersForm key={postListHref(filters, 1)} filters={filters} />
          </FilterDisclosure>
          <TableToolbar table="post" columns={columns} extra={POST_EXTRA_COLUMNS} />
          {posts.data.items.length === 0 ? (
            <StateCard icon={<NavIcon name="search" className="size-7" />} title={t.noResultsTitle}>
              {t.noResultsText}
            </StateCard>
          ) : (
            <PostsTable
              items={posts.data.items}
              metrics={metricsByPost}
              timeZone={timeZone}
              columns={columns}
            />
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
