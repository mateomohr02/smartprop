import type { ManagementCurrency } from "@smartprop/shared";

/**
 * Formato de los emails de gestion (es-AR), con aritmetica entera: los montos son enteros en la unidad minima (centavos) y nunca
 * pasan por `float` (CLAUDE.md, "Montos como enteros"). El separador de miles es el punto y el de decimales, la coma.
 */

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
] as const;

const CURRENCY_PREFIX: Record<ManagementCurrency, string> = { ARS: "$", USD: "US$" };

/** `106118` ARS -> `$ 1.061,18`; `-250` -> `-$ 2,50` (el signo antes del simbolo, igual que el panel y el PDF: `formatAmount`). */
export function formatMoney(amount: bigint, currency: ManagementCurrency): string {
  const negative = amount < 0n;
  const abs = negative ? -amount : amount;
  const units = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const cents = (abs % 100n).toString().padStart(2, "0");
  return `${negative ? "-" : ""}${CURRENCY_PREFIX[currency]} ${units},${cents}`;
}

/** `2026-12-01` -> `diciembre de 2026`. */
export function formatPeriodMonth(period: string): string {
  const [year, month] = period.split("-");
  const name = MONTHS[Number(month) - 1];
  if (!name || !year) throw new RangeError("periodo invalido");
  return `${name} de ${year}`;
}

/** `2026-11-27` -> `27/11/2026`. */
export function formatLocalDay(day: string): string {
  const [year, month, date] = day.split("-");
  return `${date}/${month}/${year}`;
}

/**
 * Factor de actualizacion `fin / inicio` con 5 decimales, redondeo mitad arriba (el mismo cociente con el que se calculo el ajuste,
 * L16-21: `1,06118`). Solo enteros.
 */
export function formatIndexFactor(startE6: bigint, endE6: bigint): string {
  if (startE6 <= 0n || endE6 <= 0n) throw new RangeError("indice invalido");
  const scaled = (endE6 * 200_000n + startE6) / (2n * startE6);
  const whole = (scaled / 100_000n).toString();
  const fraction = (scaled % 100_000n).toString().padStart(5, "0");
  return `${whole},${fraction}`;
}
