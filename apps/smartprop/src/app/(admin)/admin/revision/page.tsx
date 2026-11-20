import type { Metadata } from "next";
import { ROUTES } from "@/config/routes";
import { CatalogReview } from "@/modules/admin/components/catalog-review";
import { ErrorFilters, ErrorsTable } from "@/modules/admin/components/errors-section";
import { EmptyState, LoadError } from "@/modules/admin/components/load-error";
import { OutboxFilters, OutboxTable } from "@/modules/admin/components/outbox-section";
import { Pager } from "@/modules/admin/components/pager";
import {
  apiErrorQuery,
  apiLocationsQuery,
  apiOutboxQuery,
  parseReviewSearch,
  reviewHref,
} from "@/modules/admin/lib/list-query";
import { currentTimeMs } from "@/modules/admin/lib/datetime";
import { MESSAGES } from "@/modules/admin/messages";
import {
  loadCatalogReviews,
  loadErrors,
  loadFailedJobs,
  loadTenants,
} from "@/modules/admin/server/loaders";

export const metadata: Metadata = {
  title: "Revisión y errores · Backoffice",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * B3 · Revision y errores: ubicaciones pendientes (D9, L13), errores agrupados (D17) y envios fallidos del outbox
 * (D15). Cada seccion tiene su filtro y su pagina en la URL y falla por separado: si una no carga, las otras siguen.
 * Ninguna muestra datos de personas (D20, SEC-15).
 */
export default async function AdminReviewPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const t = MESSAGES.review;
  const { filters, errorQuery, outboxQuery } = parseReviewSearch(await searchParams);
  const returnTo = `${ROUTES.adminReview}${reviewHref(filters)}`;

  const [locations, errors, outbox, tenants] = await Promise.all([
    loadCatalogReviews(apiLocationsQuery(filters.locationsPage), returnTo),
    loadErrors(apiErrorQuery(errorQuery), returnTo),
    loadFailedJobs(apiOutboxQuery(outboxQuery), returnTo),
    loadTenants("?pageSize=100&sort=slug&order=asc", returnTo),
  ]);
  const tenantOptions = tenants.ok
    ? tenants.data.items.map((tenant) => ({ id: tenant.id, label: tenant.name ?? tenant.slug }))
    : [];
  const nowMs = currentTimeMs();

  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-bold md:text-3xl">{t.title}</h1>

      <section aria-labelledby="ubicaciones-title" className="space-y-3">
        <h2 id="ubicaciones-title" className="text-lg font-semibold">
          {t.locations.title}
        </h2>
        <p className="text-sm text-muted-foreground">{t.locations.intro}</p>
        {!locations.ok ? (
          <LoadError title={t.locations.errorTitle} retryHref={returnTo} />
        ) : locations.data.items.length === 0 ? (
          <EmptyState title={t.locations.emptyTitle} text={t.locations.emptyText} />
        ) : (
          <>
            <CatalogReview items={locations.data.items} />
            <Pager
              page={locations.data.page}
              totalPages={Math.ceil(locations.data.total / locations.data.pageSize)}
              total={locations.data.total}
              label={t.locations.title}
              hrefFor={(page) =>
                `${ROUTES.adminReview}${reviewHref({ ...filters, locationsPage: page })}`
              }
            />
          </>
        )}
      </section>

      <section aria-labelledby="errores-title" className="space-y-3">
        <h2 id="errores-title" className="text-lg font-semibold">
          {t.errors.title}
        </h2>
        <p className="text-sm text-muted-foreground">{t.errors.intro}</p>
        <ErrorFilters filters={filters} tenants={tenantOptions} />
        {!errors.ok ? (
          <LoadError title={t.errors.errorTitle} retryHref={returnTo} />
        ) : (
          <ErrorsTable errors={errors.data} filters={filters} nowMs={nowMs} />
        )}
      </section>

      <section aria-labelledby="envios-title" className="space-y-3">
        <h2 id="envios-title" className="text-lg font-semibold">
          {t.outbox.title}
        </h2>
        <p className="text-sm text-muted-foreground">{t.outbox.intro}</p>
        <OutboxFilters filters={filters} />
        {!outbox.ok ? (
          <LoadError title={t.outbox.errorTitle} retryHref={returnTo} />
        ) : (
          <OutboxTable jobs={outbox.data} filters={filters} />
        )}
      </section>
    </div>
  );
}
