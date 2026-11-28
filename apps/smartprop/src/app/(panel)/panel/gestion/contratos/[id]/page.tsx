import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { StateCard } from "@/components/ui/state-card";
import { getSessionView } from "@/lib/auth/session";
import { resolveTimezone } from "@/modules/lead/lib/datetime";
import { LeaseTabs } from "@/modules/management/installments/components/lease-tabs";
import { ContractDocuments } from "@/modules/management/documents/components/contract-documents";
import { DepositPanel } from "@/modules/management/leases/components/deposit-panel";
import { LeaseActions } from "@/modules/management/leases/components/lease-actions";
import { LeaseSummary } from "@/modules/management/leases/components/lease-summary";
import { todayIn } from "@/modules/management/shared/lib/dates";
import { lesseeStatementPath } from "@/modules/management/shared/routes";
import { LEASES_PATH, leasePath } from "@/modules/management/leases/lib/paths";
import { MESSAGES, STATUS_LABELS, STATUS_TONES } from "@/modules/management/leases/messages";
import {
  loadCashAccounts,
  loadLease,
  loadLeaseDocuments,
} from "@/modules/management/leases/server/loaders";
import { NavIcon } from "@/modules/shell/components/nav-icons";
import { loadPanelSession, sessionTimezone } from "@/modules/shell/server/loaders";

export const metadata: Metadata = {
  title: "Contrato",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

const Id = z.uuid();

/**
 * G5 · Ficha del contrato: partes, propietarios al firmar, condiciones, cargos, deposito y documentos; activar y rescindir
 * con confirmacion. Un id que no es de esta inmobiliaria responde 404 desde la API y aca se muestra «no encontrado»
 * (nunca 403).
 */
export default async function LeaseDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const t = MESSAGES.detail;
  const { id } = await params;
  if (!Id.safeParse(id).success) notFound();
  const returnTo = leasePath(id);

  const [session, panel, lease] = await Promise.all([
    getSessionView(),
    loadPanelSession(returnTo),
    loadLease(id, returnTo),
  ]);
  if (!lease.ok && lease.statusCode === 404) notFound();
  if (!lease.ok && lease.locked) {
    return (
      <StateCard
        icon={<NavIcon name="lock" className="size-7" />}
        title={MESSAGES.list.lockedTitle}
      >
        {MESSAGES.list.lockedText}
      </StateCard>
    );
  }
  if (!lease.ok) {
    return (
      <Alert variant="error" className="space-y-2">
        <p className="font-medium">{t.errorTitle}</p>
        <p>{t.errorText}</p>
        <Link href={returnTo} className="font-medium underline underline-offset-2">
          {t.retry}
        </Link>
        <p>
          <Link href={LEASES_PATH} className="underline underline-offset-2">
            {t.notFoundCta}
          </Link>
        </p>
      </Alert>
    );
  }

  const data = lease.data;
  const role = session?.profile.role ?? "agent";
  const canManage = role !== "agent";
  const timeZone = resolveTimezone(sessionTimezone(panel));
  const needsAccounts =
    canManage &&
    (data.depositStatus === "pending" || data.depositStatus === "held" || data.status === "draft");
  const [documents, accounts] = await Promise.all([
    loadLeaseDocuments(id, returnTo),
    needsAccounts && data.depositAmount > 0 ? loadCashAccounts(returnTo) : null,
  ]);

  return (
    <section className="space-y-4" aria-labelledby="titulo-ficha">
      <div className="space-y-2">
        <p className="text-sm">
          <Link href={LEASES_PATH} className="text-primary underline underline-offset-2">
            {t.back}
          </Link>
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <h1 id="titulo-ficha" className="text-2xl font-bold break-words md:text-3xl">
            {data.property.address}
          </h1>
          <Badge tone={STATUS_TONES[data.status]}>{STATUS_LABELS[data.status]}</Badge>
        </div>
        <p className="text-sm text-muted-foreground">
          {`Contrato N.º ${data.number} · ${data.lessee.name}`}
        </p>
        {data.status !== "draft" ? (
          <p className="text-sm">
            <Link
              href={lesseeStatementPath(data.id)}
              className="inline-flex min-h-11 items-center text-primary underline underline-offset-2"
            >
              {t.statementLink}
            </Link>
          </p>
        ) : null}
      </div>

      <LeaseTabs leaseId={data.id} active="summary" role={role} />

      {data.status === "draft" ? <Alert variant="info">{t.draftBanner}</Alert> : null}

      <LeaseActions
        lease={data}
        role={role}
        cashAccounts={accounts === null ? [] : accounts.ok ? accounts.data : null}
        today={todayIn(timeZone)}
      />

      <LeaseSummary lease={data} timeZone={timeZone} />

      {data.depositAmount > 0 ? (
        <DepositPanel
          lease={data}
          role={role}
          cashAccounts={accounts === null ? [] : accounts.ok ? accounts.data : null}
          today={todayIn(timeZone)}
        />
      ) : null}

      <ContractDocuments
        leaseId={data.id}
        role={role}
        documents={documents.ok ? documents.data : null}
        timeZone={timeZone}
      />
    </section>
  );
}
