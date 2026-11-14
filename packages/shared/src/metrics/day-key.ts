import { z } from "zod";

/**
 * Día del calendario (`AAAA-MM-DD`) sin hora ni zona. Los días de métricas se cortan en `Tenant.timezone`
 * (D18, RN-10, L06); la partición cruda de `MetricEvent` usa el día UTC. Funciones puras: el reloj lo da el
 * llamador (`Clock` inyectado).
 */
export const DayKeySchema = z.iso.date("La fecha no es válida (AAAA-MM-DD)");
export type DayKey = z.infer<typeof DayKeySchema>;

/** Día UTC de un instante: la clave de la partición de `MetricEvent`. */
export function utcDayKey(instant: Date): DayKey {
  return instant.toISOString().slice(0, 10);
}

/** Día del calendario en que cae un instante para una zona IANA (`Tenant.timezone`). Es el corte de MET-05. */
export function toDayKey(instant: Date, timeZone: string): DayKey {
  // `en-CA` formatea como AAAA-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
}

const MS_PER_DAY = 86_400_000;

function dayToUtcMs(day: DayKey): number {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}

/** Suma `days` (puede ser negativo) a un día del calendario. */
export function addDays(day: DayKey, days: number): DayKey {
  return utcDayKey(new Date(dayToUtcMs(day) + days * MS_PER_DAY));
}

/** Cantidad de días de `from` a `to`, ambos inclusive (`from === to` → 1). */
export function daysInclusive(from: DayKey, to: DayKey): number {
  return Math.round((dayToUtcMs(to) - dayToUtcMs(from)) / MS_PER_DAY) + 1;
}
