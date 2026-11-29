import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { buttonVariants } from "@/components/ui/button";
import { StateCard } from "@/components/ui/state-card";
import { getSessionView } from "@/lib/auth/session";
import { cn } from "@/lib/utils";
import { resolveTimezone } from "@/modules/lead/lib/datetime";
import { ContractPicker } from "@/modules/management/collections/components/contract-picker";
import {
  CollectionsForbidden,
  isForbidden,
} from "@/modules/management/collections/components/collection-states";
import { DebtTable } from "@/modules/management/collections/components/debt-table";
import { PaymentForm } from "@/modules/management/collections/components/payment-form";
import {
  COLLECTIONS_PATH,
  COLLECTION_NEW_PATH,
  leasePaymentsPath,
} from "@/modules/management/collections/lib/paths";
import { COLLECTION_MESSAGES } from "@/modules/management/collections/messages";
import { loadContractDebt, loadPayments } from "@/modules/management/collections/server/loaders";
import { LEASES_PATH, leasePath } from "@/modules/management/leases/lib/paths";
import {
  loadCashAccounts,
  loadLease,
  loadLeases,
} from "@/modules/management/leases/server/loaders";
import {
  FeatureUnavailable,
  LoadError,
  ResourceNotFound,
} from "@/modules/management/shared/components/screen-states";
import { todayIn } from "@/modules/management/shared/lib/dates";
import { NavIcon } from "@/modules/shell/components/nav-icons";
import { loadPanelSession, sessionTimezone } from "@/modules/shell/server/loaders";

export const metadata: Metadata = {
  title: "Registrar cobro",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

const Id = z.uuid();
type SearchParams = Record<string, string | string[] | undefined>;

function leaseParam(search: SearchParams): string | null {
  const raw = search.contrato;
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === "string" && Id.safeParse(value).success ? value : null;
}

/**
 * G6 · Registrar un cobro. Sin contrato elegido ofrece la lista de contratos; con uno, muestra su deuda a hoy y el
 * formulario con la vista previa de la imputacion. La deuda sale de `GET /contracts/:id/debt`; la API recalcula todo al
 * registrar. Para un agente, si el dueño no activó `agentsCanCollect`, la API responde 403 y la pantalla lo explica.
 */
export default async function NewCollectionPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const t = COLLECTION_MESSAGES.form;
  const p = COLLECTION_MESSAGES.picker;
  const leaseId = leaseParam(await searchParams);
  const returnTo = leaseId ? `${COLLECTION_NEW_PATH}?contrato=${leaseId}` : COLLECTION_NEW_PATH;
  const session = await getSessionView();
  const role = session?.profile.role ?? "agent";

  // Un agente solo cobra si `agentsCanCollect` esta activo: se lo sabe porque la API le responde 403 al leer cobros.
  if (role === "agent") {
    const probe = await loadPayments("?pageSize=1", returnTo);
    if (isForbidden(probe)) return <CollectionsForbidden role={role} />;
  }

  if (leaseId === null) {
    const leases = await loadLeases("?pageSize=100", returnTo);
    if (!leases.ok && leases.locked) return <FeatureUnavailable />;
    if (!leases.ok) return <LoadError href={returnTo} />;
    const open = leases.data.items.filter((lease) => lease.status !== "draft");
    return (
      <section className="space-y-4" aria-labelledby="titulo-cobro-nuevo">
        <div className="space-y-2">
          <p className="text-sm">
            <Link
              href={COLLECTIONS_PATH}
              className="inline-flex min-h-11 items-center text-primary underline underline-offset-2"
            >
              {COLLECTION_MESSAGES.detail.back}
            </Link>
          </p>
          <h1 id="titulo-cobro-nuevo" className="text-2xl font-bold md:text-3xl">
            {p.title}
          </h1>
          <p className="text-sm text-muted-foreground">{p.choose}</p>
        </div>
        {open.length === 0 ? (
          <StateCard
            icon={<NavIcon name="list" className="size-7" />}
            title={p.emptyTitle}
            action={
              <Link href={LEASES_PATH} className={cn(buttonVariants())}>
                {p.emptyCta}
              </Link>
            }
          >
            {p.emptyText}
          </StateCard>
        ) : (
          <ContractPicker leases={open} />
        )}
      </section>
    );
  }

  const [panel, lease, debt, accounts] = await Promise.all([
    loadPanelSession(returnTo),
    loadLease(leaseId, returnTo),
    loadContractDebt(leaseId, returnTo),
    loadCashAccounts(returnTo),
  ]);
  if (!lease.ok && lease.statusCode === 404) {
    return <ResourceNotFound backHref={COLLECTION_NEW_PATH} backLabel={p.title} />;
  }
  if (!lease.ok && lease.locked) return <FeatureUnavailable />;
  if (!lease.ok) return <LoadError href={returnTo} />;

  const data = lease.data;
  const header = (
    <div className="space-y-2">
      <p className="text-sm">
        <Link
          href={leasePaymentsPath(leaseId)}
          className="inline-flex min-h-11 items-center text-primary underline underline-offset-2"
        >
          {t.back}
        </Link>
      </p>
      <h1 id="titulo-cobro-nuevo" className="text-2xl font-bold break-words md:text-3xl">
        {t.title}
      </h1>
      <p className="text-sm text-muted-foreground">
        {t.contract(data.number, data.property.address, data.lessee.name)}
      </p>
    </div>
  );

  if (data.status === "draft") {
    return (
      <section className="space-y-4" aria-labelledby="titulo-cobro-nuevo">
        {header}
        <StateCard
          icon={<NavIcon name="lock" className="size-7" />}
          title={t.draftTitle}
          action={
            <Link href={leasePath(leaseId)} className={cn(buttonVariants())}>
              {t.back}
            </Link>
          }
        >
          {t.draftText}
        </StateCard>
      </section>
    );
  }

  if (isForbidden(debt)) return <CollectionsForbidden role={role} />;
  if (!debt.ok && debt.statusCode === 404) {
    return <ResourceNotFound backHref={COLLECTION_NEW_PATH} backLabel={p.title} />;
  }
  if (!debt.ok) return <LoadError href={returnTo} />;

  const timeZone = resolveTimezone(sessionTimezone(panel));
  const today = todayIn(timeZone);

  return (
    <section className="space-y-4" aria-labelledby="titulo-cobro-nuevo">
      {header}
      {debt.data.installments.length > 0 ? <DebtTable debt={debt.data} /> : null}
      {/* Siempre montado: si el cobro deja la deuda en cero, el refresh no tiene que borrar la confirmacion (L17-23). */}
      <PaymentForm
        leaseId={leaseId}
        debt={debt.data}
        cashAccounts={accounts.ok ? accounts.data : null}
        today={today}
        role={role}
        emptyState={
          <StateCard
            icon={<NavIcon name="list" className="size-7" />}
            title={t.noDebtTitle}
            action={
              <Link href={leasePaymentsPath(leaseId)} className={cn(buttonVariants())}>
                {t.back}
              </Link>
            }
          >
            {t.noDebtText}
          </StateCard>
        }
      />
    </section>
  );
}
