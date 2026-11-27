import { z } from "zod";

/**
 * Día de negocio (`occurredOn`, `dueDate`, `receivedOn`...): fecha de calendario `YYYY-MM-DD` **sin zona
 * horaria**, calculada por la API con `Tenant.timezone` y el `Clock` inyectado (modelo-datos §8.1 punto 5).
 * Nunca se compara contra `Date.now()` en este paquete: «hoy» siempre llega como argumento.
 */
const LOCAL_DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

function parseLocalDay(value: string): number | null {
  const match = LOCAL_DAY_PATTERN.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1900 || year > 2999) return null;
  const ms = Date.UTC(year, month - 1, day);
  const date = new Date(ms);
  // `Date.UTC` normaliza fechas inexistentes (31 de febrero): se rechazan comparando de vuelta.
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return ms;
}

/** `true` si es un `YYYY-MM-DD` que existe en el calendario. */
export function isLocalDay(value: unknown): value is string {
  return typeof value === "string" && parseLocalDay(value) !== null;
}

export const LocalDaySchema = z
  .string("La fecha es obligatoria")
  .regex(LOCAL_DAY_PATTERN, "La fecha debe tener el formato AAAA-MM-DD")
  .refine((v) => parseLocalDay(v) !== null, "La fecha no existe en el calendario");
export type LocalDay = z.infer<typeof LocalDaySchema>;

/** Días enteros de `from` a `to` (positivo si `to` es posterior). Lanza si alguna no es una fecha válida. */
export function localDaysBetween(from: string, to: string): number {
  const a = parseLocalDay(from);
  const b = parseLocalDay(to);
  if (a === null || b === null) throw new RangeError("La fecha no es válida");
  return Math.round((b - a) / MS_PER_DAY);
}
