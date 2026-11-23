import { FilterDisclosure } from "@/components/ui/filter-disclosure";
import type { Metadata } from "next";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { StateCard } from "@/components/ui/state-card";
import { NavIcon } from "@/modules/shell/components/nav-icons";
import { buttonVariants } from "@/components/ui/button";
import { ROUTES } from "@/config/routes";
import { cn } from "@/lib/utils";
import { LeadFiltersForm } from "@/modules/lead/components/lead-filters";
import { LeadPagination } from "@/modules/lead/components/lead-pagination";
import { LeadsTable } from "@/modules/lead/components/leads-table";
import { TableToolbar } from "@/components/ui/table-controls";
import { LEAD_EXTRA_COLUMNS, leadColumns } from "@/modules/lead/lib/table-columns";
import { ManualLeadDialog } from "@/modules/lead/components/manual-lead-dialog";
import { resolveTimezone } from "@/modules/lead/lib/datetime";
import {
  apiLeadQuery,
  hasLeadFilters,
  leadsHref,
  parseLeadSearch,
} from "@/modules/lead/lib/list-query";
import { MESSAGES } from "@/modules/lead/messages";
import { loadLeads, loadListingOptions, loadUserLookup } from "@/modules/lead/server/loaders";
import { loadPanelSession, sessionTimezone } from "@/modules/shell/server/loaders";

export const metadata: Metadata = {
  title: "Leads",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * P4 · Bandeja de leads: filtros, busqueda y paginacion en la URL. Todos los usuarios de la inmobiliaria ven todos
 * los leads (D6, D10); "Mis leads" es el filtro `asignado=me` (el usuario sale de la sesion en la API).
 */
export default async function LeadsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const t = MESSAGES.list;
  const { filters, page, query, invalidRange } = parseLeadSearch(await searchParams);
  const returnTo = `${ROUTES.leads}${leadsHref(filters, page)}`;

  const [panelSession, leads, agents, listingOptions] = await Promise.all([
    loadPanelSession(returnTo),
    loadLeads(apiLeadQuery(query), returnTo),
    // Todos los compañeros del tenant, tambien para el rol agente (`GET /users/lookup`).
    loadUserLookup(returnTo),
    loadListingOptions(returnTo),
  ]);
  const timeZone = resolveTimezone(sessionTimezone(panelSession));
  const listings = listingOptions.filter((listing) => listing.status !== "draft");
  const filtered = hasLeadFilters(filters);
  const columns = leadColumns({ agents, listings: listingOptions });
  const listingTitle = filters.listingId
    ? (listingOptions.find((listing) => listing.id === filters.listingId)?.title ?? null)
    : null;

  return (
    <section className="space-y-4" aria-labelledby="titulo-leads">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 id="titulo-leads" className="text-2xl font-bold md:text-3xl">
          {t.title}
        </h1>
        <ManualLeadDialog listings={listings} agents={agents} />
      </div>

      {invalidRange ? <Alert variant="warning">{t.invalidRange}</Alert> : null}

      {!leads.ok ? (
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
      ) : leads.data.total === 0 && !filtered ? (
        <StateCard
          icon={<NavIcon name="users" className="size-7" />}
          title={t.emptyTitle}
          action={
            <ManualLeadDialog
              listings={listings}
              agents={agents}
              triggerLabel={t.emptyCta}
              triggerVariant="outline"
            />
          }
        >
          {t.emptyText}
        </StateCard>
      ) : (
        <>
          {filters.listingId ? (
            <p className="flex flex-wrap items-center gap-2 text-sm">
              <span className="rounded-full bg-muted px-3 py-1">
                {t.listingFilter(listingTitle ?? t.noListing)}
              </span>
              <Link
                href={`${ROUTES.leads}${leadsHref({ ...filters, listingId: "" })}`}
                className="text-primary underline underline-offset-2"
              >
                {t.clearListing}
              </Link>
            </p>
          ) : null}
          <FilterDisclosure active={filtered}>
            <LeadFiltersForm filters={filters} agents={agents} />
          </FilterDisclosure>
          <TableToolbar table="lead" columns={columns} extra={LEAD_EXTRA_COLUMNS} />
          {leads.data.items.length === 0 ? (
            <StateCard icon={<NavIcon name="search" className="size-7" />} title={t.noResultsTitle}>
              {t.noResultsText}
            </StateCard>
          ) : (
            <LeadsTable items={leads.data.items} timeZone={timeZone} columns={columns} />
          )}
          <LeadPagination
            filters={filters}
            page={leads.data.page}
            totalPages={leads.data.totalPages}
            total={leads.data.total}
          />
        </>
      )}
    </section>
  );
}
