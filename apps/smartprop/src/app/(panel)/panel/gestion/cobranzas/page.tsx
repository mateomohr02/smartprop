import { LEASE_PAYMENT_STATUSES } from "@smartprop/shared";
import type { Metadata } from "next";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { StateCard } from "@/components/ui/state-card";
import { getSessionView } from "@/lib/auth/session";
import { cn } from "@/lib/utils";
import {
  CollectionsForbidden,
  isForbidden,
} from "@/modules/management/collections/components/collection-states";
import { PaymentsTable } from "@/modules/management/collections/components/payments-table";
import {
  apiPaymentQuery,
  paymentListHref,
  parsePaymentSearch,
} from "@/modules/management/collections/lib/list-query";
import { COLLECTION_NEW_PATH } from "@/modules/management/collections/lib/paths";
import {
  COLLECTION_MESSAGES,
  PAYMENT_STATUS_LABELS,
} from "@/modules/management/collections/messages";
import { loadPayments } from "@/modules/management/collections/server/loaders";
import { FilterChips } from "@/modules/management/shared/components/filter-chips";
import { ListPagination } from "@/modules/management/shared/components/list-pagination";
import { FeatureUnavailable } from "@/modules/management/shared/components/screen-states";
import { NavIcon } from "@/modules/shell/components/nav-icons";

export const metadata: Metadata = {
  title: "Cobranzas",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * G6 · Cobranzas: cobros registrados con su recibo y acceso al registro de un cobro nuevo. Dueño y admin siempre; el
 * agente solo si el dueño activó `agentsCanCollect` (si no, la API responde 403 y se explica).
 */
export default async function CollectionsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const t = COLLECTION_MESSAGES.list;
  const { filters, page } = parsePaymentSearch(await searchParams);
  const returnTo = paymentListHref(filters, page);
  const [session, payments] = await Promise.all([
    getSessionView(),
    loadPayments(apiPaymentQuery(filters, page), returnTo),
  ]);
  const role = session?.profile.role ?? "agent";

  const chips = [
    { label: t.allStatuses, status: "" as const },
    ...LEASE_PAYMENT_STATUSES.map((status) => ({ label: PAYMENT_STATUS_LABELS[status], status })),
  ].map((chip) => ({
    label: chip.label,
    href: paymentListHref({ status: chip.status }),
    active: filters.status === chip.status,
  }));

  return (
    <section className="space-y-4" aria-labelledby="titulo-cobranzas">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 id="titulo-cobranzas" className="text-2xl font-bold md:text-3xl">
            {t.title}
          </h1>
          <p className="text-sm text-muted-foreground">{t.subtitle}</p>
        </div>
        {payments.ok || !isForbidden(payments) ? (
          <Link href={COLLECTION_NEW_PATH} className={cn(buttonVariants())}>
            {t.newButton}
          </Link>
        ) : null}
      </div>

      {!payments.ok && payments.code === "FEATURE_NOT_AVAILABLE" ? (
        <FeatureUnavailable />
      ) : isForbidden(payments) ? (
        <CollectionsForbidden role={role} />
      ) : !payments.ok ? (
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
      ) : payments.data.total === 0 && filters.status === "" ? (
        <StateCard icon={<NavIcon name="list" className="size-7" />} title={t.emptyTitle}>
          {t.emptyText}
        </StateCard>
      ) : (
        <>
          <FilterChips label={t.filterLabel} chips={chips} />
          {payments.data.items.length === 0 ? (
            <StateCard icon={<NavIcon name="search" className="size-7" />} title={t.noResultsTitle}>
              {t.noResultsText}
            </StateCard>
          ) : (
            <PaymentsTable items={payments.data.items} />
          )}
          <ListPagination
            page={payments.data.page}
            totalPages={payments.data.totalPages}
            total={payments.data.total}
            hrefFor={(target) => paymentListHref(filters, target)}
          />
        </>
      )}
    </section>
  );
}
