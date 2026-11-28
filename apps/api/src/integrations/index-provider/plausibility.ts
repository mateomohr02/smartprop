import type { IndexObservation, IndexSeries } from "@smartprop/shared";

/**
 * O-41: plausibilidad de un lote del proveedor ANTES de guardarlo. Una fuente que cambia de formato o se corrompe no debe mover los
 * ajustes de alquiler de todos los tenants. Aritmetica entera sobre `valueE6` (bigint): sin `float`.
 *
 *  - REVISION: un valor `provider` ya guardado que cambia mas de 1 % se rechaza (las revisiones reales del INDEC o del BCRA son de
 *    decimas de punto).
 *  - SALTO: un valor nuevo que difiere del vecino anterior de la serie mas de 25 % (IPC, mensual) o 2 % (ICL, diario).
 *
 * Los limites son estrictos (`>`): exactamente 1 %, 25 % o 2 % se acepta. Un valor `manual` guardado no se compara ni se toca.
 */
export const INDEX_REVISION_MAX_PCT = 1;
export const INDEX_JUMP_MAX_PCT: Readonly<Record<IndexSeries, number>> = { ipc: 25, icl: 2 };

export interface PlausibilityStored {
  valueDate: string;
  valueE6: bigint;
  source: "provider" | "manual";
}

export type PlausibilityVerdict =
  { ok: true; revisions: number } | { ok: false; reason: "revision" | "jump"; valueDate: string };

/** `|a - b| * 100 > base * pct`, en enteros. */
function differsMoreThan(next: bigint, base: bigint, pct: number): boolean {
  const diff = next > base ? next - base : base - next;
  return diff * 100n > base * BigInt(pct);
}

/**
 * Evalua el lote (`observations`, ya filtrado a fechas <= hoy y validado). `stored`: los valores guardados dentro del rango pedido;
 * `before`: el ultimo guardado ANTERIOR al rango (vecino del primer valor nuevo), o `null`. No escribe nada.
 */
export function assessIndexBatch(input: {
  series: IndexSeries;
  observations: readonly IndexObservation[];
  stored: readonly PlausibilityStored[];
  before: PlausibilityStored | null;
}): PlausibilityVerdict {
  const { series, observations, stored, before } = input;
  const byDate = new Map(stored.map((row) => [row.valueDate, row]));
  const levels = new Map<string, bigint>(stored.map((row) => [row.valueDate, row.valueE6]));
  if (before) levels.set(before.valueDate, before.valueE6);

  const fresh: string[] = [];
  let revisions = 0;
  for (const observation of observations) {
    const existing = byDate.get(observation.valueDate);
    if (existing?.source === "manual") continue;
    if (existing) {
      if (existing.valueE6 === observation.valueE6) continue;
      if (differsMoreThan(observation.valueE6, existing.valueE6, INDEX_REVISION_MAX_PCT)) {
        return { ok: false, reason: "revision", valueDate: observation.valueDate };
      }
      revisions += 1;
      levels.set(observation.valueDate, observation.valueE6);
    } else {
      fresh.push(observation.valueDate);
      levels.set(observation.valueDate, observation.valueE6);
    }
  }

  const dates = [...levels.keys()].sort();
  const limit = INDEX_JUMP_MAX_PCT[series];
  for (const valueDate of fresh) {
    const index = dates.indexOf(valueDate);
    const previousDate = dates[index - 1];
    if (previousDate === undefined) continue;
    if (differsMoreThan(levels.get(valueDate)!, levels.get(previousDate)!, limit)) {
      return { ok: false, reason: "jump", valueDate };
    }
  }
  return { ok: true, revisions };
}

/** Aviso al superadmin de un lote sospechoso o de una revision aceptada (O-41). Datos publicos: solo la serie. */
export const INDEX_VALUE_SUSPECT_ALERT_TEMPLATE = "index_value_suspect" as const;

/** Como maximo un aviso por serie y por dia (de Buenos Aires), igual que el de indice faltante (O-38). */
export function indexValueSuspectAlertIdempotencyKey(input: {
  series: IndexSeries;
  day: string;
}): string {
  return `index-suspect:${input.series}:${input.day}:notify-admin`;
}
