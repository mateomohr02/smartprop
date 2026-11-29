import { LEASE_PAYMENT_STATUSES } from "@smartprop/shared";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { StateCard } from "@/components/ui/state-card";
import { getSessionView } from "@/lib/auth/session";
import { cn } from "@/lib/utils";
import {
  CollectionsForbidden,
  isForbidden,
} from "@/modules/management/collections/components/collection-states";
import { DebtTable } from "@/modules/management/collections/components/debt-table";
import { PaymentsTable } from "@/modules/management/collections/components/payments-table";
import {
  apiPaymentQuery,
  paymentListHref,
  parsePaymentSearch,
} from "@/modules/management/collections/lib/list-query";
import { newPaymentPath } from "@/modules/management/collections/lib/paths";
import {
  COLLECTION_MESSAGES,
  PAYMENT_STATUS_LABELS,
} from "@/modules/management/collections/messages";
import { loadContractDebt, loadPayments } from "@/modules/management/collections/server/loaders";
import { LeaseTabs } from "@/modules/management/installments/components/lease-tabs";
import { LEASES_PATH } from "@/modules/management/leases/lib/paths";
import {
  STATUS_LABELS as LEASE_STATUS_LABELS,
  STATUS_TONES as LEASE_STATUS_TONES,
} from "@/modules/management/leases/messages";
import { loadLease } from "@/modules/management/leases/server/loaders";
import { FilterChips } from "@/modules/management/shared/components/filter-chips";
import { ListPagination } from "@/modules/management/shared/components/list-pagination";
import { LoadError } from "@/modules/management/shared/components/screen-states";
import { NavIcon } from "@/modules/shell/components/nav-icons";

export const metadata: Metadata = {
  title: "Cobros del contrato",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

const Id = z.uuid();
type SearchParams = Record<string, string | string[] | undefined>;

/**
 * G5 · pestaña «Cobros» de la ficha del contrato: la deuda a hoy (vencida y por vencer, con punitorios estimados), los cobros
 * registrados con su recibo y el acceso a «Registrar cobro». Un contrato de otra inmobiliaria responde 404. Para un
 * agente sin `agentsCanCollect` la API responde 403 a los cobros y se explica.
 */
export default async function LeasePaymentsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const t = COLLECTION_MESSAGES.contractTab;
  const l = COLLECTION_MESSAGES.list;
  const { id } = await params;
  if (!Id.safeParse(id).success) notFound();
  const { filters, page } = parsePaymentSearch(await searchParams);
  const returnTo = paymentListHref(filters, page, id);

  const [session, lease, payments, debt] = await Promise.all([
    getSessionView(),
    loadLease(id, returnTo),
    loadPayments(apiPaymentQuery(filters, page, id), returnTo),
    loadContractDebt(id, returnTo),
  ]);
  if (!lease.ok && lease.statusCode === 404) notFound();
  if (!lease.ok && lease.locked) {
    return (
      <StateCard
        icon={<NavIcon name="lock" className="size-7" />}
        title="La gestión no está disponible"
      >
        Tu plan todavía no incluye la gestión inmobiliaria.
      </StateCard>
    );
  }
  if (!lease.ok) return <LoadError href={returnTo} />;

  const role = session?.profile.role ?? "agent";
  const data = lease.data;
  const forbidden = isForbidden(payments);
  const chips = [
    { label: l.allStatuses, status: "" as const },
    ...LEASE_PAYMENT_STATUSES.map((status) => ({ label: PAYMENT_STATUS_LABELS[status], status })),
  ].map((chip) => ({
    label: chip.label,
    href: paymentListHref({ status: chip.status }, 1, id),
    active: filters.status === chip.status,
  }));

  return (
    <section className="space-y-4" aria-labelledby="titulo-cobros">
      <div className="space-y-2">
        <p className="text-sm">
          <Link
            href={LEASES_PATH}
            className="inline-flex min-h-11 items-center text-primary underline underline-offset-2"
          >
            Volver a contratos
          </Link>
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <h1 id="titulo-cobros" className="text-2xl font-bold break-words md:text-3xl">
            {data.property.address}
          </h1>
          <Badge tone={LEASE_STATUS_TONES[data.status]}>{LEASE_STATUS_LABELS[data.status]}</Badge>
        </div>
        <p className="text-sm text-muted-foreground">
          {`Contrato N.º ${data.number} · ${data.lessee.name}`}
        </p>
      </div>

      <LeaseTabs leaseId={id} active="payments" role={role} />

      {forbidden ? (
        <CollectionsForbidden role={role} />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">{t.debtTitle}</h2>
            {data.status === "draft" ? null : (
              <Link href={newPaymentPath(id)} className={cn(buttonVariants())}>
                {t.register}
              </Link>
            )}
          </div>
          {data.status === "draft" ? (
            <StateCard icon={<NavIcon name="lock" className="size-7" />} title={t.draftNote} />
          ) : !debt.ok ? (
            <LoadError href={returnTo} />
          ) : debt.data.installments.length === 0 ? (
            <StateCard icon={<NavIcon name="list" className="size-7" />} title={t.noDebt} />
          ) : (
            <DebtTable debt={debt.data} />
          )}

          <h2 className="text-lg font-semibold">{t.paymentsTitle}</h2>
          {!payments.ok ? (
            <LoadError href={returnTo} />
          ) : payments.data.total === 0 && filters.status === "" ? (
            <StateCard icon={<NavIcon name="list" className="size-7" />} title={t.emptyPayments} />
          ) : (
            <>
              <FilterChips label={l.filterLabel} chips={chips} />
              {payments.data.items.length === 0 ? (
                <StateCard
                  icon={<NavIcon name="search" className="size-7" />}
                  title={l.noResultsTitle}
                >
                  {l.noResultsText}
                </StateCard>
              ) : (
                <PaymentsTable items={payments.data.items} showContract={false} />
              )}
              <ListPagination
                page={payments.data.page}
                totalPages={payments.data.totalPages}
                total={payments.data.total}
                hrefFor={(target) => paymentListHref(filters, target, id)}
              />
            </>
          )}
        </>
      )}
    </section>
  );
}
