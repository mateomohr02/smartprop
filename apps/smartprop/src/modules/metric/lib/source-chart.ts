import {
  METRIC_SOURCES,
  type MetricSource,
  type MetricsGranularity,
  type MetricsSourceSeries,
} from "@smartprop/shared";
import { barHeights } from "./chart";
import { formatCount, periodLabel } from "./format";

/** D39: texto de cada origen en la leyenda, el tooltip y la tabla. */
export const SOURCE_LABELS: Record<MetricSource, string> = {
  instagram: "Instagram",
  tiktok: "TikTok",
  facebook: "Facebook",
  google: "Google",
  whatsapp: "WhatsApp",
  email: "Email",
  other_utm: "Otras con UTM",
  direct: "Directo",
  unattributed: "Sin atribución",
  other: "Otras",
};

/**
 * Color por origen, SIEMPRE el mismo (el color sigue a la entidad, no a su rango). Los ocho tonos son los de la
 * paleta categórica validada de `dataviz` en el orden de apilado de `METRIC_SOURCES` (separación entre vecinos
 * validada con `validate_palette.js --mode light`: sin fallas; el aviso de CVD 6-8 se cubre con la leyenda, el
 * desglose del tooltip, la tabla y el hueco de 2 px entre segmentos). «Sin atribución» y «Otras» van en grises.
 */
export const SOURCE_COLORS: Record<MetricSource, string> = {
  instagram: "#e87ba4",
  tiktok: "#008300",
  facebook: "#2a78d6",
  google: "#eb6834",
  whatsapp: "#6250d6",
  email: "#eda100",
  other_utm: "#e34948",
  direct: "#1baf7a",
  unattributed: "#8b8a85",
  other: "#c8c7c0",
};

export interface StackSegment {
  source: MetricSource;
  label: string;
  count: number;
  /** Alto del segmento dentro de la barra, en porcentaje. */
  share: number;
}

export interface StackBar {
  key: string;
  label: string;
  total: number;
  /** Alto de la barra respecto de la más alta, en porcentaje. */
  height: number;
  /** De abajo hacia arriba, en el orden de `METRIC_SOURCES` (el mismo en todas las barras). */
  segments: StackSegment[];
  /** Texto del tooltip y del `aria-label`: `13/11: 12 en total. Instagram 5, Google 7`. */
  description: string;
}

export interface StackedData {
  /** Orígenes con datos en el rango, en el orden de apilado (alimenta la leyenda y la tabla). */
  sources: MetricSource[];
  bars: StackBar[];
  max: number;
  total: number;
}

const ORDER = new Map<MetricSource, number>(METRIC_SOURCES.map((s, i) => [s, i]));

/** Arma las barras apiladas a partir de la serie de la API (`seriesBySource` / `detailViewsSeriesBySource`). */
export function stackedData(
  series: MetricsSourceSeries,
  granularity: MetricsGranularity,
  noneText: string,
  totalText: string,
): StackedData {
  const present = new Set<MetricSource>();
  const rows = series.map((point) => {
    const sources = [...point.sources]
      .filter((s) => s.count > 0)
      .sort((a, b) => (ORDER.get(a.source) ?? 0) - (ORDER.get(b.source) ?? 0));
    for (const s of sources) present.add(s.source);
    return { point, sources, total: sources.reduce((sum, s) => sum + s.count, 0) };
  });
  const heights = barHeights(rows.map((r) => r.total));
  const bars = rows.map((row, i): StackBar => {
    const label = periodLabel(row.point.period, granularity);
    const parts =
      row.sources.length === 0
        ? noneText
        : row.sources.map((s) => `${SOURCE_LABELS[s.source]} ${formatCount(s.count)}`).join(", ");
    return {
      key: row.point.period,
      label,
      total: row.total,
      height: heights[i] ?? 0,
      segments: row.sources.map((s) => ({
        source: s.source,
        label: SOURCE_LABELS[s.source],
        count: s.count,
        share: row.total === 0 ? 0 : (s.count / row.total) * 100,
      })),
      description: `${label}: ${formatCount(row.total)} ${totalText}. ${parts}`,
    };
  });
  return {
    sources: METRIC_SOURCES.filter((s) => present.has(s)),
    bars,
    max: Math.max(0, ...rows.map((r) => r.total)),
    total: rows.reduce((sum, r) => sum + r.total, 0),
  };
}
