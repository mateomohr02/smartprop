import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { getSessionView } from "@/lib/auth/session";
import { resolveTimezone } from "@/modules/lead/lib/datetime";
import { LeaseWizard } from "@/modules/management/leases/components/lease-wizard";
import {
  CREATE_PERSON_PATH,
  LEASES_PATH,
  leaseEditPath,
} from "@/modules/management/leases/lib/paths";
import { MESSAGES, type WizardStep } from "@/modules/management/leases/messages";
import { loadLease, loadLeaseDocuments } from "@/modules/management/leases/server/loaders";
import { loadPanelSession, sessionTimezone } from "@/modules/shell/server/loaders";

export const metadata: Metadata = {
  title: "Editar contrato",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

const Id = z.uuid();

function stepOf(value: string | string[] | undefined): WizardStep {
  const raw = Number(Array.isArray(value) ? value[0] : value);
  return Number.isInteger(raw) && raw >= 1 && raw <= 6 ? (raw as WizardStep) : 1;
}

/** G4 · Seguir con un borrador: el mismo alta guiada con los datos ya guardados. */
export default async function EditLeasePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  if (!Id.safeParse(id).success) notFound();
  const step = stepOf((await searchParams).paso);
  const returnTo = leaseEditPath(id, step);

  const [session, panel, lease] = await Promise.all([
    getSessionView(),
    loadPanelSession(returnTo),
    loadLease(id, returnTo),
  ]);
  if (!lease.ok && lease.statusCode === 404) notFound();
  if (!lease.ok) {
    const t = MESSAGES.detail;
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

  const role = session?.profile.role ?? "agent";
  // Los documentos son de dueño y admin; al agente la API le responde 403, asi que ni se piden.
  const documents = role === "agent" ? [] : await loadLeaseDocuments(id, returnTo);

  return (
    <LeaseWizard
      role={role}
      lease={lease.data}
      initialStep={step}
      documents={Array.isArray(documents) ? documents : documents.ok ? documents.data : null}
      timeZone={resolveTimezone(sessionTimezone(panel))}
      createPersonHref={CREATE_PERSON_PATH}
    />
  );
}
