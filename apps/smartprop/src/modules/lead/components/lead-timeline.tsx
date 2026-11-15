import type { LeadActivityDto } from "@smartprop/shared";
import { formatDateTime } from "../lib/datetime";
import { LOST_REASON_LABELS, MESSAGES, STATUS_LABELS } from "../messages";

const VISIT_EVENTS = {
  scheduled: "Visita agendada",
  completed: "Visita realizada",
  canceled: "Visita cancelada",
  rescheduled: "Visita reprogramada",
} as const;

/** Resumen de una actividad en una linea (sin el cuerpo, que se muestra aparte). */
export function activitySummary(activity: LeadActivityDto): string {
  const by = activity.user ? ` · ${activity.user.name}` : "";
  switch (activity.type) {
    case "inquiry":
      return "Consulta recibida";
    case "note":
      return `Nota${by}`;
    case "call":
      return `Llamada${by}`;
    case "status_change": {
      const { from, to, lostReason } = activity.data;
      const reason = lostReason ? ` (${LOST_REASON_LABELS[lostReason]})` : "";
      return `Estado: ${STATUS_LABELS[from]} → ${STATUS_LABELS[to]}${reason}${by}`;
    }
    case "visit":
      return `${VISIT_EVENTS[activity.data.event]}${by}`;
    case "email":
      return activity.data.recipient === "visitor"
        ? "Email de confirmación enviado al contacto"
        : "Aviso por email enviado a la inmobiliaria";
  }
}

/**
 * Linea de tiempo del lead (P5), la mas antigua primero. El cuerpo es texto del visitante o del agente: se
 * muestra como texto plano (React lo escapa), conservando los saltos de linea.
 */
export function LeadTimeline({
  activities,
  timeZone,
}: {
  activities: readonly LeadActivityDto[];
  timeZone: string;
}) {
  return (
    <ol className="space-y-3" aria-label={MESSAGES.detail.timelineTitle}>
      {activities.map((activity) => (
        <li key={activity.id} className="border-l-2 border-border pl-3 text-sm">
          <p className="text-xs text-muted-foreground">
            <time dateTime={activity.createdAt}>
              {formatDateTime(activity.createdAt, timeZone)}
            </time>
          </p>
          <p className="font-medium">{activitySummary(activity)}</p>
          {activity.body ? (
            <p className="mt-0.5 whitespace-pre-wrap break-words text-foreground">
              {activity.body}
            </p>
          ) : null}
        </li>
      ))}
    </ol>
  );
}
