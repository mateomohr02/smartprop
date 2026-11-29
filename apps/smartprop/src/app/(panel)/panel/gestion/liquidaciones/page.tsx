import { SETTLEMENT_STATUSES } from "@smartprop/shared";
import type { Metadata } from "next";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { StateCard } from "@/components/ui/state-card";
import { cn } from "@/lib/utils";
import { SettlementsTable } from "@/modules/management/settlements/components/settlements-table";
import {
  apiSettlementQuery,
  parseSettlementSearch,
  settlementListHref,
} from "@/modules/management/settlements/lib/list-query";
import { SETTLEMENT_NEW_PATH, SETTLEMENTS_PATH } from "@/modules/management/settlements/lib/paths";
import {
  SETTLEMENT_MESSAGES,
  SETTLEMENT_STATUS_LABELS,
} from "@/modules/management/settlements/messages";
import { loadSettlements } from "@/modules/management/settlements/server/loaders";
import { FilterChips } from "@/modules/management/shared/components/filter-chips";
import { ListPagination } from "@/modules/management/shared/components/list-pagination";
import {
  FeatureUnavailable,
  NoPermission,
} from "@/modules/management/shared/components/screen-states";
import { isFeatureOff } from "@/modules/management/shared/server/load";
import { NavIcon } from "@/modules/shell/components/nav-icons";

export const metadata: Metadata = {
  title: "Liquidaciones",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * G8 · Liquidaciones a propietarios: borradores, emitidas, pagadas y anuladas, con acceso a crear una nueva. Solo dueño y
 * administrador: para un agente la API responde 403 y se explica. El filtro por propietario viaja en la URL (acceso desde su ficha).
 */
export default async function SettlementsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const t = SETTLEMENT_MESSAGES.list;
  const { filters, page } = parseSettlementSearch(await searchParams);
  const returnTo = settlementListHref(filters, page);
  const settlements = await loadSettlements(apiSettlementQuery(filters, page), returnTo);

  const chips = [
    { label: t.allStatuses, status: "" as const },
    ...SETTLEMENT_STATUSES.map((status) => ({ label: SETTLEMENT_STATUS_LABELS[status], status })),
  ].map((chip) => ({
    label: chip.label,
    href: settlementListHref({ ...filters, status: chip.status }),
    active: filters.status === chip.status,
  }));

  return (
    <section className="space-y-4" aria-labelledby="titulo-liquidaciones">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 id="titulo-liquidaciones" className="text-2xl font-bold md:text-3xl">
            {t.title}
          </h1>
          <p className="text-sm text-muted-foreground">{t.subtitle}</p>
        </div>
        {settlements.ok ? (
          <Link href={SETTLEMENT_NEW_PATH} className={cn(buttonVariants())}>
            {t.newButton}
          </Link>
        ) : null}
      </div>

      {isFeatureOff(settlements) ? (
        <FeatureUnavailable />
      ) : !settlements.ok && settlements.statusCode === 403 ? (
        <NoPermission />
      ) : !settlements.ok ? (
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
      ) : settlements.data.total === 0 && filters.status === "" && filters.ownerPersonId === "" ? (
        <StateCard icon={<NavIcon name="list" className="size-7" />} title={t.emptyTitle}>
          {t.emptyText}
        </StateCard>
      ) : (
        <>
          {filters.ownerPersonId ? (
            <p className="text-sm text-muted-foreground">
              {t.byOwner}{" "}
              <Link
                href={SETTLEMENTS_PATH}
                className="inline-flex min-h-11 items-center text-primary underline underline-offset-2"
              >
                {t.clearOwner}
              </Link>
            </p>
          ) : null}
          <FilterChips label={t.filterLabel} chips={chips} />
          {settlements.data.items.length === 0 ? (
            <StateCard icon={<NavIcon name="search" className="size-7" />} title={t.noResultsTitle}>
              {t.noResultsText}
            </StateCard>
          ) : (
            <SettlementsTable items={settlements.data.items} />
          )}
          <ListPagination
            page={settlements.data.page}
            totalPages={settlements.data.totalPages}
            total={settlements.data.total}
            hrefFor={(target) => settlementListHref(filters, target)}
          />
        </>
      )}
    </section>
  );
}
