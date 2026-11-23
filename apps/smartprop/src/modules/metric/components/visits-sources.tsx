import type { MetricsOverviewDto, MetricsTrafficView } from "@smartprop/shared";
import { dimensionLabel } from "../lib/labels";
import { MESSAGES } from "../messages";
import { ShareBars, type ShareBarItem } from "./share-bars";

/** Visitas (entradas al sitio, D33) por canal de origen. Suma las filas por canal: sirve con cualquier agrupamiento que lo incluya. */
export function ChannelVisits({ traffic }: { traffic: MetricsTrafficView }) {
  const t = MESSAGES.report;
  const byChannel = new Map<string, number>();
  for (const row of traffic.rows) {
    const channel = row.dimensions.channel ?? "";
    byChannel.set(channel, (byChannel.get(channel) ?? 0) + row.entries);
  }
  const items: ShareBarItem[] = [...byChannel.entries()]
    .map(([channel, value]) => ({
      key: channel === "" ? "none" : channel,
      label: dimensionLabel("channel", channel === "" ? null : channel),
      value,
    }))
    .filter((item) => item.value > 0)
    .sort((a, b) => b.value - a.value);
  if (items.length === 0) return <p className="text-sm text-muted-foreground">{t.trafficEmpty}</p>;
  return <ShareBars items={items} caption={t.channelVisitsTitle} />;
}

/** Paginas vistas por tipo de pagina (D33; D3 guarda el tipo, nunca la URL). */
export function PageViewsByPage({
  rows,
}: {
  rows: NonNullable<MetricsOverviewDto["pageViewsByPage"]>;
}) {
  const t = MESSAGES.report;
  const items = rows
    .map((row) => ({ key: row.pageType, label: t.pageTypes[row.pageType], value: row.pageViews }))
    .filter((item) => item.value > 0)
    .sort((a, b) => b.value - a.value);
  if (items.length === 0) return <p className="text-sm text-muted-foreground">{t.pagesEmpty}</p>;
  return <ShareBars items={items} caption={t.pagesTitle} />;
}
