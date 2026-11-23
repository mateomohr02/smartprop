import type { MetricsOverviewDto } from "@smartprop/shared";
import { visitPoints } from "../lib/chart";
import { formatCount, formatDay } from "../lib/format";
import { MESSAGES } from "../messages";
import { BarChart } from "./bar-chart";
import { StackedBarChart } from "./stacked-bar-chart";

/** Grafico de visitas del rango (P1 y P6) con su tabla alternativa. Si no hubo visitas lo dice en vez de dibujar barras vacias. */
export function VisitsChart({ overview }: { overview: MetricsOverviewDto }) {
  const t = MESSAGES.shared;
  const points = visitPoints(overview.series, overview.range.granularity);
  const total = overview.totals.visits ?? overview.totals.pageViews;
  const from = formatDay(overview.range.from);
  const to = formatDay(overview.range.to);
  if (points.length === 0 || total === 0) {
    return <p className="text-sm text-muted-foreground">{t.noVisits(from, to)}</p>;
  }
  const summary = t.chartSummary(MESSAGES.home.chartWhat, formatCount(total), from, to);
  // D39: con segmentacion (plan) la API manda `seriesBySource`; sin el campo, barra simple como siempre.
  if (overview.seriesBySource && overview.seriesBySource.length > 0) {
    return (
      <StackedBarChart
        series={overview.seriesBySource}
        granularity={overview.range.granularity}
        summary={summary}
        periodHeader={t.periodHeader}
      />
    );
  }
  return (
    <BarChart
      points={points}
      summary={summary}
      valueLabel={MESSAGES.home.chartWhat}
      periodHeader={t.periodHeader}
    />
  );
}
