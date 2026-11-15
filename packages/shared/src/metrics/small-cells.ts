import { GEO_DIMENSIONS, type MetricDimension } from "./summary.schema.js";

/**
 * RT-12 (D19): en localidades chicas, país + provincia + dispositivo + idioma + página de un único visitante
 * del día podría señalar a alguien conocido por la inmobiliaria. En el panel se ocultan las celdas con menos
 * de 3 visitantes únicos cuando se cruza la geografía con otras dimensiones.
 */
export const MIN_UNIQUE_VISITORS_PER_CELL = 3;

/** `true` si el agrupamiento cruza geografía (país o región) con al menos otra dimensión. */
export function isGeoCrossed(groupBy: readonly MetricDimension[]): boolean {
  const geo = (GEO_DIMENSIONS as readonly string[]).some((g) =>
    groupBy.includes(g as MetricDimension),
  );
  return geo && new Set(groupBy).size >= 2;
}

/**
 * Aplica RT-12 a las filas de una consulta segmentada. Las celdas con menos de
 * `MIN_UNIQUE_VISITORS_PER_CELL` visitantes únicos se QUITAN (no se muestran con un marcador, que ya revelaría
 * la combinación) y solo se informa si hubo (`hasHiddenCells`; `hiddenCells` es el conteo, deprecated para el panel). Si el agrupamiento no cruza geografía, no toca nada.
 */
export function maskSmallCells<T extends { uniqueVisitors: number }>(
  rows: readonly T[],
  groupBy: readonly MetricDimension[],
): { rows: T[]; hasHiddenCells: boolean; hiddenCells: number } {
  if (!isGeoCrossed(groupBy)) return { rows: [...rows], hasHiddenCells: false, hiddenCells: 0 };
  const visible = rows.filter((r) => r.uniqueVisitors >= MIN_UNIQUE_VISITORS_PER_CELL);
  const hiddenCells = rows.length - visible.length;
  return { rows: visible, hasHiddenCells: hiddenCells > 0, hiddenCells };
}
