import { FilterDisclosure } from "@/components/ui/filter-disclosure";
import type { Metadata } from "next";
import { Alert } from "@/components/ui/alert";
import { ROUTES } from "@/config/routes";
import { EmptyState, LoadError } from "@/modules/admin/components/load-error";
import { NewTenantDialog } from "@/modules/admin/components/new-tenant-dialog";
import { Pager } from "@/modules/admin/components/pager";
import { TenantsFiltersForm } from "@/modules/admin/components/tenants-filters";
import { TenantsTable } from "@/modules/admin/components/tenants-table";
import {
  apiTenantQuery,
  hasTenantFilters,
  parseTenantSearch,
  tenantsHref,
} from "@/modules/admin/lib/list-query";
import { MESSAGES } from "@/modules/admin/messages";
import { loadTenants } from "@/modules/admin/server/loaders";

export const metadata: Metadata = {
  title: "Inmobiliarias · Backoffice",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * B1 · Inmobiliarias: lista con filtros y paginacion en la URL, y alta (genera el comando `onboard`). Solo el
 * superadmin con 2FA llega aca (layout y proxy) y la API vuelve a decidirlo en cada pedido.
 */
export default async function AdminTenantsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const t = MESSAGES.tenants;
  const { filters, page, query, ignored } = parseTenantSearch(await searchParams);
  const returnTo = `${ROUTES.adminHome}${tenantsHref(filters, page)}`;
  const tenants = await loadTenants(apiTenantQuery(query), returnTo);
  const filtered = hasTenantFilters(filters);

  return (
    <section className="space-y-4" aria-labelledby="titulo-inmobiliarias">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 id="titulo-inmobiliarias" className="text-2xl font-bold md:text-3xl">
          {t.title}
        </h1>
        <NewTenantDialog />
      </div>

      {ignored ? <Alert variant="warning">{t.invalidParams}</Alert> : null}

      {!tenants.ok ? (
        <LoadError title={t.errorTitle} retryHref={returnTo} />
      ) : tenants.data.total === 0 && !filtered ? (
        <div className="space-y-4">
          <EmptyState title={t.emptyTitle} text={t.emptyText} />
          <div className="flex justify-center">
            <NewTenantDialog triggerLabel="Crear la primera" triggerVariant="outline" />
          </div>
        </div>
      ) : (
        <>
          <FilterDisclosure active={filtered}>
            <TenantsFiltersForm filters={filters} />
          </FilterDisclosure>
          {tenants.data.items.length === 0 ? (
            <EmptyState title={t.noResultsTitle} text={t.noResultsText} />
          ) : (
            <TenantsTable items={tenants.data.items} />
          )}
          <Pager
            page={tenants.data.page}
            totalPages={tenants.data.totalPages}
            total={tenants.data.total}
            hrefFor={(target) => `${ROUTES.adminHome}${tenantsHref(filters, target)}`}
          />
        </>
      )}
    </section>
  );
}
