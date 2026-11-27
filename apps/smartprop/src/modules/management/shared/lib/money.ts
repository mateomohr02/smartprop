import { MAX_MANAGEMENT_AMOUNT, type ManagementCurrency } from "@smartprop/shared";

/**
 * Importes de la gestion: enteros en la unidad minima (centavos) mas la moneda. Nada de esto usa `float`: el formateo
 * parte el entero con `bigint` y el parseo de lo que escribe la persona arma el entero con cuentas enteras. El unico
 * punto donde un importe pasa por texto es la pantalla; lo que viaja a la API siempre es un entero.
 */

const SYMBOLS: Record<ManagementCurrency, string> = { ARS: "$", USD: "US$" };
const NBSP = " ";

function symbolOf(currency: string): string {
  return SYMBOLS[currency as ManagementCurrency] ?? currency;
}

/** `1.234.567` a partir de los digitos de la parte entera. */
function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/** `$ 1.234,50` · `US$ 10,00` · `-$ 5,00`. Siempre con dos decimales y el signo adelante. */
export function formatMoney(amountMinor: number | bigint, currency: string): string {
  if (typeof amountMinor === "number" && !Number.isSafeInteger(amountMinor)) {
    throw new RangeError("El importe debe ser un entero en la unidad minima");
  }
  const value = BigInt(amountMinor);
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const units = groupThousands((abs / 100n).toString());
  const cents = (abs % 100n).toString().padStart(2, "0");
  return `${negative ? "-" : ""}${symbolOf(currency)}${NBSP}${units},${cents}`;
}

/**
 * Importe escrito por una persona -> entero en la unidad minima, o `null` si no es un importe valido.
 * Reglas: con coma, la coma es el separador decimal y los puntos son miles (`1.234,50`); sin coma, un unico punto
 * seguido de una o dos cifras es decimal (`1234.5`) y cualquier otro punto es separador de miles (`1.234`,
 * `1.234.567`). A lo sumo dos decimales: no se redondea en silencio.
 */
export function parseMoneyInput(raw: string): number | null {
  const text = raw.trim().replace(/\s/g, "");
  if (!/^\d[\d.,]*$/.test(text)) return null;
  let integerPart: string;
  let fraction = "";
  if (text.includes(",")) {
    const parts = text.split(",");
    if (parts.length !== 2) return null;
    integerPart = parts[0] ?? "";
    fraction = parts[1] ?? "";
  } else {
    const dots = text.split(".");
    const last = dots[dots.length - 1] ?? "";
    if (dots.length === 2 && last.length >= 1 && last.length <= 2) {
      integerPart = dots[0] ?? "";
      fraction = last;
    } else {
      integerPart = text;
    }
  }
  if (fraction.length > 2) return null;
  const digits = integerPart.replace(/\./g, "");
  if (!/^\d+$/.test(digits)) return null;
  const minor = BigInt(digits) * 100n + BigInt(fraction.padEnd(2, "0"));
  if (minor > BigInt(MAX_MANAGEMENT_AMOUNT)) return null;
  return Number(minor);
}

/** Entero en la unidad minima -> texto editable (`1234,50`), para precargar un campo. */
export function minorToInput(amountMinor: number): string {
  const value = BigInt(amountMinor);
  const cents = (value % 100n).toString().padStart(2, "0");
  return `${value / 100n},${cents}`;
}

/** Porcentaje de un titular en basis points: `3333` -> `33,33 %`, `5000` -> `50 %`, `10000` -> `100 %`. */
export function formatBp(bp: number): string {
  const whole = Math.trunc(bp / 100);
  const rest = bp % 100;
  const decimals = rest === 0 ? "" : `,${String(rest).padStart(2, "0").replace(/0$/, "")}`;
  return `${whole}${decimals}${NBSP}%`;
}

/**
 * Porcentaje escrito (`33,33`, `50`, `12.5`, `50 %`) -> basis points enteros, o `null` si no es valido. A lo sumo dos
 * decimales (un basis point es 0,01 %); de 0,01 % a 100 %.
 */
export function parseBpInput(raw: string): number | null {
  const text = raw.trim().replace(/\s/g, "").replace(/%$/, "").replace(",", ".");
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return null;
  const bp = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0") || "0");
  return bp >= 1 && bp <= 10_000 ? bp : null;
}

/** Basis points -> texto editable de un campo de porcentaje (`3333` -> `33,33`). */
export function bpToInput(bp: number): string {
  return formatBp(bp).replace(`${NBSP}%`, "");
}

/**
 * Reparte 100 % en partes iguales entre `count` titulares, en basis points enteros: el resto (hasta `count - 1`
 * basis points) va de a uno a los primeros, asi la suma da exactamente 10.000.
 */
export function equalSharesBp(count: number): number[] {
  if (!Number.isInteger(count) || count < 1) return [];
  const base = Math.floor(10_000 / count);
  const remainder = 10_000 - base * count;
  return Array.from({ length: count }, (_, index) => base + (index < remainder ? 1 : 0));
}
