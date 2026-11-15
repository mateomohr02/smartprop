/**
 * Fechas del panel: la API entrega instantes UTC y el panel los muestra en `Tenant.timezone` (CLAUDE.md). Si la
 * cookie de perfil todavia no trae la zona (sesion anterior a este cambio), se usa la de Argentina, que es la
 * unica region del MVP-A (D9: Brasil diferido).
 */
export const FALLBACK_TIMEZONE = "America/Argentina/Buenos_Aires";

export function resolveTimezone(timeZone: string | undefined): string {
  if (!timeZone) return FALLBACK_TIMEZONE;
  try {
    new Intl.DateTimeFormat("es-AR", { timeZone });
    return timeZone;
  } catch {
    return FALLBACK_TIMEZONE;
  }
}

/** `13/11/2026 10:42` en la zona indicada. */
export function formatDateTime(iso: string, timeZone: string): string {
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

/** `13/11/2026` en la zona indicada. */
export function formatDate(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("es-AR", {
    timeZone: resolveTimezone(timeZone),
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date(iso));
}

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** Desfase (ms) de la zona respecto de UTC en el instante dado. */
function offsetAt(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(instant));
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const asUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour"),
    get("minute"),
    get("second"),
  );
  return asUtc - Math.floor(instant / 1000) * 1000;
}

/**
 * `"2026-11-20T10:30"` (lo que da `<input type="datetime-local">`, sin zona) -> instante UTC en ISO, tomando la
 * hora como hora de pared de `timeZone`. Devuelve `null` si el texto no es una fecha real.
 */
export function localToIso(local: string, timeZone: string): string | null {
  const match = LOCAL.exec(local);
  if (!match) return null;
  const [y, mo, d, h, mi] = match.slice(1).map(Number) as [number, number, number, number, number];
  const asUtc = Date.UTC(y, mo - 1, d, h, mi);
  const check = new Date(asUtc);
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== mo - 1 ||
    check.getUTCDate() !== d ||
    check.getUTCHours() !== h
  ) {
    return null;
  }
  const zone = resolveTimezone(timeZone);
  // Dos pasadas: la primera estima con el desfase de "como si fuera UTC"; la segunda lo corrige en cambios de horario.
  let instant = asUtc - offsetAt(asUtc, zone);
  instant = asUtc - offsetAt(instant, zone);
  return new Date(instant).toISOString();
}
