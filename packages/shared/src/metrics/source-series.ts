import { z } from "zod";
import type { TrafficChannel } from "../enums/traffic-channel.enum.js";
import type { TrafficPlatform } from "../enums/traffic-platform.enum.js";
import {
  METRIC_SOURCES,
  MetricSourceSchema,
  type MetricSource,
} from "../enums/metric-source.enum.js";
import { DayKeySchema, type DayKey } from "./day-key.js";
import { MAX_METRICS_RANGE_DAYS } from "./range.schema.js";

/**
 * D39: series de visitas por origen para las barras apiladas del panel (Métricas, Inicio y la ficha de la
 * propiedad). Solo para los planes con `metrics.segmented` (la API OMITE el campo si el plan no lo tiene y el
 * panel dibuja la barra simple). Son agregados por día/semana/mes y por origen: no cruzan geografía, así que
 * RT-12 (celdas chicas) no aplica; tampoco llevan datos personales.
 *
 * Tope de series (D39: "para que se lea"): como máximo `MAX_SOURCE_SERIES` orígenes con nombre más «Otras»
 * (`other`). El MISMO conjunto de series vale para todas las barras del rango, así los colores de la leyenda no
 * cambian de una barra a otra: lo arma `buildSourceSeries`.
 */

/** Orígenes con nombre que se muestran; el resto se agrupa en `other`. */
export const MAX_SOURCE_SERIES = 6;

/** Un origen dentro de una barra. `count` = visitas (Inicio y Métricas) o vistas del detalle (ficha de la propiedad). */
export const MetricsSourceCountSchema = z.object({
  source: MetricSourceSchema,
  count: z.number().int().min(0),
});
export type MetricsSourceCount = z.infer<typeof MetricsSourceCountSchema>;

/** Una barra: el período (mismo `period` que `MetricsSeriesPoint`) y su desglose por origen. */
export const MetricsSourceSeriesPointSchema = z.object({
  /** Primer día del período (el propio día, el lunes de la semana o el día 1 del mes). */
  period: DayKeySchema,
  /** Sin orígenes repetidos. Ausentes = 0. */
  sources: z
    .array(MetricsSourceCountSchema)
    .max(MAX_SOURCE_SERIES + 1, `Hasta ${MAX_SOURCE_SERIES} orígenes más «Otras»`)
    .refine((list) => new Set(list.map((s) => s.source)).size === list.length, {
      message: "Hay orígenes repetidos",
    }),
});
export type MetricsSourceSeriesPoint = z.infer<typeof MetricsSourceSeriesPointSchema>;

/** Serie completa del rango: una barra por período, en orden cronológico. */
export const MetricsSourceSeriesSchema = z
  .array(MetricsSourceSeriesPointSchema)
  .max(MAX_METRICS_RANGE_DAYS)
  .refine((points) => points.every((p, i) => i === 0 || points[i - 1]!.period < p.period), {
    message: "Los períodos deben ir en orden cronológico y sin repetirse",
  });
export type MetricsSourceSeries = z.infer<typeof MetricsSourceSeriesSchema>;

/**
 * Origen (D39) de una visita a partir de su atribución. `channel` nulo = sin atribución (leads manuales o datos
 * anteriores a la clasificación). La plataforma manda sobre el canal: una visita paga de Instagram y una orgánica
 * cuentan como `instagram`.
 */
export function metricSourceOf(
  channel: TrafficChannel | null | undefined,
  platform: TrafficPlatform | null | undefined,
): MetricSource {
  if (platform === "instagram") return "instagram";
  if (platform === "tiktok") return "tiktok";
  if (platform === "facebook") return "facebook";
  if (platform === "google") return "google";
  if (platform === "whatsapp") return "whatsapp";
  if (channel === undefined || channel === null) return "unattributed";
  if (channel === "direct") return "direct";
  if (channel === "email") return "email";
  if (channel === "messaging") return "whatsapp";
  return "other_utm";
}

export interface SourceCountRow {
  period: DayKey;
  source: MetricSource;
  count: number;
}

/**
 * Arma la serie apilada a partir de filas `(período, origen, conteo)` ya sumadas (o sin sumar: se acumulan).
 * Reglas: las `MAX_SOURCE_SERIES` fuentes con más volumen en TODO el rango quedan con su nombre (desempate por
 * el orden de `METRIC_SOURCES`), el resto —y cualquier `other` de entrada— va a `other`. Dentro de cada barra los
 * orígenes salen en el mismo orden (los nombrados por volumen total descendente y `other` al final) y sin ceros.
 * `periods` fija las barras y su orden (las sin datos salen con `sources: []`); una fila de un período que no
 * está en `periods` se ignora.
 */
export function buildSourceSeries(
  periods: readonly DayKey[],
  rows: readonly SourceCountRow[],
  maxSeries: number = MAX_SOURCE_SERIES,
): MetricsSourceSeries {
  const known = new Set<DayKey>(periods);
  const byPeriod = new Map<DayKey, Map<MetricSource, number>>();
  const totals = new Map<MetricSource, number>();
  for (const row of rows) {
    if (!known.has(row.period) || row.count <= 0) continue;
    const bucket = byPeriod.get(row.period) ?? new Map<MetricSource, number>();
    bucket.set(row.source, (bucket.get(row.source) ?? 0) + row.count);
    byPeriod.set(row.period, bucket);
    totals.set(row.source, (totals.get(row.source) ?? 0) + row.count);
  }
  const kept = METRIC_SOURCES.filter((s) => s !== "other" && (totals.get(s) ?? 0) > 0)
    .sort(
      (a, b) =>
        totals.get(b)! - totals.get(a)! || METRIC_SOURCES.indexOf(a) - METRIC_SOURCES.indexOf(b),
    )
    .slice(0, Math.max(0, maxSeries));
  const keptSet = new Set<MetricSource>(kept);
  return periods.map((period) => {
    const bucket = byPeriod.get(period) ?? new Map<MetricSource, number>();
    let other = 0;
    for (const [source, count] of bucket) if (!keptSet.has(source)) other += count;
    const sources: MetricsSourceCount[] = [];
    for (const source of kept) {
      const count = bucket.get(source) ?? 0;
      if (count > 0) sources.push({ source, count });
    }
    if (other > 0) sources.push({ source: "other", count: other });
    return { period, sources };
  });
}
