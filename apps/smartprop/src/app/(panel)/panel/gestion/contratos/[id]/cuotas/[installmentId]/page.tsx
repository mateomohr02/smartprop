import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { getSessionView } from "@/lib/auth/session";
import { InstallmentActions } from "@/modules/management/installments/components/installment-actions";
import { InstallmentDetail } from "@/modules/management/installments/components/installment-detail";
import { InstallmentLinesEditor } from "@/modules/management/installments/components/installment-lines-editor";
import { LeaseTabs } from "@/modules/management/installments/components/lease-tabs";
import { MESSAGES } from "@/modules/management/installments/messages";
import { loadInstallment } from "@/modules/management/installments/server/loaders";
import {
  FeatureUnavailable,
  LoadError,
  NoPermission,
} from "@/modules/management/shared/components/screen-states";
import { installmentPath, leaseInstallmentsPath } from "@/modules/management/shared/routes";
import { resolveTimezone } from "@/modules/lead/lib/datetime";
import { loadPanelSession, sessionTimezone } from "@/modules/shell/server/loaders";

export const metadata: Metadata = {
  title: "Cuota",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

const Id = z.uuid();

/**
 * G5 · detalle de una cuota: datos, motivo de revision y lineas. Un borrador se edita y se emite (dueño y admin) o se
 * descarta con confirmacion. Una cuota que no es de esta inmobiliaria, o que no es de este contrato, responde 404.
 */
export default async function InstallmentDetailPage({
  params,
}: {
  params: Promise<{ id: string; installmentId: string }>;
}) {
  const t = MESSAGES.detail;
  const { id, installmentId } = await params;
  if (!Id.safeParse(id).success || !Id.safeParse(installmentId).success) notFound();
  const returnTo = installmentPath(id, installmentId);

  const [session, panel, installment] = await Promise.all([
    getSessionView(),
    loadPanelSession(returnTo),
    loadInstallment(installmentId, returnTo),
  ]);
  if (!installment.ok) {
    if (installment.statusCode === 404) notFound();
    if (installment.code === "FEATURE_NOT_AVAILABLE") return <FeatureUnavailable />;
    if (installment.statusCode === 403) return <NoPermission />;
    return <LoadError href={returnTo} />;
  }
  // La cuota de otro contrato no se muestra bajo este: se trata como inexistente.
  if (installment.data.contractId !== id) notFound();

  const data = installment.data;
  const role = session?.profile.role ?? "agent";
  const timeZone = resolveTimezone(sessionTimezone(panel));
  const draft = data.status === "draft";

  return (
    <section className="space-y-4" aria-labelledby="titulo-cuota">
      <p className="text-sm">
        <Link
          href={leaseInstallmentsPath(id)}
          className="inline-flex min-h-11 items-center text-primary underline underline-offset-2"
        >
          {t.back}
        </Link>
      </p>
      <LeaseTabs leaseId={id} active="installments" role={role} />
      <InstallmentDetail installment={data} timeZone={timeZone} showLines={!draft} />
      <InstallmentActions installment={data} role={role} />
      {draft ? <InstallmentLinesEditor installment={data} /> : null}
    </section>
  );
}
