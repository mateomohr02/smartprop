import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { ROUTES, leadPath } from "@/config/routes";
import { getSessionView } from "@/lib/auth/session";
import { LeadDetail } from "@/modules/lead/components/lead-detail";
import { resolveTimezone } from "@/modules/lead/lib/datetime";
import { MESSAGES, failureText } from "@/modules/lead/messages";
import { loadLead, loadUserLookup } from "@/modules/lead/server/loaders";
import { loadPanelSession, sessionTimezone } from "@/modules/shell/server/loaders";

export const metadata: Metadata = {
  title: "Detalle del lead",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

const Id = z.uuid();

/**
 * P5 · Detalle de un lead. Un id que no es de esta inmobiliaria responde 404 desde la API y aca se muestra "No
 * encontramos este lead" (un recurso ajeno nunca se confirma ni se niega). Abrirlo registra `seenAt` la primera vez.
 */
export default async function LeadPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!Id.safeParse(id).success) notFound();
  const returnTo = leadPath(id);

  const session = await getSessionView();
  const role = session?.profile.role ?? "agent";
  const [panelSession, lead, agents] = await Promise.all([
    loadPanelSession(returnTo),
    loadLead(id, returnTo),
    loadUserLookup(returnTo),
  ]);
  const timeZone = resolveTimezone(sessionTimezone(panelSession));
  if (!lead.ok && lead.statusCode === 404) notFound();
  if (!lead.ok) {
    const forbidden = lead.statusCode === 403;
    return (
      <Alert variant="error" className="space-y-2">
        <p className="font-medium">{MESSAGES.detail.errorTitle}</p>
        <p>{forbidden ? failureText("forbidden", undefined, "") : MESSAGES.detail.errorText}</p>
        <p className="flex flex-wrap gap-3">
          {forbidden ? null : (
            <Link href={returnTo} className="font-medium underline underline-offset-2">
              {MESSAGES.list.retry}
            </Link>
          )}
          <Link href={ROUTES.leads} className="underline underline-offset-2">
            {MESSAGES.detail.backToList}
          </Link>
        </p>
      </Alert>
    );
  }

  // Todos los compañeros activos del tenant (tambien para el rol agente). Si el lookup fallo pero la sesion de la
  // API es valida, queda al menos "Asignármelo" con el id verificado por la API.
  const assignees =
    agents.length > 0
      ? agents
      : panelSession && session
        ? [{ id: panelSession.userId, name: session.profile.name }]
        : [];

  return <LeadDetail lead={lead.data} role={role} timeZone={timeZone} assignees={assignees} />;
}
