import type { MetricsTrafficView } from "@smartprop/shared";
import { dimensionLabel, isMissing, OTHER_CAMPAIGNS } from "../lib/labels";
import { formatCount } from "../lib/format";
import { MESSAGES } from "../messages";

const th = "px-3 py-2 font-medium";

/** Origen del trafico: canal, plataforma y campana (P6, plan con `metrics.segmented`). */
export function TrafficTable({ traffic }: { traffic: MetricsTrafficView }) {
  const t = MESSAGES.report;
  const cols = t.trafficColumns;
  if (traffic.rows.length === 0) {
    return <p className="text-sm text-muted-foreground">{t.trafficEmpty}</p>;
  }
  const capped = traffic.rows.some((row) => row.dimensions.campaign === OTHER_CAMPAIGNS);
  return (
    <div className="space-y-2">
      <div
        role="region"
        tabIndex={0}
        aria-label={MESSAGES.shared.tableOf(t.trafficTitle)}
        className="relative stack-wrap overflow-x-auto card"
      >
        <table className="stack-table w-full min-w-[40rem] border-collapse text-left text-sm">
          <caption className="sr-only">{t.trafficTitle}</caption>
          <thead className="text-xs font-medium text-muted-foreground">
            <tr>
              <th scope="col" className={th}>
                {cols.channel}
              </th>
              <th scope="col" className={th}>
                {cols.platform}
              </th>
              <th scope="col" className={th}>
                {cols.campaign}
              </th>
              <th scope="col" className={`${th} text-right`}>
                {cols.visits}
              </th>
              <th scope="col" className={`${th} text-right`}>
                {cols.pageViews}
              </th>
              <th scope="col" className={`${th} text-right`}>
                {cols.leads}
              </th>
              <th scope="col" className={`${th} text-right`}>
                {cols.won}
              </th>
            </tr>
          </thead>
          <tbody>
            {traffic.rows.map((row, index) => (
              <tr key={index} className="border-t border-border">
                <td data-label={cols.channel} data-title="true" className="px-3 py-2">
                  {dimensionLabel("channel", row.dimensions.channel)}
                </td>
                <td
                  data-label={cols.platform}
                  data-empty={isMissing(row.dimensions.platform)}
                  className="px-3 py-2"
                >
                  {dimensionLabel("platform", row.dimensions.platform)}
                </td>
                <td
                  data-label={cols.campaign}
                  data-empty={isMissing(row.dimensions.campaign)}
                  className="px-3 py-2 break-words"
                >
                  {dimensionLabel("campaign", row.dimensions.campaign)}
                </td>
                <td data-label={cols.visits} className="px-3 py-2 text-right">
                  {formatCount(row.entries)}
                </td>
                <td data-label={cols.pageViews} data-mobile="hide" className="px-3 py-2 text-right">
                  {formatCount(row.pageViews)}
                </td>
                <td
                  data-label={cols.leads}
                  data-empty={row.leads === null}
                  className="px-3 py-2 text-right"
                >
                  {row.leads === null ? MESSAGES.shared.dash : formatCount(row.leads)}
                </td>
                <td
                  data-label={cols.won}
                  data-mobile="hide"
                  data-empty={row.won === null}
                  className="px-3 py-2 text-right"
                >
                  {row.won === null ? MESSAGES.shared.dash : formatCount(row.won)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">{t.trafficNote}</p>
      {capped ? <p className="text-xs text-muted-foreground">{t.campaignCap}</p> : null}
    </div>
  );
}

/**
 * Visitas por pais y dispositivo. Cruza geografia con otra dimension, asi que rige RT-12: la API ya quito las celdas
 * con menos de 3 visitantes unicos por dia y avisa con `hasHiddenCells` (solo un si/no: nunca se muestra ni se deriva un conteo de celdas ocultas).
 */
export function GeoTable({ traffic }: { traffic: MetricsTrafficView }) {
  const t = MESSAGES.report;
  const cols = t.geoColumns;
  return (
    <div className="space-y-2">
      {traffic.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.geoEmpty}</p>
      ) : (
        <div
          role="region"
          tabIndex={0}
          aria-label={MESSAGES.shared.tableOf(t.geoTitle)}
          className="relative stack-wrap overflow-x-auto card"
        >
          <table className="stack-table w-full min-w-[28rem] border-collapse text-left text-sm">
            <caption className="sr-only">{t.geoTitle}</caption>
            <thead className="text-xs font-medium text-muted-foreground">
              <tr>
                <th scope="col" className={th}>
                  {cols.country}
                </th>
                <th scope="col" className={th}>
                  {cols.device}
                </th>
                <th scope="col" className={`${th} text-right`}>
                  {cols.visits}
                </th>
                <th scope="col" className={`${th} text-right`}>
                  {cols.unique}
                </th>
              </tr>
            </thead>
            <tbody>
              {traffic.rows.map((row, index) => (
                <tr key={index} className="border-t border-border">
                  <td data-label={cols.country} data-title="true" className="px-3 py-2">
                    {dimensionLabel("country", row.dimensions.country)}
                  </td>
                  <td
                    data-label={cols.device}
                    data-empty={isMissing(row.dimensions.device)}
                    className="px-3 py-2"
                  >
                    {dimensionLabel("device", row.dimensions.device)}
                  </td>
                  <td data-label={cols.visits} className="px-3 py-2 text-right">
                    {formatCount(row.pageViews)}
                  </td>
                  <td data-label={cols.unique} data-mobile="hide" className="px-3 py-2 text-right">
                    {formatCount(row.uniqueVisitors)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {traffic.hasHiddenCells ? (
        <p role="note" data-testid="hidden-cells-notice" className="text-xs text-muted-foreground">
          {t.hiddenCells}
        </p>
      ) : null}
    </div>
  );
}
