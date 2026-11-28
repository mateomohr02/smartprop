import { INSTALLMENT_STATUSES } from "@smartprop/shared";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { buttonVariants } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { StateCard } from "@/components/ui/state-card";
import { getSessionView } from "@/lib/auth/session";
import { cn } from "@/lib/utils";
import { InstallmentsTable } from "@/modules/management/installments/components/installments-table";
import { LeaseTabs } from "@/modules/management/installments/components/lease-tabs";
import {
  apiInstallmentQuery,
  installmentListHref,
  parseInstallmentSearch,
} from "@/modules/management/installments/lib/list-query";
import { MESSAGES, STATUS_LABELS } from "@/modules/management/installments/messages";
import { loadInstallments } from "@/modules/management/installments/server/loaders";
import { LEASES_PATH } from "@/modules/management/leases/lib/paths";
import {
  STATUS_LABELS as LEASE_STATUS_LABELS,
  STATUS_TONES as LEASE_STATUS_TONES,
} from "@/modules/management/leases/messages";
import { loadLease } from "@/modules/management/leases/server/loaders";
import { FilterChips } from "@/modules/management/shared/components/filter-chips";
import { ListPagination } from "@/modules/management/shared/components/list-pagination";
import { LoadError, NoPermission } from "@/modules/management/shared/components/screen-states";
import { NavIcon } from "@/modules/shell/components/nav-icons";

export const metadata: Metadata = {
  title: "Cuotas del contrato",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

const Id = z.uuid();
type SearchParams = Record<string, string | string[] | undefined>;

/**
 * G5 · pestaña «Cuotas» de la ficha del contrato: lista de cuotas con su estado y si estan vencidas (la API lo deduce con
 * la zona horaria de la inmobiliaria). Un contrato que no es de esta inmobiliaria responde 404 y se muestra «no encontrado».
 */
export default async function LeaseInstallmentsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const t = MESSAGES.list;
  const { id } = await params;
  if (!Id.safeParse(id).success) notFound();
  const { filters, page } = parseInstallmentSearch(await searchParams);
  const returnTo = installmentListHref(id, filters, page);

  const [session, lease, installments] = await Promise.all([
    getSessionView(),
    loadLease(id, returnTo),
    loadInstallments(apiInstallmentQuery(id, filters, page), returnTo),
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
  const chips = [
    { label: t.allStatuses, status: "" as const },
    ...INSTALLMENT_STATUSES.map((status) => ({ label: STATUS_LABELS[status], status })),
  ].map((chip) => ({
    label: chip.label,
    href: installmentListHref(id, { status: chip.status }),
    active: filters.status === chip.status,
  }));
  const drafts = installments.ok
    ? installments.data.items.filter((item) => item.status === "draft").length
    : 0;

  return (
    <section className="space-y-4" aria-labelledby="titulo-cuotas">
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
          <h1 id="titulo-cuotas" className="text-2xl font-bold break-words md:text-3xl">
            {data.property.address}
          </h1>
          <Badge tone={LEASE_STATUS_TONES[data.status]}>{LEASE_STATUS_LABELS[data.status]}</Badge>
        </div>
        <p className="text-sm text-muted-foreground">
          {`Contrato N.º ${data.number} · ${data.lessee.name}`}
        </p>
      </div>

      <LeaseTabs leaseId={id} active="installments" role={role} />

      {!installments.ok &&
      installments.statusCode === 403 &&
      installments.code !== "FEATURE_NOT_AVAILABLE" ? (
        <NoPermission />
      ) : !installments.ok ? (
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
      ) : installments.data.total === 0 && filters.status === "" ? (
        <StateCard icon={<NavIcon name="list" className="size-7" />} title={t.emptyTitle}>
          {data.status === "draft" ? t.emptyDraft : t.emptyActive}
        </StateCard>
      ) : (
        <>
          {drafts > 0 ? <Alert variant="warning">{t.draftsHint(drafts)}</Alert> : null}
          <FilterChips label={t.filterLabel} chips={chips} />
          {installments.data.items.length === 0 ? (
            <StateCard icon={<NavIcon name="search" className="size-7" />} title={t.noResultsTitle}>
              {t.noResultsText}
            </StateCard>
          ) : (
            <InstallmentsTable leaseId={id} items={installments.data.items} />
          )}
          <ListPagination
            page={installments.data.page}
            totalPages={installments.data.totalPages}
            total={installments.data.total}
            hrefFor={(target) => installmentListHref(id, filters, target)}
          />
        </>
      )}
    </section>
  );
}
