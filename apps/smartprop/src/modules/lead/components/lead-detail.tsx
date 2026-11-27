import { ArrowLeftIcon } from "@/components/ui/icons";
import type { LeadDetailDto, UserRef, UserRole } from "@smartprop/shared";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { ROUTES } from "@/config/routes";
import { MESSAGES, statusText } from "../messages";
import { ActivityForm } from "./activity-form";
import { AttributionCard, ContactCard } from "./contact-card";
import { LeadAssigneeControl } from "./lead-assignee-control";
import { LeadStatusControl } from "./lead-status-control";
import { LeadTimeline } from "./lead-timeline";
import { VisitsSection } from "./visits-section";

export interface LeadDetailProps {
  lead: LeadDetailDto;
  role: UserRole;
  timeZone: string;
  /** Usuarios que se pueden elegir como asignado o como acompanante de una visita. */
  assignees: readonly UserRef[];
  /** Enlace a «convertir en persona» (gestion inmobiliaria); ausente si el rol o el plan no lo permiten. */
  convertHref?: string | undefined;
}

/**
 * P5 · Detalle del lead. El nombre y el estado van arriba; a la izquierda contacto, interes, atribucion y
 * asignacion; a la derecha la linea de tiempo, notas y visitas. Todo lo que cambia datos pasa por Server
 * Actions: ocultar un boton es comodidad, la API decide el permiso.
 */
export function LeadDetail({ lead, role, timeZone, assignees, convertHref }: LeadDetailProps) {
  const t = MESSAGES.detail;
  return (
    <article className="space-y-4" aria-labelledby="titulo-lead">
      <p>
        <Link href={ROUTES.leads} className="text-sm text-primary underline underline-offset-2">
          <ArrowLeftIcon className="mr-1 inline size-4 align-text-bottom" />
          {t.backToList}
        </Link>
      </p>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h1 id="titulo-lead" className="text-2xl font-bold md:text-3xl break-words">
            {lead.contact.name}
          </h1>
          <Badge role="status" tone={lead.status === "lost" ? "muted" : "ok"}>
            {statusText(lead.status, lead.lostReason)}
          </Badge>
        </div>
        <LeadStatusControl key={lead.status} leadId={lead.id} status={lead.status} role={role} />
      </header>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-5 card p-4">
          <ContactCard contact={lead.contact} convertHref={convertHref} />
          <section aria-labelledby="lead-interest" className="space-y-1">
            <h2 id="lead-interest" className="font-semibold">
              {t.interestTitle}
            </h2>
            <p className="text-sm">{lead.listing?.title ?? t.noInterest}</p>
          </section>
          <AttributionCard lead={lead} timeZone={timeZone} />
          <LeadAssigneeControl
            key={lead.assignedUser?.id ?? "none"}
            leadId={lead.id}
            assigned={lead.assignedUser}
            options={assignees}
          />
        </div>
        <div className="space-y-5 card p-4">
          <section aria-labelledby="lead-timeline" className="space-y-3">
            <h2 id="lead-timeline" className="font-semibold">
              {t.timelineTitle}
            </h2>
            <LeadTimeline activities={lead.activities} timeZone={timeZone} />
          </section>
          <section aria-labelledby="lead-note" className="space-y-2">
            <h2 id="lead-note" className="font-semibold">
              {t.noteTitle}
            </h2>
            <ActivityForm leadId={lead.id} />
          </section>
          <VisitsSection
            leadId={lead.id}
            visits={lead.visits}
            agents={assignees}
            timeZone={timeZone}
          />
        </div>
      </div>
    </article>
  );
}
