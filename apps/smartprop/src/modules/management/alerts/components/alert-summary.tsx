import {
  ALERT_SEVERITIES,
  ALERT_SEVERITY_LABELS,
  ALERT_TYPES,
  ALERT_TYPE_LABELS,
  type AlertSummaryDto,
} from "@smartprop/shared";
import Link from "next/link";
import { alertListHref, type AlertFilters } from "../lib/list-query";
import { MESSAGES } from "../messages";

export interface AlertSummaryProps {
  summary: AlertSummaryDto;
  /** Filtros de la URL: marcan el contador activo y se conservan al cambiar el otro (gravedad y tipo se combinan). */
  filters?: AlertFilters;
}

const NO_FILTERS: AlertFilters = { status: "open", severity: "", type: "" };

/**
 * Resumen de las alertas abiertas: total, cuantas hay de cada gravedad y de cada tipo. Cada contador es un enlace que filtra la
 * bandeja (`?gravedad=` y `?tipo=`, que se combinan): con decenas de moras criticas la primera pagina no alcanza a mostrar los
 * otros tipos, y asi se llega a cualquiera en un toque. Tocar el contador activo lo quita. Los numeros cuentan solo las abiertas,
 * por eso los enlaces llevan a las abiertas aunque la lista de abajo muestre otro estado.
 */
export function AlertSummary({ summary, filters = NO_FILTERS }: AlertSummaryProps) {
  const t = MESSAGES.summary;
  const types = ALERT_TYPES.filter((type) => summary.byType[type] > 0);
  const severities = [...ALERT_SEVERITIES].reverse().filter((s) => summary.bySeverity[s] > 0);
  const openOnly = filters.status === "open";
  const hrefFor = (next: Partial<Pick<AlertFilters, "severity" | "type">>) =>
    alertListHref({ status: "open", severity: filters.severity, type: filters.type, ...next });

  return (
    <section aria-labelledby="resumen-alertas" className="card space-y-2.5 p-4">
      <h2 id="resumen-alertas" className="text-base font-semibold md:text-lg">
        {t.title}
      </h2>
      {summary.total === 0 ? (
        <p className="text-sm text-muted-foreground">{t.none}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="text-sm font-medium">{t.total(summary.total)}</p>
            <nav aria-label={t.bySeverityLabel}>
              <ul className="flex flex-wrap gap-2">
                {severities.map((severity) => {
                  const active = openOnly && filters.severity === severity;
                  return (
                    <li key={severity}>
                      <Link
                        href={hrefFor({ severity: active ? "" : severity })}
                        aria-current={active ? "true" : undefined}
                        className="chip tabular-nums"
                      >
                        {`${summary.bySeverity[severity]} ${ALERT_SEVERITY_LABELS[severity].toLowerCase()}`}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>
          </div>
          <nav aria-label={t.byTypeLabel}>
            <ul className="flex flex-wrap gap-2">
              {types.map((type) => {
                const active = openOnly && filters.type === type;
                return (
                  <li key={type}>
                    <Link
                      href={hrefFor({ type: active ? "" : type })}
                      aria-current={active ? "true" : undefined}
                      className="chip tabular-nums"
                    >
                      {`${ALERT_TYPE_LABELS[type]}: ${summary.byType[type]}`}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
          <p className="text-xs text-muted-foreground">{t.filterHint}</p>
        </>
      )}
    </section>
  );
}
