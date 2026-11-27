import type { Metadata } from "next";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { StateCard } from "@/components/ui/state-card";
import { cn } from "@/lib/utils";
import { LeaseFilters } from "@/modules/management/leases/components/lease-filters";
import { LeasePagination } from "@/modules/management/leases/components/lease-pagination";
import { LeasesTable } from "@/modules/management/leases/components/leases-table";
import {
  apiLeaseQuery,
  hasLeaseFilters,
  leaseListHref,
  parseLeaseSearch,
} from "@/modules/management/leases/lib/list-query";
import { LEASE_NEW_PATH } from "@/modules/management/leases/lib/paths";
import { MESSAGES } from "@/modules/management/leases/messages";
import { loadLeases } from "@/modules/management/leases/server/loaders";
import { NavIcon } from "@/modules/shell/components/nav-icons";

export const metadata: Metadata = {
  title: "Contratos",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

/** G4 · Contratos: lista con filtros y paginacion en la URL; el alta guiada esta en `/nuevo`. */
export default async function LeasesPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const t = MESSAGES.list;
  const { filters, page } = parseLeaseSearch(await searchParams);
  const returnTo = leaseListHref(filters, page);
  const leases = await loadLeases(apiLeaseQuery(filters, page), returnTo);
  const filtered = hasLeaseFilters(filters);

  return (
    <section className="space-y-4" aria-labelledby="titulo-contratos">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 id="titulo-contratos" className="text-2xl font-bold md:text-3xl">
          {t.title}
        </h1>
        {leases.ok || !leases.locked ? (
          <Link href={LEASE_NEW_PATH} className={cn(buttonVariants())}>
            {t.newButton}
          </Link>
        ) : null}
      </div>

      {!leases.ok && leases.locked ? (
        <StateCard icon={<NavIcon name="lock" className="size-7" />} title={t.lockedTitle}>
          {t.lockedText}
        </StateCard>
      ) : !leases.ok ? (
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
      ) : leases.data.total === 0 && !filtered ? (
        <StateCard
          icon={<NavIcon name="list" className="size-7" />}
          title={t.emptyTitle}
          action={
            <Link href={LEASE_NEW_PATH} className={cn(buttonVariants())}>
              {t.emptyCta}
            </Link>
          }
        >
          {t.emptyText}
        </StateCard>
      ) : (
        <>
          <LeaseFilters filters={filters} />
          {leases.data.items.length === 0 ? (
            <StateCard icon={<NavIcon name="search" className="size-7" />} title={t.noResultsTitle}>
              {t.noResultsText}
            </StateCard>
          ) : (
            <LeasesTable items={leases.data.items} />
          )}
          <LeasePagination
            filters={filters}
            page={leases.data.page}
            totalPages={leases.data.totalPages}
            total={leases.data.total}
          />
        </>
      )}
    </section>
  );
}
