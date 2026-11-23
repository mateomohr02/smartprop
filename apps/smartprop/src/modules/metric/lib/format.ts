import type { MetricsGranularity } from "@smartprop/shared";

/** Formato de numeros y periodos del panel de metricas (es-AR: punto para los miles, coma para los decimales). */

const COUNT = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 });
const PERCENT = new Intl.NumberFormat("es-AR", {
  maximumFractionDigits: 1,
  minimumFractionDigits: 0,
});

export function formatCount(n: number): string {
  return COUNT.format(n);
}

/** `0,8%`. `null` si no hay total sobre el que calcular. */
export function formatPercent(part: number, total: number): string | null {
  if (total <= 0) return null;
  return `${PERCENT.format((part / total) * 100)}%`;
}

/** Duracion en segundos para leer rapido: `35 s`, `12 min`, `4 h`, `2 d 3 h`. */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} s`;
  const minutes = Math.round(s / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(s / 3600);
  const restMinutes = Math.round((s - hours * 3600) / 60);
  if (hours < 24) {
    return restMinutes === 0 || hours >= 10 ? `${hours} h` : `${hours} h ${restMinutes} min`;
  }
  const days = Math.floor(hours / 24);
  const restHours = hours - days * 24;
  return restHours === 0 ? `${days} d` : `${days} d ${restHours} h`;
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** `2026-11-13` -> `13/11/2026` (sin pasar por `Date`: un dia del calendario no tiene zona). */
export function formatDay(day: string): string {
  const match = DAY.exec(day);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : day;
}

/** `2026-11-13` -> `13/11`. */
export function formatDayShort(day: string): string {
  const match = DAY.exec(day);
  return match ? `${match[3]}/${match[2]}` : day;
}

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/** Etiqueta del primer dia de un periodo de la serie: el dia, `Sem. 09/11` o `nov 2026`. */
export function periodLabel(period: string, granularity: MetricsGranularity): string {
  const match = DAY.exec(period);
  if (!match) return period;
  if (granularity === "day") return formatDayShort(period);
  if (granularity === "week") return `Sem. ${formatDayShort(period)}`;
  return `${MONTHS[Number(match[2]) - 1] ?? match[2]} ${match[1]}`;
}

/** Nombre del pais en espanol a partir del codigo ISO de dos letras; si no se conoce, el codigo tal cual. */
export function countryName(code: string): string {
  try {
    return new Intl.DisplayNames(["es"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** Antiguedad corta de un instante: `hace 5 min`, `hace 3 h`, `hace 2 dias`; mas de una semana, la fecha en la zona del tenant. */
export function formatAge(iso: string, now: Date, timeZone: string): string {
  const diffMin = Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000);
  if (diffMin < 1) return "hace un momento";
  if (diffMin < 60) return `hace ${diffMin} min`;
  const hours = Math.floor(diffMin / 60);
  if (hours < 24) return `hace ${hours} h`;
  const days = Math.floor(hours / 24);
  if (days < 8) return `hace ${days} ${days === 1 ? "día" : "días"}`;
  return new Intl.DateTimeFormat("es-AR", {
    timeZone,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date(iso));
}
