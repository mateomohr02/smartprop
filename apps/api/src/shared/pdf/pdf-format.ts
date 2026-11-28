import type { InstallmentLineKind, ManagementCurrency } from "@smartprop/shared";

/**
 * Formato de los PDF (es-AR) con aritmetica entera: los montos son enteros en la unidad minima (centavos) y nunca pasan por un
 * `float`. Sin `Intl`: la salida no depende de la version de ICU del servidor.
 */

const CURRENCY_PREFIX: Record<ManagementCurrency, string> = { ARS: "$", USD: "US$" };

/** `101010` ARS → `$ 1.010,10`; `-5` → `-$ 0,05`. */
export function formatAmount(minorUnits: number, currency: ManagementCurrency): string {
  if (!Number.isSafeInteger(minorUnits)) throw new RangeError("El monto debe ser un entero seguro");
  const negative = minorUnits < 0;
  const abs = Math.abs(minorUnits);
  const units = Math.floor(abs / 100);
  const cents = abs % 100;
  const grouped = String(units).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${negative ? "-" : ""}${CURRENCY_PREFIX[currency]} ${grouped},${String(cents).padStart(2, "0")}`;
}

/** `2026-05-09` → `09/05/2026`. */
export function formatDay(day: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) throw new RangeError("El dia debe ser AAAA-MM-DD");
  return `${match[3]}/${match[2]}/${match[1]}`;
}

const MONTHS = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
] as const;

/** `2026-05-01` → `Mayo 2026`. */
export function formatPeriod(periodMonth: string): string {
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(periodMonth);
  const month = match ? MONTHS[Number(match[2]) - 1] : undefined;
  if (!match || !month) throw new RangeError("El periodo debe ser AAAA-MM-01");
  return `${month} ${match[1]}`;
}

export const LINE_KIND_LABELS: Record<InstallmentLineKind, string> = {
  rent: "Alquiler",
  expenses: "Expensas",
  utilities: "Servicios",
  charge: "Cargo",
  discount: "Descuento",
};
