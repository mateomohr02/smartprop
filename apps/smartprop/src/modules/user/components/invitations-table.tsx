"use client";

import type { InvitationDto } from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Alert } from "@/components/ui/alert";
import { ColumnHeader, type ColumnSpec } from "@/components/ui/table-controls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/modules/lead/lib/datetime";
import { resendInvitationAction } from "../actions/user.actions";
import { failureText, MESSAGES } from "../messages";
import { INVITATIONS_PREFIX, invitationsColumns } from "../lib/table";
import { RolePill } from "./role-pill";

type Feedback = { tone: "success" | "error"; text: string } | null;

export interface InvitationsTableProps {
  invitations: readonly InvitationDto[];
  /** `Tenant.timezone`: el vencimiento se muestra en la zona de la inmobiliaria. */
  timeZone: string;
  /** D40: columnas con orden y filtro (por defecto las de la pantalla). */
  columns?: readonly ColumnSpec[];
}

/**
 * Invitaciones pendientes, separadas de los usuarios, con su vencimiento y la accion de reenviar (emite un enlace
 * nuevo de 30 minutos y el anterior deja de servir). Quien puede reenviar lo decide la API (dueño y administrador,
 * igual que invitar); esta pantalla ya no la ve el agente. El resultado se anuncia en una region `aria-live`.
 */
export function InvitationsTable({
  invitations,
  timeZone,
  columns = invitationsColumns(),
}: InvitationsTableProps) {
  const t = MESSAGES.invitations;
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);

  function resend(invitation: InvitationDto) {
    setFeedback(null);
    setPendingId(invitation.id);
    startTransition(async () => {
      const result = await resendInvitationAction(invitation.id);
      setPendingId(null);
      if (result.ok) {
        setFeedback({ tone: "success", text: t.resent(invitation.name) });
        return;
      }
      if (result.code === "INVITATION_ALREADY_ACCEPTED") {
        setFeedback({ tone: "error", text: t.alreadyAccepted(invitation.name) });
        router.refresh();
      } else if (result.code === "INVITATION_EXPIRED") {
        setFeedback({ tone: "error", text: t.expired(invitation.name) });
      } else if (result.kind === "not_found") {
        setFeedback({ tone: "error", text: t.notFound });
        router.refresh();
      } else {
        setFeedback({
          tone: "error",
          text: failureText(result.kind, result.message, result.retryAfterSeconds),
        });
      }
    });
  }

  return (
    <div className="space-y-3">
      <div role="status" aria-live="polite" className={feedback ? undefined : "sr-only"}>
        {feedback ? <Alert variant={feedback.tone}>{feedback.text}</Alert> : null}
      </div>
      <div className="stack-wrap card overflow-x-auto">
        <table className="stack-table w-full min-w-[46rem] border-collapse text-left text-sm">
          <caption className="sr-only">{t.caption}</caption>
          <thead className="text-xs font-medium text-muted-foreground">
            <tr>
              {/* El estado ("Pendiente") es el mismo en todas las filas: no tiene orden ni filtro. */}
              {columns.slice(0, 3).map((spec) => (
                <ColumnHeader
                  key={spec.name}
                  table="invitations"
                  prefix={INVITATIONS_PREFIX}
                  pageParam={null}
                  spec={spec}
                />
              ))}
              <th scope="col" className="px-3 py-3 font-medium">
                {t.columns.status}
              </th>
              {columns.slice(3).map((spec) => (
                <ColumnHeader
                  key={spec.name}
                  table="invitations"
                  prefix={INVITATIONS_PREFIX}
                  pageParam={null}
                  spec={spec}
                />
              ))}
              <th scope="col" className="px-4 py-3 font-medium">
                <span className="sr-only">{t.columns.actions}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {invitations.map((invitation) => (
              <tr key={invitation.id} className="border-t border-border align-middle">
                <th scope="row" className="px-4 py-3 font-semibold">
                  {invitation.name}
                </th>
                <td className="px-3 py-3 break-all" data-label={t.columns.email}>
                  {invitation.email}
                </td>
                <td className="px-3 py-3" data-label={t.columns.role}>
                  <RolePill role={invitation.role} />
                </td>
                <td className="px-3 py-3" data-label={t.columns.status}>
                  <Badge tone="warn">{t.pending}</Badge>
                </td>
                <td className="px-3 py-3 whitespace-nowrap" data-label={t.columns.expires}>
                  <time dateTime={invitation.expiresAt}>
                    {formatDate(invitation.expiresAt, timeZone)}
                  </time>
                </td>
                <td className="px-4 py-3">
                  <div className="flex w-full items-center min-[1180px]:justify-end">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      aria-label={t.resendFor(invitation.name)}
                      disabled={isPending}
                      aria-busy={pendingId === invitation.id}
                      onClick={() => resend(invitation)}
                      className="ml-auto min-[1180px]:ml-0"
                    >
                      {pendingId === invitation.id ? t.resending : t.resend}
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
