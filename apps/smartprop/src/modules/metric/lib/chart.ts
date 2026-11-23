import type { MetricsGranularity, MetricsSeriesPoint } from "@smartprop/shared";
import { formatCount, periodLabel } from "./format";

export interface ChartPoint {
  /** Texto corto del eje (`13/11`, `Sem. 09/11`, `nov 2026`). */
  label: string;
  value: number;
  /** Texto completo para la tabla y el tooltip: `13/11: 1.284`. */
  title: string;
}

/** Puntos de un grafico de barras a partir de la serie de visitas del API (ya viene sin huecos). */
export function visitPoints(
  series: readonly MetricsSeriesPoint[],
  granularity: MetricsGranularity,
): ChartPoint[] {
  return series.map((point) => {
    const label = periodLabel(point.period, granularity);
    // D33: la serie cuenta VISITAS (entradas); una API anterior no manda `visits` y se cae a las paginas vistas.
    const value = point.visits ?? point.pageViews;
    return { label, value, title: `${label}: ${formatCount(value)}` };
  });
}

/**
 * Barra del periodo actual (la que va en metal): la ultima. Las visitas son en tiempo real (el dia de hoy ya cuenta),
 * asi que la ultima barra es siempre el periodo en curso.
 */
export function highlightIndex(values: readonly number[]): number {
  return values.length - 1;
}

/** Alto de cada barra en porcentaje del maximo (las barras con valor tienen al menos 2% para verse). */
export function barHeights(values: readonly number[]): number[] {
  const max = Math.max(0, ...values);
  if (max === 0) return values.map(() => 0);
  return values.map((value) => (value === 0 ? 0 : Math.max(2, Math.round((value / max) * 100))));
}

/** Dias que abarca el grafico de P1 segun la granularidad (14 dias, 12 semanas, 12 meses). */
export const HOME_CHART_DAYS: Record<MetricsGranularity, number> = {
  day: 14,
  week: 84,
  month: 365,
};
