import { MAX_LISTING_CAMPAIGN_ROWS, type MetricsListingDto } from "@smartprop/shared";
import { formatCount, formatDay, formatPercent } from "../lib/format";
import { dimensionLabel } from "../lib/labels";
import { MESSAGES } from "../messages";
import { KpiCard } from "./panel-card";
import { StackedBarChart } from "./stacked-bar-chart";

const th = "px-3 py-2 font-medium";

function BreakdownTable({
  caption,
  firstColumn,
  rows,
}: {
  caption: string;
  firstColumn: string;
  rows: readonly { key: string; label: string; views: number; leads: number }[];
}) {
  const t = MESSAGES.listingMetrics;
  return (
    <div
      role="region"
      tabIndex={0}
      aria-label={MESSAGES.shared.tableOf(caption)}
      className="relative stack-wrap overflow-x-auto card"
    >
      <table className="stack-table w-full min-w-[20rem] border-collapse text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="text-xs font-medium text-muted-foreground">
          <tr>
            <th scope="col" className={th}>
              {firstColumn}
            </th>
            <th scope="col" className={`${th} text-right`}>
              {t.columns.views}
            </th>
            <th scope="col" className={`${th} text-right`}>
              {t.columns.leads}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} className="border-t border-border">
              <th scope="row" data-title="true" className="px-3 py-2 font-normal break-words">
                {row.label}
              </th>
              <td data-label={t.columns.views} className="px-3 py-2 text-right">
                {formatCount(row.views)}
              </td>
              <td data-label={t.columns.leads} className="px-3 py-2 text-right">
                {formatCount(row.leads)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Metricas de una publicacion (D34): apariciones en busquedas, vistas del detalle, unicos, consultas y las dos
 * tasas, con el desglose por canal y por campana. Los porcentajes son del panel (la API manda solo conteos); sin
 * denominador se muestra un guion, nunca `NaN%`.
 */
export function ListingMetrics({ metrics }: { metrics: MetricsListingDto }) {
  const t = MESSAGES.listingMetrics;
  const dash = MESSAGES.shared.dash;
  const empty =
    metrics.searchImpressions === 0 &&
    metrics.detailViews === 0 &&
    metrics.uniqueVisitors === 0 &&
    metrics.leads === 0;
  const channelRows = metrics.byChannel
    .filter((row) => row.detailViews > 0 || row.leads > 0)
    .map((row) => ({
      key: row.channel ?? "none",
      label: row.channel === null ? t.noChannel : dimensionLabel("channel", row.channel),
      views: row.detailViews,
      leads: row.leads,
    }));
  const campaignRows = metrics.byCampaign
    .filter((row) => row.detailViews > 0 || row.leads > 0)
    .map((row) => ({
      key: row.campaign ?? "none",
      label: row.campaign === null ? t.noCampaign : dimensionLabel("campaign", row.campaign),
      views: row.detailViews,
      leads: row.leads,
    }));

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {MESSAGES.report.rangeShown(
          formatDay(metrics.range.from),
          formatDay(metrics.range.to),
          metrics.range.timezone,
        )}
      </p>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard
          featured
          label={t.impressions}
          value={formatCount(metrics.searchImpressions)}
          hint={t.impressionsHint}
        />
        <KpiCard label={t.views} value={formatCount(metrics.detailViews)} hint={t.viewsHint} />
        <KpiCard label={t.unique} value={formatCount(metrics.uniqueVisitors)} hint={t.uniqueHint} />
        <KpiCard label={t.leads} value={formatCount(metrics.leads)} hint={t.leadsHint} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <KpiCard
          label={t.rateViews}
          value={formatPercent(metrics.detailViews, metrics.searchImpressions) ?? dash}
          hint={t.rateViewsHint}
        />
        <KpiCard
          label={t.rateLeads}
          value={formatPercent(metrics.leads, metrics.detailViews) ?? dash}
          hint={t.rateLeadsHint}
        />
      </div>
      {empty ? <p className="text-sm text-muted-foreground">{t.emptyAll}</p> : null}
      {/* D39: vistas del detalle por origen (solo planes con segmentacion; sin el campo no se dibuja). */}
      {metrics.detailViewsSeriesBySource &&
      metrics.detailViewsSeriesBySource.length > 0 &&
      metrics.detailViews > 0 ? (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">{t.viewsBySourceTitle}</h3>
          <StackedBarChart
            series={metrics.detailViewsSeriesBySource}
            granularity={metrics.range.granularity}
            summary={t.viewsBySourceSummary(
              formatCount(metrics.detailViews),
              formatDay(metrics.range.from),
              formatDay(metrics.range.to),
            )}
            periodHeader={MESSAGES.shared.periodHeader}
          />
        </div>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">{t.channelTitle}</h3>
          {channelRows.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t.channelEmpty}</p>
          ) : (
            <BreakdownTable
              caption={t.channelTitle}
              firstColumn={t.columns.channel}
              rows={channelRows}
            />
          )}
        </div>
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">{t.campaignTitle}</h3>
          {campaignRows.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t.campaignEmpty}</p>
          ) : (
            <BreakdownTable
              caption={t.campaignTitle}
              firstColumn={t.columns.campaign}
              rows={campaignRows}
            />
          )}
          {metrics.byCampaign.length >= MAX_LISTING_CAMPAIGN_ROWS ? (
            <p className="text-xs text-muted-foreground">
              {t.campaignCap(MAX_LISTING_CAMPAIGN_ROWS)}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
