import { isLocalDay } from "@smartprop/shared";
import { resolveTimezone } from "@/modules/lead/lib/datetime";

/**
 * Fechas de la gestion. Un dia de negocio (`startDate`, `dueDate`...) es `AAAA-MM-DD` sin zona horaria: se muestra
 * tal cual, sin pasar por `Date` (un `new Date("2026-11-01")` es UTC y en Argentina daria el 31 de octubre). Un
 * instante (`createdAt`, `archivedAt`) viene en UTC y se muestra en `Tenant.timezone`.
 */

/** `2026-11-01` -> `01/11/2026`. Un valor que no es un dia valido se devuelve sin tocar. */
export function formatLocalDay(day: string): string {
  if (!isLocalDay(day)) return day;
  const [year, month, date] = day.split("-");
  return `${date}/${month}/${year}`;
}

/** Instante UTC -> `13/11/2026` en la zona de la inmobiliaria. */
export function formatInstantDay(iso: string, timeZone: string | undefined): string {
  return new Intl.DateTimeFormat("es-AR", {
    timeZone: resolveTimezone(timeZone),
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date(iso));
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

/** Instante UTC -> `13/11/2026 10:42` en la zona de la inmobiliaria. */
export function formatInstant(iso: string, timeZone: string | undefined): string {
  return new Intl.DateTimeFormat("es-AR", {
    timeZone: resolveTimezone(timeZone),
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
