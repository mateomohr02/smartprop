import { addDaysToLocalDay, type AdminIndexValueDto, type IndexSeries } from "@smartprop/shared";

/**
 * Valores faltantes de una serie segun O-35: el IPC del mes M (dia 1) se espera hasta el dia 20 del mes M+1 y el ICL
 * del dia D hasta el dia D+3. Pasado el plazo, el faltante esta `overdue` (la API alerta); antes, `awaiting`.
 */

export type MissingState = "overdue" | "awaiting";

export interface ValueRow {
  kind: "value";
  key: string;
  date: string;
  value: AdminIndexValueDto;
}

export interface GapRow {
  kind: "gap";
  key: string;
  /** Primera y ultima fecha esperada que falta (iguales si falta una sola). */
  from: string;
  to: string;
  /** Cantidad de valores esperados que faltan (dias en el ICL, meses en el IPC). */
  count: number;
  state: MissingState;
  /** Plazo del valor mas reciente del tramo (`to`). */
  deadline: string;
}

export type IndexRow = ValueRow | GapRow;

export interface BuiltRows {
  rows: IndexRow[];
  overdue: number;
  awaiting: number;
}

/** Tope de dias que se recorren hacia atras: un rango absurdo no puede colgar la pantalla. */
const MAX_SPAN_DAYS = 4000;
const MAX_STEPS = 5000;

function nextMonthDay(day: string, dayOfMonth: number): string {
  let year = Number(day.slice(0, 4));
  let month = Number(day.slice(5, 7)) + 1;
  if (month > 12) {
    month = 1;
    year += 1;
  }
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(dayOfMonth).padStart(2, "0")}`;
}

/** Plazo (ultimo dia) en que se espera el valor de `date`. */
export function expectedDeadline(series: IndexSeries, date: string): string {
  return series === "ipc" ? nextMonthDay(date, 20) : addDaysToLocalDay(date, 3);
}

/** Fechas que la serie deberia tener entre `from` y `to` (ambas incluidas), de la mas vieja a la mas nueva. */
export function expectedDates(series: IndexSeries, from: string, to: string): string[] {
  const dates: string[] = [];
  if (series === "icl") {
    let day = from;
    while (day <= to && dates.length < MAX_STEPS) {
      dates.push(day);
      day = addDaysToLocalDay(day, 1);
    }
    return dates;
  }
  let day = from.endsWith("-01") ? from : nextMonthDay(from, 1);
  while (day <= to && dates.length < MAX_STEPS) {
    dates.push(day);
    day = nextMonthDay(day, 1);
  }
  return dates;
}

export interface BuildRowsInput {
  series: IndexSeries;
  values: readonly AdminIndexValueDto[];
  /** Rango mostrado (el limite superior nunca pasa de `today`: lo futuro no se espera). */
  from: string;
  to?: string | undefined;
  today: string;
  /** La API corto la lista en su tope: lo anterior al valor mas viejo recibido no se puede juzgar. */
  truncated?: boolean;
}

/** Mezcla los valores con los tramos que faltan, del mas reciente al mas viejo. */
export function buildIndexRows(input: BuildRowsInput): BuiltRows {
  const { series, values, today } = input;
  const present = new Set(values.map((value) => value.valueDate));
  const oldest = values.reduce<string | null>(
    (min, value) => (min === null || value.valueDate < min ? value.valueDate : min),
    null,
  );

  let from = input.truncated && oldest !== null ? oldest : input.from;
  const to = input.to !== undefined && input.to < today ? input.to : today;
  const floor = addDaysToLocalDay(to, -MAX_SPAN_DAYS);
  if (from < floor) from = floor;

  const gaps: GapRow[] = [];
  let overdue = 0;
  let awaiting = 0;
  let open: GapRow | null = null;
  for (const date of expectedDates(series, from, to)) {
    if (present.has(date)) {
      open = null;
      continue;
    }
    const deadline = expectedDeadline(series, date);
    const state: MissingState = today > deadline ? "overdue" : "awaiting";
    if (state === "overdue") overdue += 1;
    else awaiting += 1;
    if (open !== null && open.state === state) {
      open.to = date;
      open.count += 1;
      open.deadline = deadline;
      open.key = `gap-${open.from}-${date}`;
    } else {
      open = { kind: "gap", key: `gap-${date}`, from: date, to: date, count: 1, state, deadline };
      gaps.push(open);
    }
  }

  const rows: IndexRow[] = [
    ...values.map<ValueRow>((value) => ({
      kind: "value",
      key: `value-${value.valueDate}`,
      date: value.valueDate,
      value,
    })),
    ...gaps,
  ];
  const keyOf = (row: IndexRow) => (row.kind === "value" ? row.date : row.to);
  rows.sort((a, b) => (keyOf(a) < keyOf(b) ? 1 : keyOf(a) > keyOf(b) ? -1 : 0));
  return { rows, overdue, awaiting };
}
