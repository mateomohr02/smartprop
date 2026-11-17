import type { Metadata } from "next";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { ROUTES } from "@/config/routes";
import { getSessionView } from "@/lib/auth/session";
import { cn } from "@/lib/utils";
import { ListingFilters } from "@/modules/property/components/listing-filters";
import { ListPagination } from "@/modules/property/components/list-pagination";
import { ListingsTable } from "@/modules/property/components/listings-table";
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

  const [session, listings, catalogs] = await Promise.all([
    getSessionView(),
    loadListings(apiListQuery(query), returnTo),
    loadCatalogs(returnTo),
  ]);
  const role = session?.profile.role ?? "agent";
  const filtered = hasFilters(filters);

  return (
    <section className="space-y-4" aria-labelledby="titulo-propiedades">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 id="titulo-propiedades" className="text-2xl font-semibold">
          {t.title}
        </h1>
        <Link href={ROUTES.propertyNew} className={cn(buttonVariants())}>
          {t.newButton}
        </Link>
      </div>

      {!listings.ok ? (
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
      ) : listings.data.total === 0 && !filtered ? (
        <div className="rounded-md border border-dashed border-border bg-surface p-8 text-center">
          <p className="text-base font-semibold">{t.emptyTitle}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t.emptyText}</p>
          <Link href={ROUTES.propertyNew} className={cn(buttonVariants(), "mt-4")}>
            {t.emptyCta}
          </Link>
        </div>
      ) : (
        <>
          <ListingFilters
            filters={filters}
            propertyTypes={catalogs.ok ? catalogs.data.propertyTypes : []}
          />
          {listings.data.items.length === 0 ? (
            <div className="rounded-md border border-dashed border-border bg-surface p-8 text-center">
              <p className="text-base font-semibold">{t.noResultsTitle}</p>
              <p className="mt-1 text-sm text-muted-foreground">{t.noResultsText}</p>
            </div>
          ) : (
            <ListingsTable items={listings.data.items} role={role} />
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
