import { isLocalDay } from "@smartprop/shared";

const MS_PER_DAY = 86_400_000;

function toMs(day: string): number {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}

function fromMs(ms: number): string {
  const date = new Date(ms);
  const pad = (n: number, w: number): string => String(n).padStart(w, "0");
  return `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1, 2)}-${pad(date.getUTCDate(), 2)}`;
}

export function addDays(day: string, days: number): string {
  return fromMs(toMs(day) + days * MS_PER_DAY);
}

export function firstOfMonth(day: string): string {
  return `${day.slice(0, 7)}-01`;
}

/** Suma `months` meses a un dia 1 (`YYYY-MM-01`). Solo para fechas ya normalizadas al dia 1. */
export function addMonths(firstDay: string, months: number): string {
  const [y, m] = firstDay.split("-").map(Number) as [number, number];
  const total = y * 12 + (m - 1) + months;
  const year = Math.floor(total / 12);
  const month = (((total % 12) + 12) % 12) + 1;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-01`;
}

/**
 * Normaliza la fecha de una celda a `YYYY-MM-DD`: acepta `YYYY-MM-DD` (con hora opcional), `YYYY-MM` (dia 1) y `DD/MM/YYYY`.
 * `null` si no es una fecha de calendario valida. NUNCA adivina un formato ambiguo (no hay `MM/DD/YYYY`).
 */
export function normalizeDate(raw: string): string | null {
  const text = raw.trim();
  let match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/.exec(text);
  let day: string | null = null;
  if (match) day = `${match[1]!}-${match[2]!}-${match[3]!}`;
  else if ((match = /^(\d{4})-(\d{2})$/.exec(text))) day = `${match[1]!}-${match[2]!}-01`;
  else if ((match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text))) {
    day = `${match[3]!}-${match[2]!.padStart(2, "0")}-${match[1]!.padStart(2, "0")}`;
  }
  return day !== null && isLocalDay(day) ? day : null;
}
