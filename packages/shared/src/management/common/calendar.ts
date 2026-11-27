import type { z } from "zod";
import { LocalDaySchema, isLocalDay } from "./local-day.js";

/**
 * Aritmética de días de negocio (`YYYY-MM-DD` sin zona horaria). Pura: nunca lee el reloj; «hoy» llega siempre
 * como argumento (modelo-datos §8.1 punto 5).
 */

function partsOf(day: string): { year: number; month: number; dayOfMonth: number } {
  if (!isLocalDay(day)) throw new RangeError("La fecha no es válida");
  return {
    year: Number(day.slice(0, 4)),
    month: Number(day.slice(5, 7)),
    dayOfMonth: Number(day.slice(8, 10)),
  };
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function format(year: number, month: number, dayOfMonth: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(dayOfMonth).padStart(2, "0")}`;
}

/**
 * Suma `months` meses (puede ser negativo) a un día. Si el mes de llegada es más corto, el día se recorta a su
 * último día: `2026-01-31 + 1 mes = 2026-02-28`. Lanza `RangeError` si el día no es válido o el resultado sale
 * del rango del calendario de la gestión (años 1900 a 2999).
 */
export function addMonthsToLocalDay(day: string, months: number): string {
  if (!Number.isInteger(months)) throw new RangeError("Los meses deben ser un entero");
  const { year, month, dayOfMonth } = partsOf(day);
  const index = year * 12 + (month - 1) + months;
  const newYear = Math.floor(index / 12);
  const newMonth = (index % 12) + 1;
  if (newYear < 1900 || newYear > 2999) throw new RangeError("La fecha sale del calendario");
  return format(newYear, newMonth, Math.min(dayOfMonth, daysInMonth(newYear, newMonth)));
}

/**
 * Suma `days` días (puede ser negativo) a un día, con el calendario real (años bisiestos incluidos):
 * `2028-03-01 − 1 día = 2028-02-29`. Lanza `RangeError` si el día no es válido o el resultado sale del
 * calendario de la gestión (años 1900 a 2999).
 */
export function addDaysToLocalDay(day: string, days: number): string {
  if (!Number.isInteger(days)) throw new RangeError("Los días deben ser un entero");
  const { year, month, dayOfMonth } = partsOf(day);
  const date = new Date(Date.UTC(year, month - 1, dayOfMonth + days));
  const newYear = date.getUTCFullYear();
  if (newYear < 1900 || newYear > 2999) throw new RangeError("La fecha sale del calendario");
  return format(newYear, date.getUTCMonth() + 1, date.getUTCDate());
}

/** Último día del mes de un día de negocio: `2028-02-10 → 2028-02-29`. */
export function lastDayOfMonth(day: string): string {
  const { year, month } = partsOf(day);
  return format(year, month, daysInMonth(year, month));
}

/** Primer día del mes de un día de negocio: `2026-06-17 → 2026-06-01` (el `periodMonth` de una cuota). */
export function periodMonthOf(day: string): string {
  const { year, month } = partsOf(day);
  return format(year, month, 1);
}

/** `true` si es un día de negocio que es el día 1 de su mes (`CHECK extract(day from periodMonth) = 1`). */
export function isPeriodMonth(value: unknown): value is string {
  return isLocalDay(value) && value.endsWith("-01");
}

/** Mes de un período (día 1 del mes): `fromPeriod`, `toPeriod`, `firstInstallmentPeriod`. */
export const PeriodMonthSchema = LocalDaySchema.refine(
  (v) => v.endsWith("-01"),
  "El período debe ser el día 1 del mes",
);
export type PeriodMonth = z.infer<typeof PeriodMonthSchema>;
