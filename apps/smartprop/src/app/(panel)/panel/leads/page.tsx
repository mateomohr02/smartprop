import type { Metadata } from "next";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { ROUTES } from "@/config/routes";
import { cn } from "@/lib/utils";
import { LeadFiltersForm } from "@/modules/lead/components/lead-filters";
import { LeadPagination } from "@/modules/lead/components/lead-pagination";
import { LeadsTable } from "@/modules/lead/components/leads-table";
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
  const listingTitle = filters.listingId
    ? (listingOptions.find((listing) => listing.id === filters.listingId)?.title ?? null)
    : null;

  return (
    <section className="space-y-4" aria-labelledby="titulo-leads">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 id="titulo-leads" className="text-2xl font-semibold">
          {t.title}
        </h1>
        <ManualLeadDialog listings={listings} agents={agents} />
      </div>

      {invalidRange ? <Alert variant="warning">{t.invalidRange}</Alert> : null}

      {!leads.ok ? (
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
      ) : leads.data.total === 0 && !filtered ? (
        <div className="rounded-md border border-dashed border-border bg-surface p-8 text-center">
          <p className="text-base font-semibold">{t.emptyTitle}</p>
          <p className="mx-auto mt-1 max-w-prose text-sm text-muted-foreground">{t.emptyText}</p>
          <div className="mt-4 flex justify-center">
            <ManualLeadDialog
              listings={listings}
              agents={agents}
              triggerLabel={t.emptyCta}
              triggerVariant="outline"
            />
          </div>
        </div>
      ) : (
        <>
          {filters.listingId ? (
            <p className="flex flex-wrap items-center gap-2 text-sm">
              <span className="rounded-full border border-border bg-muted px-3 py-1">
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
          <LeadFiltersForm filters={filters} agents={agents} />
          {leads.data.items.length === 0 ? (
            <div className="rounded-md border border-dashed border-border bg-surface p-8 text-center">
              <p className="text-base font-semibold">{t.noResultsTitle}</p>
              <p className="mt-1 text-sm text-muted-foreground">{t.noResultsText}</p>
            </div>
          ) : (
            <LeadsTable items={leads.data.items} timeZone={timeZone} />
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
