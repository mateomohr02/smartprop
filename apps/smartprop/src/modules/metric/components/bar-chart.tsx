import { barHeights, highlightIndex, type ChartPoint } from "../lib/chart";
import { formatCount } from "../lib/format";
import { MESSAGES } from "../messages";

/**
 * Grafico de barras sin librerias: las barras son decorativas (`aria-hidden`) y los mismos datos estan siempre
 * en una tabla (`details`), que es la alternativa accesible: el valor nunca depende solo del color o del alto.
 * `summary` es la descripcion corta que lee un lector de pantalla ("Visitas: 1.284 entre 01/11 y 14/11").
 */
export function BarChart({
  points,
  summary,
  valueLabel,
  periodHeader,
}: {
  points: readonly ChartPoint[];
  summary: string;
  /** Encabezado de la columna de valores de la tabla ("Visitas"). */
  valueLabel: string;
  periodHeader: string;
}) {
  const t = MESSAGES.shared;
  const heights = barHeights(points.map((p) => p.value));
  const max = Math.max(0, ...points.map((p) => p.value));
  // Una sola serie: el periodo actual (la ultima barra con visitas) va en metal; el resto, en azul claro.
  const current = highlightIndex(points.map((p) => p.value));
  const first = points[0];
  const last = points[points.length - 1];
  return (
    <div className="space-y-2">
      <div role="img" aria-label={summary} className="space-y-1">
        <p className="text-right text-xs text-muted-foreground" aria-hidden="true">
          {t.chartMax(formatCount(max))}
        </p>
        <div
          aria-hidden="true"
          className="flex h-40 items-end gap-1.5 border-b border-border md:h-48"
          data-testid="bar-chart"
        >
          {points.map((point, index) => (
            <div
              key={`${point.label}-${index}`}
              title={point.title}
              className={`min-w-0 flex-1 rounded-t-md ${index === current ? "bg-metal" : "bg-brand-100"}`}
              style={{ height: `${heights[index] ?? 0}%` }}
            />
          ))}
        </div>
        <div className="flex justify-between text-xs text-muted-foreground" aria-hidden="true">
          <span>{first?.label}</span>
          {points.length > 1 ? <span>{last?.label}</span> : null}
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
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {valueLabel}
                </th>
              </tr>
            </thead>
            <tbody>
              {points.map((point, index) => (
                <tr key={`${point.label}-${index}`} className="border-t border-border">
                  <th scope="row" className="px-3 py-1.5 font-normal">
                    {point.label}
                  </th>
                  <td className="px-3 py-1.5 text-right">{formatCount(point.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
