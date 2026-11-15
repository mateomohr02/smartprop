import { formatDate, formatDateTime, resolveTimezone } from "@/modules/lead/lib/datetime";

export { formatDate, formatDateTime, resolveTimezone };

/**
 * El superadmin no tiene inmobiliaria: las fechas de las listas y de los errores se muestran en la zona de
 * Argentina (unica region del MVP-A); el detalle de una inmobiliaria usa la `timezone` de esa inmobiliaria.
 */
export const ADMIN_TIMEZONE = resolveTimezone(undefined);

/** Reloj del servidor para los momentos relativos de la pantalla (una funcion aparte: el render no llama a `Date.now`). */
export function currentTimeMs(): number {
  return Date.now();
}

/** Momento relativo corto para "ultima vez" (`hace 5 min`). Para fechas lejanas devuelve la fecha completa. */
export function formatSince(iso: string, nowMs: number, timeZone: string = ADMIN_TIMEZONE): string {
  const diffMin = Math.max(0, Math.round((nowMs - new Date(iso).getTime()) / 60_000));
  if (diffMin < 1) return "hace un momento";
  if (diffMin < 60) return `hace ${diffMin} min`;
  const hours = Math.round(diffMin / 60);
  if (hours < 24) return `hace ${hours} h`;
  const days = Math.round(hours / 24);
  if (days < 8) return `hace ${days} ${days === 1 ? "día" : "días"}`;
  return formatDate(iso, timeZone);
}
