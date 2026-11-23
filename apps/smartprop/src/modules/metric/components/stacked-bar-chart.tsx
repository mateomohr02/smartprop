import type { MetricsGranularity, MetricsSourceSeries } from "@smartprop/shared";
import { formatCount } from "../lib/format";
import { SOURCE_COLORS, SOURCE_LABELS, stackedData, type StackBar } from "../lib/source-chart";
import { MESSAGES } from "../messages";

function tooltipSide(index: number, count: number): string {
  if (count < 4) return "left-1/2 -translate-x-1/2";
  if (index < count / 3) return "left-0";
  if (index >= (count * 2) / 3) return "right-0";
  return "left-1/2 -translate-x-1/2";
}

function Bar({ bar, index, count }: { bar: StackBar; index: number; count: number }) {
  const t = MESSAGES.shared;
  return (
    // Cada columna se alcanza con el teclado y con un toque: muestra el desglose y lo lee el lector de pantalla.
    <div
      role="img"
      tabIndex={0}
      aria-label={bar.description}
      className="group relative flex h-full min-w-0 flex-1 flex-col justify-end rounded-t-md outline-offset-2 focus-visible:outline-2 focus-visible:outline-primary"
      data-testid="stacked-bar"
    >
      <div
        className="flex min-h-0 w-full flex-col-reverse gap-0.5 overflow-hidden rounded-t-md"
        style={{ height: `${bar.height}%` }}
      >
        {bar.segments.map((segment) => (
          <div
            key={segment.source}
            data-source={segment.source}
            style={{
              flexBasis: `${segment.share}%`,
              backgroundColor: SOURCE_COLORS[segment.source],
            }}
            className="min-h-px"
          />
        ))}
      </div>
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute bottom-full z-10 mb-1 hidden w-max max-w-[15rem] rounded-md bg-brand-950 px-2.5 py-2 text-xs text-white shadow-raised group-hover:block group-focus-visible:block ${tooltipSide(index, count)}`}
      >
        <p className="font-semibold">{bar.label}</p>
        {bar.segments.map((segment) => (
          <p key={segment.source} className="flex items-center gap-1.5">
            <span
              className="size-2 shrink-0 rounded-sm"
              style={{ backgroundColor: SOURCE_COLORS[segment.source] }}
            />
            <span className="min-w-0 flex-1">{segment.label}</span>
            <span className="tabular-nums">{formatCount(segment.count)}</span>
          </p>
        ))}
        <p className="mt-1 flex justify-between gap-3 border-t border-white/25 pt-1 font-semibold">
          <span>{t.sourceTotalHeader}</span>
          <span className="tabular-nums">{formatCount(bar.total)}</span>
        </p>
      </div>
    </div>
  );
}

/**
 * D39: barras apiladas por origen, sin librerías. Cada barra (día, semana o mes) se divide por origen con el
 * mismo conjunto, orden y color en todo el rango; leyenda arriba, tooltip con desglose y total al pasar el mouse o
 * enfocar la columna, y la tabla alternativa (`details`) con una columna por origen: el dato nunca depende solo
 * del color. `summary` es la descripción corta para el lector de pantalla.
 */
export function StackedBarChart({
  series,
  granularity,
  summary,
  periodHeader,
}: {
  series: MetricsSourceSeries;
  granularity: MetricsGranularity;
  summary: string;
  periodHeader: string;
}) {
  const t = MESSAGES.shared;
  const data = stackedData(series, granularity, t.sourceNone, t.sourceTotal);
  const first = data.bars[0];
  const last = data.bars[data.bars.length - 1];
  return (
    <div className="space-y-2" data-testid="stacked-chart">
      <ul
        aria-label={t.sourceLegend}
        className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground"
      >
        {data.sources.map((source) => (
          <li key={source} className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-2.5 rounded-sm"
              style={{ backgroundColor: SOURCE_COLORS[source] }}
            />
            {SOURCE_LABELS[source]}
          </li>
        ))}
      </ul>
      <div className="space-y-1">
        <p className="text-right text-xs text-muted-foreground" aria-hidden="true">
          {t.chartMax(formatCount(data.max))}
        </p>
        <div
          role="group"
          aria-label={summary}
          className="flex h-40 items-end gap-1.5 border-b border-border md:h-48"
        >
          {data.bars.map((bar, index) => (
            <Bar key={bar.key} bar={bar} index={index} count={data.bars.length} />
          ))}
        </div>
        <div className="flex justify-between text-xs text-muted-foreground" aria-hidden="true">
          <span>{first?.label}</span>
          {data.bars.length > 1 ? <span>{last?.label}</span> : null}
        </div>
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer rounded-sm text-primary underline-offset-2 hover:underline">
          {t.tableView}
        </summary>
        <div
          role="region"
          tabIndex={0}
          aria-label={t.tableOf(summary)}
          className="relative mt-2 max-h-72 overflow-auto card"
        >
          <table className="w-full border-collapse text-left text-sm">
            <caption className="sr-only">{summary}</caption>
            <thead className="text-xs font-medium text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  {periodHeader}
                </th>
                {data.sources.map((source) => (
                  <th key={source} scope="col" className="px-3 py-2 text-right font-medium">
                    {SOURCE_LABELS[source]}
                  </th>
                ))}
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {t.sourceTotalHeader}
                </th>
              </tr>
            </thead>
            <tbody>
              {data.bars.map((bar) => (
                <tr key={bar.key} className="border-t border-border">
                  <th scope="row" className="px-3 py-1.5 font-normal whitespace-nowrap">
                    {bar.label}
                  </th>
                  {data.sources.map((source) => {
                    const count = bar.segments.find((s) => s.source === source)?.count ?? 0;
                    return (
                      <td key={source} className="px-3 py-1.5 text-right">
                        {formatCount(count)}
                      </td>
                    );
                  })}
                  <td className="px-3 py-1.5 text-right font-medium">{formatCount(bar.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
