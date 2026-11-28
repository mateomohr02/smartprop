import {
  ALERT_SEVERITIES,
  ALERT_SEVERITY_LABELS,
  ALERT_TYPES,
  ALERT_TYPE_LABELS,
  type AlertSummaryDto,
} from "@smartprop/shared";
import { Badge } from "@/components/ui/badge";
import { MESSAGES, SEVERITY_TONES } from "../messages";

export interface AlertSummaryProps {
  summary: AlertSummaryDto;
}

/**
 * Resumen de las alertas abiertas: total y gravedades, y cuantas hay de cada tipo. Cuenta solo las abiertas, aunque la
 * lista de abajo muestre otro estado; los filtros estan en el formulario de la bandeja.
 */
export function AlertSummary({ summary }: AlertSummaryProps) {
  const t = MESSAGES.summary;
  const types = ALERT_TYPES.filter((type) => summary.byType[type] > 0);
  return (
    <section aria-labelledby="resumen-alertas" className="card space-y-3 p-4 md:p-5">
      <h2 id="resumen-alertas" className="text-base font-semibold md:text-lg">
        {t.title}
      </h2>
      {summary.total === 0 ? (
        <p className="text-sm text-muted-foreground">{t.none}</p>
      ) : (
        <>
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">{t.total(summary.total)}</span>
            {[...ALERT_SEVERITIES]
              .reverse()
              .filter((s) => summary.bySeverity[s] > 0)
              .map((severity) => (
                <Badge key={severity} tone={SEVERITY_TONES[severity]}>
                  {`${summary.bySeverity[severity]} ${ALERT_SEVERITY_LABELS[severity].toLowerCase()}`}
                </Badge>
              ))}
          </p>
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
            {types.map((type) => (
              <li key={type}>{`${ALERT_TYPE_LABELS[type]}: ${summary.byType[type]}`}</li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
