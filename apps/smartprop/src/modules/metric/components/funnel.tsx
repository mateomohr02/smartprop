import type { MetricsListingFunnelDto } from "@smartprop/shared";
import { formatCount, formatPercent } from "../lib/format";
import { MESSAGES } from "../messages";

const th = "px-3 py-2 font-medium";

/** Embudo de una publicacion: cada paso con su cantidad y el porcentaje que paso del anterior. */
export function FunnelTable({ funnel }: { funnel: MetricsListingFunnelDto }) {
  const t = MESSAGES.report;
  const steps = [
    { key: "views", label: t.funnelSteps.views, count: funnel.views },
    { key: "interactions", label: t.funnelSteps.interactions, count: funnel.interactions.total },
    { key: "leads", label: t.funnelSteps.leads, count: funnel.leads },
    { key: "visits", label: t.funnelSteps.visits, count: funnel.visitsScheduled },
    { key: "won", label: t.funnelSteps.won, count: funnel.won },
  ];
  return (
    <div className="space-y-2">
      <div
        role="region"
        tabIndex={0}
        aria-label={MESSAGES.shared.tableOf(t.funnelTitle)}
        className="relative overflow-x-auto rounded-md border border-border bg-surface"
      >
        <table className="w-full min-w-[22rem] border-collapse text-left text-sm">
          <caption className="sr-only">{t.funnelTitle}</caption>
          <thead className="bg-muted text-xs uppercase text-muted-foreground">
            <tr>
              <th scope="col" className={th}>
                {t.funnelColumns.step}
              </th>
              <th scope="col" className={`${th} text-right`}>
                {t.funnelColumns.count}
              </th>
              <th scope="col" className={`${th} text-right`}>
                {t.funnelColumns.rate}
              </th>
            </tr>
          </thead>
          <tbody>
            {steps.map((step, index) => {
              const previous = index === 0 ? null : (steps[index - 1]?.count ?? 0);
              const rate = previous === null ? null : formatPercent(step.count, previous);
              return (
                <tr key={step.key} className="border-t border-border">
                  <th scope="row" className="px-3 py-2 font-normal">
                    {step.label}
                  </th>
                  <td className="px-3 py-2 text-right">{formatCount(step.count)}</td>
                  <td className="px-3 py-2 text-right">{rate ?? MESSAGES.shared.dash}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-sm text-muted-foreground">
        {funnel.daysOnMarket === null ? t.funnelNeverPublished : t.funnelDays(funnel.daysOnMarket)}
      </p>
    </div>
  );
}
