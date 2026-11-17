import { LockIcon } from "@/components/ui/icons";
import type { MetricsLeadsDto } from "@smartprop/shared";
import { LOST_REASON_LABELS, SOURCE_LABELS } from "@/modules/lead/messages";
import { formatCount, formatDuration } from "../lib/format";
import { MESSAGES } from "../messages";

const th = "px-3 py-2 font-medium";

/**
 * Rendimiento de los leads del rango. El tiempo de primera respuesta y los motivos de perdida llegan en `null` si el
 * plan no tiene `metrics.funnel`: se muestra "no incluido en tu plan", nunca un cero ni un error.
 */
export function LeadsMetrics({ leads }: { leads: MetricsLeadsDto }) {
  const t = MESSAGES.report;
  const totals = [
    { key: "received", label: t.leadsColumns.received, value: leads.totals.received },
    { key: "open", label: t.leadsColumns.open, value: leads.totals.open },
    { key: "won", label: t.leadsColumns.won, value: leads.totals.won },
    { key: "lost", label: t.leadsColumns.lost, value: leads.totals.lost },
  ];
  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {totals.map((item) => (
          <div key={item.key} className="rounded-md border border-border bg-surface p-3">
            <dt className="text-xs text-muted-foreground">{item.label}</dt>
            <dd className="text-xl font-semibold">{formatCount(item.value)}</dd>
          </div>
        ))}
      </dl>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold">{t.bySourceTitle}</h3>
          {leads.bySource.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t.bySourceEmpty}</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {leads.bySource.map((row) => (
                <li key={row.source} className="flex justify-between gap-2">
                  <span>{SOURCE_LABELS[row.source]}</span>
                  <span className="font-medium">{formatCount(row.count)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="space-y-1">
          <h3 className="text-sm font-semibold">{t.firstResponseTitle}</h3>
          {leads.firstResponse === null ? (
            <p data-locked="true" className="text-sm text-muted-foreground">
              <LockIcon className="mr-1.5 inline size-4 align-text-bottom" />
              {t.lockedInline}
            </p>
          ) : leads.firstResponse.sampleSize === 0 ||
            leads.firstResponse.averageSeconds === null ||
            leads.firstResponse.medianSeconds === null ? (
            <p className="text-sm text-muted-foreground">{t.firstResponseEmpty}</p>
          ) : (
            <>
              <p className="text-sm">
                {t.firstResponseText(
                  formatDuration(leads.firstResponse.averageSeconds),
                  formatDuration(leads.firstResponse.medianSeconds),
                  leads.firstResponse.sampleSize,
                )}
              </p>
              <p className="text-xs text-muted-foreground">{t.firstResponseNote}</p>
            </>
          )}
        </div>
      </div>

      <div className="space-y-1">
        <h3 className="text-sm font-semibold">{t.lostTitle}</h3>
        {leads.lostReasons === null ? (
          <p data-locked="true" className="text-sm text-muted-foreground">
            <LockIcon className="mr-1.5 inline size-4 align-text-bottom" />
            {t.lockedInline}
          </p>
        ) : leads.lostReasons.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t.lostEmpty}</p>
        ) : (
          <div
            role="region"
            tabIndex={0}
            aria-label={MESSAGES.shared.tableOf(t.lostTitle)}
            className="relative overflow-x-auto rounded-md border border-border bg-surface"
          >
            <table className="w-full border-collapse text-left text-sm">
              <caption className="sr-only">{t.lostTitle}</caption>
              <thead className="bg-muted text-xs uppercase text-muted-foreground">
                <tr>
                  <th scope="col" className={th}>
                    {t.rejectionsColumns.reason}
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    {t.leadsColumns.lost}
                  </th>
                </tr>
              </thead>
              <tbody>
                {leads.lostReasons.map((row) => (
                  <tr key={row.reason} className="border-t border-border">
                    <th scope="row" className="px-3 py-2 font-normal">
                      {LOST_REASON_LABELS[row.reason]}
                    </th>
                    <td className="px-3 py-2 text-right">{formatCount(row.count)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
