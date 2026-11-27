import type { ManagementCurrency } from "@smartprop/shared";
import { minorToInput } from "@/modules/property/lib/money";

/**
 * Formateo local de importes y fechas de gestion (se unifica con `modules/management/shared` de GM2-07 al integrar).
 * Los montos son enteros en la unidad minima: nunca pasan por `float`.
 */

/** `ARS 145.000` o `USD 1.200,50`. */
export function formatAmount(minor: number, currency: ManagementCurrency): string {
  return `${currency} ${minorToInput(minor) || "0"}`;
}

/** Basis points a porcentaje: `1000` -> `10 %`, `10` -> `0,10 %`. */
export function formatBp(bp: number): string {
  return `${minorToInput(bp) || "0"} %`;
}

/** `2026-11-27` -> `27/11/2026`. Un dia de negocio es texto: no se pasa por `Date` para no correrlo de zona. */
export function formatDay(day: string): string {
  const [year, month, date] = day.split("-");
  return year && month && date ? `${date}/${month}/${year}` : day;
}

const MONTHS = [
  "ene",
  "feb",
  "mar",
  "abr",
  "may",
  "jun",
  "jul",
  "ago",
  "sep",
  "oct",
  "nov",
  "dic",
] as const;

/** `2026-12-01` -> `dic 2026`. */
export function formatPeriod(period: string): string {
  const [year, month] = period.split("-");
  const name = MONTHS[Number(month) - 1];
  return name && year ? `${name} ${year}` : period;
}

/** `13/11/2026 10:42` en la zona del tenant. */
export function formatInstant(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("es-AR", {
    timeZone,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
    .format(new Date(iso))
    .replace(",", "");
}

/** Dia local de hoy (`AAAA-MM-DD`) en una zona horaria. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** Tamano legible de un archivo: `2,4 MB`, `310 KB`. */
export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
