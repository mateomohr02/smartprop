import { ADMIN_TIMEZONE } from "@/modules/admin/lib/datetime";

const MONTHS = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
];

/** `2026-11-24 -> 24/11/2026`. El dia de negocio no lleva zona: se reordena el texto, sin pasar por `Date`. */
export function formatLocalDay(day: string): string {
  const [year, month, date] = day.split("-");
  return `${date}/${month}/${year}`;
}

/** `2026-11-01 -> noviembre de 2026`. */
export function formatLocalMonth(day: string): string {
  const [year, month] = day.split("-");
  return `${MONTHS[Number(month) - 1] ?? month} de ${year}`;
}

/** Dia calendario (`YYYY-MM-DD`) de un instante en la zona dada: «hoy» del backoffice (indices argentinos). */
export function localDayOf(nowMs: number, timeZone: string = ADMIN_TIMEZONE): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(nowMs));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}
