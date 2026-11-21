import type { InvitationDto } from "@smartprop/shared";
import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/modules/lead/lib/datetime";
import { MESSAGES } from "../messages";
import { RolePill } from "./role-pill";

export interface InvitationsTableProps {
  invitations: readonly InvitationDto[];
  /** `Tenant.timezone`: el vencimiento se muestra en la zona de la inmobiliaria. */
  timeZone: string;
}

/**
 * Invitaciones pendientes, separadas de los usuarios. Hoy la API no ofrece reenviar ni cancelar una invitacion: se
 * muestra con su vencimiento. Invitar de nuevo al mismo email reemplaza la anterior.
 */
export function InvitationsTable({ invitations, timeZone }: InvitationsTableProps) {
  const t = MESSAGES.invitations;
  return (
    <div className="stack-wrap card overflow-x-auto">
      <table className="stack-table w-full min-w-[40rem] border-collapse text-left text-sm">
        <caption className="sr-only">{t.caption}</caption>
        <thead className="text-xs font-medium text-muted-foreground">
          <tr>
            <th scope="col" className="px-4 py-3 font-medium">
              {t.columns.name}
            </th>
            <th scope="col" className="px-3 py-3 font-medium">
              {t.columns.email}
            </th>
            <th scope="col" className="px-3 py-3 font-medium">
              {t.columns.role}
            </th>
            <th scope="col" className="px-3 py-3 font-medium">
              {t.columns.status}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t.columns.expires}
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
              <td className="px-4 py-3 whitespace-nowrap" data-label={t.columns.expires}>
                <time dateTime={invitation.expiresAt}>
                  {formatDate(invitation.expiresAt, timeZone)}
                </time>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
