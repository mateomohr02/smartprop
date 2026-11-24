import type { BillingPrice } from "@smartprop/shared";

/**
 * Montos de la suscripcion: la API manda enteros en la unidad minima (centavos de peso, nunca `float`). El texto se
 * arma con aritmetica de enteros: "4500000" -> "$ 45.000"; con centavos "$ 45.000,50" (es-AR).
 */
const MINOR_PER_UNIT = 100;

function group(whole: number): string {
  return String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

export function formatPrice(price: BillingPrice): string {
  const whole = Math.trunc(price.amount / MINOR_PER_UNIT);
  const cents = price.amount % MINOR_PER_UNIT;
  const fraction = cents === 0 ? "" : `,${String(cents).padStart(2, "0")}`;
  const symbol = price.currency === "ARS" ? "$" : price.currency;
  return `${symbol} ${group(whole)}${fraction}`;
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** `2026-11-13` -> `13/11/2026`. Un dia del calendario no tiene zona: no pasa por `Date`. */
export function formatDay(day: string): string {
  const match = DAY.exec(day);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : day;
}

/** `2026-11-13` -> `13/11`. */
export function formatDayShort(day: string): string {
  const match = DAY.exec(day);
  return match ? `${match[3]}/${match[2]}` : day;
}

/** Instante UTC -> `13/11/2026` en la zona de la inmobiliaria (`Tenant.timezone`). */
export function formatInstant(iso: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("es-AR", {
    timeZone,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("day")}/${get("month")}/${get("year")}`;
}

/** Instante UTC -> `13/11/2026 14:30` en la zona de la inmobiliaria: para el vencimiento de un link (48 h). */
export function formatInstantTime(iso: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("es-AR", {
    timeZone,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("day")}/${get("month")}/${get("year")} ${get("hour")}:${get("minute")}`;
}
