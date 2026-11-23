import { FilterDisclosure } from "@/components/ui/filter-disclosure";
import type { Metadata } from "next";
import Link from "next/link";
import { StateCard } from "@/components/ui/state-card";
import { NavIcon } from "@/modules/shell/components/nav-icons";
import { buttonVariants } from "@/components/ui/button";
import { ROUTES } from "@/config/routes";
import { getSessionView } from "@/lib/auth/session";
import { cn } from "@/lib/utils";
import { ListingFilters } from "@/modules/property/components/listing-filters";
import { ListPagination } from "@/modules/property/components/list-pagination";
import { ListingsTable } from "@/modules/property/components/listings-table";
import { TableToolbar } from "@/components/ui/table-controls";
import { loadUserLookup } from "@/modules/lead/server/loaders";
import { LISTING_EXTRA_COLUMNS, listingColumns } from "@/modules/property/lib/table-columns";
import {
  apiListQuery,
  hasFilters,
  listHref,
  parseListSearch,
} from "@/modules/property/lib/list-query";
import { MESSAGES } from "@/modules/property/messages";
import { loadCatalogs, loadListings } from "@/modules/property/server/loaders";

export const metadata: Metadata = {
  title: "Propiedades",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

/** P2 · Propiedades: una fila por publicacion, con filtros y paginacion en la URL. */
export default async function PropertiesPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const t = MESSAGES.list;
  const { filters, page, query } = parseListSearch(await searchParams);
  const returnTo = `${ROUTES.properties}${listHref(filters, page)}`;

  const [session, listings, catalogs, agents] = await Promise.all([
    getSessionView(),
    loadListings(apiListQuery(query), returnTo),
    loadCatalogs(returnTo),
    loadUserLookup(returnTo),
  ]);
  const role = session?.profile.role ?? "agent";
  const filtered = hasFilters(filters);
  const columns = listingColumns({ agents, items: listings.ok ? listings.data.items : [] });

  return (
    <section className="space-y-4" aria-labelledby="titulo-propiedades">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 id="titulo-propiedades" className="text-2xl font-bold md:text-3xl">
          {t.title}
        </h1>
        <Link href={ROUTES.propertyNew} className={cn(buttonVariants())}>
          {t.newButton}
        </Link>
      </div>

      {!listings.ok ? (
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
      ) : listings.data.total === 0 && !filtered ? (
        <StateCard
          icon={<NavIcon name="building" className="size-7" />}
          title={t.emptyTitle}
          action={
            <Link href={ROUTES.propertyNew} className={cn(buttonVariants())}>
              {t.emptyCta}
            </Link>
          }
        >
          {t.emptyText}
        </StateCard>
      ) : (
        <>
          <FilterDisclosure active={filtered}>
            <ListingFilters
              filters={filters}
              propertyTypes={catalogs.ok ? catalogs.data.propertyTypes : []}
            />
          </FilterDisclosure>
          <TableToolbar table="listing" columns={columns} extra={LISTING_EXTRA_COLUMNS} />
          {listings.data.items.length === 0 ? (
            <StateCard icon={<NavIcon name="search" className="size-7" />} title={t.noResultsTitle}>
              {t.noResultsText}
            </StateCard>
          ) : (
            <ListingsTable items={listings.data.items} role={role} columns={columns} />
          )}
          <ListPagination
            filters={filters}
            page={listings.data.page}
            totalPages={listings.data.totalPages}
            total={listings.data.total}
          />
        </>
      )}
    </section>
  );
}
