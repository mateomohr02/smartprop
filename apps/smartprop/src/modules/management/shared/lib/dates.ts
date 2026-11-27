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
