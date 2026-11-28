import type { IndexSeries } from "@smartprop/shared";
import { addDays, addMonths, firstOfMonth } from "./dates.js";

/**
 * Plazos de los valores esperados (D48, O-35): el IPC del mes M se espera hasta el dia 20 del mes M+1; el ICL del dia D, hasta el
 * dia D+3. Pasado ese plazo (es decir, desde el dia siguiente) sin valor, hay que alertar. Todo con dias de calendario
 * `YYYY-MM-DD` ya calculados por quien llama (el «hoy» sale del `Clock`): ninguna funcion lee la hora del sistema.
 */
export const ICL_EXPECTED_WITHIN_DAYS = 3;
export const IPC_EXPECTED_BY_DAY = 20;

/** Ultimo dia en que todavia es normal que falte el valor. */
export function expectedBy(series: IndexSeries, valueDate: string): string {
  if (series === "icl") return addDays(valueDate, ICL_EXPECTED_WITHIN_DAYS);
  // IPC: dia 20 del mes siguiente (diciembre -> 20 de enero del anio siguiente).
  return `${addMonths(firstOfMonth(valueDate), 1).slice(0, 7)}-${String(IPC_EXPECTED_BY_DAY)}`;
}

/** `true` si, a `today`, ya paso el plazo para que exista el valor. */
export function isOverdue(series: IndexSeries, valueDate: string, today: string): boolean {
  return today > expectedBy(series, valueDate);
}

export interface ExpectedIndexValue {
  series: IndexSeries;
  valueDate: string;
  /** Ultimo dia del plazo (O-35). */
  expectedBy: string;
}

export interface ExpectedValuesOptions {
  /** Cuantos dias de ICL, contados hacia atras desde el ultimo vencido, se vigilan. Por defecto 30. */
  iclLookbackDays?: number;
  /** Cuantos meses de IPC, contados hacia atras desde el ultimo vencido, se vigilan. Por defecto 6. */
  ipcLookbackMonths?: number;
  series?: readonly IndexSeries[];
}

export const DEFAULT_ICL_LOOKBACK_DAYS = 30;
export const DEFAULT_IPC_LOOKBACK_MONTHS = 6;

/**
 * Valores cuyo plazo YA vencio a `today` dentro de la ventana vigilada. No dice si existen: eso lo cruza `missingIndexValues`.
 * ICL: los dias D con `D + 3 < today`, desde `today - 4` hacia atras. IPC: los meses M con `20 de M+1 < today`.
 */
export function overdueExpectedValues(
  today: string,
  options: ExpectedValuesOptions = {},
): ExpectedIndexValue[] {
  const series = options.series ?? (["icl", "ipc"] as const);
  const result: ExpectedIndexValue[] = [];
  if (series.includes("icl")) {
    const days = options.iclLookbackDays ?? DEFAULT_ICL_LOOKBACK_DAYS;
    const newest = addDays(today, -(ICL_EXPECTED_WITHIN_DAYS + 1));
    for (let i = 0; i < days; i += 1) {
      const valueDate = addDays(newest, -i);
      result.push({ series: "icl", valueDate, expectedBy: expectedBy("icl", valueDate) });
    }
  }
  if (series.includes("ipc")) {
    const months = options.ipcLookbackMonths ?? DEFAULT_IPC_LOOKBACK_MONTHS;
    // El mes corriente nunca vence; el anterior vence recien despues del 20 de este mes.
    let valueDate = addMonths(firstOfMonth(today), -1);
    if (!isOverdue("ipc", valueDate, today)) valueDate = addMonths(valueDate, -1);
    for (let i = 0; i < months; i += 1) {
      result.push({ series: "ipc", valueDate, expectedBy: expectedBy("ipc", valueDate) });
      valueDate = addMonths(valueDate, -1);
    }
  }
  return result;
}
