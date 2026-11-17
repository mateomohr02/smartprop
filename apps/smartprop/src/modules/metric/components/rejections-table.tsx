import type { MetricRejectionsDto, MetricRejectionReason } from "@smartprop/shared";
import { formatCount } from "../lib/format";
import { MESSAGES, REJECTION_LABELS } from "../messages";

const th = "px-3 py-2 font-medium";

/** Eventos descartados por motivo en el rango (suma de los dias). Datos tecnicos, sin nada del visitante. */
export function RejectionsTable({ rejections }: { rejections: MetricRejectionsDto }) {
  const t = MESSAGES.report;
  const byReason = new Map<MetricRejectionReason, number>();
  for (const row of rejections.rows) {
    byReason.set(row.reason, (byReason.get(row.reason) ?? 0) + row.count);
  }
  const rows = [...byReason.entries()].sort((a, b) => b[1] - a[1]);
  if (rows.length === 0)
    return <p className="text-sm text-muted-foreground">{t.rejectionsEmpty}</p>;
  const total = rows.reduce((sum, [, count]) => sum + count, 0);
  return (
    <div
      role="region"
      tabIndex={0}
      aria-label={MESSAGES.shared.tableOf(t.rejectionsTitle)}
      className="relative overflow-x-auto rounded-md border border-border bg-surface"
    >
      <table className="w-full border-collapse text-left text-sm">
        <caption className="sr-only">{t.rejectionsTitle}</caption>
        <thead className="bg-muted text-xs uppercase text-muted-foreground">
          <tr>
            <th scope="col" className={th}>
              {t.rejectionsColumns.reason}
            </th>
            <th scope="col" className={`${th} text-right`}>
              {t.rejectionsColumns.count}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([reason, count]) => (
            <tr key={reason} className="border-t border-border">
              <th scope="row" className="px-3 py-2 font-normal">
                {REJECTION_LABELS[reason]}
              </th>
              <td className="px-3 py-2 text-right">{formatCount(count)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-border font-medium">
            <th scope="row" className="px-3 py-2">
              {t.rejectionsTotal}
            </th>
            <td className="px-3 py-2 text-right">{formatCount(total)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
