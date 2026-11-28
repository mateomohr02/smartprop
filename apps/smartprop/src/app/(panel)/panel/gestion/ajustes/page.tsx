import { ADJUSTMENT_STATUSES } from "@smartprop/shared";
import type { Metadata } from "next";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { StateCard } from "@/components/ui/state-card";
import { cn } from "@/lib/utils";
import { AdjustmentsTable } from "@/modules/management/adjustments/components/adjustments-table";
import {
  adjustmentListHref,
  apiAdjustmentQuery,
  parseAdjustmentSearch,
} from "@/modules/management/adjustments/lib/list-query";
import { MESSAGES, STATUS_LABELS } from "@/modules/management/adjustments/messages";
import { loadAdjustments } from "@/modules/management/adjustments/server/loaders";
import { FilterChips } from "@/modules/management/shared/components/filter-chips";
import { ListPagination } from "@/modules/management/shared/components/list-pagination";
import {
  FeatureUnavailable,
  NoPermission,
} from "@/modules/management/shared/components/screen-states";
import { NavIcon } from "@/modules/shell/components/nav-icons";

export const metadata: Metadata = {
  title: "Ajustes de alquiler",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * G7 · Ajustes de alquiler por indice: lista con filtro por estado (y por contrato, desde la pestaña «Ajustes» de la ficha) y
 * paginacion en la URL. Solo dueño y admin: para un agente la API responde 403 y se explica.
 */
export default async function AdjustmentsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const t = MESSAGES.list;
  const { filters, page } = parseAdjustmentSearch(await searchParams);
  const returnTo = adjustmentListHref(filters, page);
  const adjustments = await loadAdjustments(apiAdjustmentQuery(filters, page), returnTo);

  const chips = [
    { label: t.all, status: "" as const },
    ...ADJUSTMENT_STATUSES.map((status) => ({ label: STATUS_LABELS[status], status })),
  ].map((chip) => ({
    label: chip.label,
    href: adjustmentListHref({ ...filters, status: chip.status }),
    active: filters.status === chip.status,
  }));

  return (
    <section className="space-y-4" aria-labelledby="titulo-ajustes">
      <div className="space-y-1">
        <h1 id="titulo-ajustes" className="text-2xl font-bold md:text-3xl">
          {t.title}
        </h1>
        <p className="text-sm text-muted-foreground">{t.intro}</p>
      </div>

      {!adjustments.ok && adjustments.code === "FEATURE_NOT_AVAILABLE" ? (
        <FeatureUnavailable />
      ) : !adjustments.ok && adjustments.statusCode === 403 ? (
        <NoPermission />
      ) : !adjustments.ok ? (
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
      ) : adjustments.data.total === 0 && filters.status === "" ? (
        <>
          {filters.contractId ? (
            <p className="text-sm text-muted-foreground">
              {t.filteredByLease}{" "}
              <Link
                href={adjustmentListHref({ status: "", contractId: "" })}
                className="text-primary underline underline-offset-2"
              >
                {t.clearLease}
              </Link>
            </p>
          ) : null}
          <StateCard icon={<NavIcon name="chart" className="size-7" />} title={t.emptyTitle}>
            {t.emptyText}
          </StateCard>
        </>
      ) : (
        <>
          <FilterChips label={t.filterLabel} chips={chips} />
          {filters.contractId ? (
            <p className="text-sm text-muted-foreground">
              {t.filteredByLease}{" "}
              <Link
                href={adjustmentListHref({ status: filters.status, contractId: "" })}
                className="text-primary underline underline-offset-2"
              >
                {t.clearLease}
              </Link>
            </p>
          ) : null}
          {adjustments.data.items.length === 0 ? (
            <StateCard icon={<NavIcon name="search" className="size-7" />} title={t.noResultsTitle}>
              {t.noResultsText}
            </StateCard>
          ) : (
            <AdjustmentsTable items={adjustments.data.items} />
          )}
          <ListPagination
            page={adjustments.data.page}
            totalPages={adjustments.data.totalPages}
            total={adjustments.data.total}
            hrefFor={(target) => adjustmentListHref(filters, target)}
          />
        </>
      )}
    </section>
  );
}
