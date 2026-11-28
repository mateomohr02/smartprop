import { INDEX_VALUE_E6_MAX_BIGINT, INDEX_VALUE_SCALE } from "@smartprop/shared";

/**
 * Conversion entre el texto que escribe el superadmin (`8,123456` o `8.123456`) y el `valueE6` entero de la API
 * (nivel por un millon). Todo se hace con texto y `bigint`: nunca `parseFloat`, que perderia los 6 decimales.
 */

export type IndexDecimalFailure =
  "empty" | "not_a_number" | "negative" | "zero" | "too_many_decimals" | "too_high";

export type IndexDecimalResult =
  { ok: true; valueE6: number } | { ok: false; reason: IndexDecimalFailure };

const SCALE_DIGITS = 6;

const fail = (reason: IndexDecimalFailure): IndexDecimalResult => ({ ok: false, reason });

/** Une grupos de miles (`1.234.567`): el primero de 1 a 3 digitos y el resto de exactamente 3. */
function joinThousands(groups: readonly string[]): string | null {
  const [first = "", ...rest] = groups;
  if (!/^\d{1,3}$/.test(first)) return null;
  if (!rest.every((group) => /^\d{3}$/.test(group))) return null;
  return groups.join("");
}

interface Split {
  integer: string;
  fraction: string;
}

function splitDecimal(text: string): Split | null {
  const lastComma = text.lastIndexOf(",");
  const lastDot = text.lastIndexOf(".");
  if (lastComma >= 0 && lastDot >= 0) {
    // Los dos signos: el ultimo es el decimal y el otro separa miles.
    const decimal = lastComma > lastDot ? "," : ".";
    const thousands = decimal === "," ? "." : ",";
    const at = text.lastIndexOf(decimal);
    const head = text.slice(0, at);
    const fraction = text.slice(at + 1);
    if (head.includes(decimal) || fraction.includes(thousands)) return null;
    const integer = joinThousands(head.split(thousands));
    return integer === null ? null : { integer, fraction };
  }
  if (lastComma < 0 && lastDot < 0) return { integer: text, fraction: "" };
  const sep = lastComma >= 0 ? "," : ".";
  const parts = text.split(sep);
  if (parts.length === 2) return { integer: parts[0] ?? "", fraction: parts[1] ?? "" };
  // El mismo signo repetido solo puede ser separador de miles (`1.234.567`).
  const integer = joinThousands(parts);
  return integer === null ? null : { integer, fraction: "" };
}

/**
 * `"8,123456"` y `"8.123456"` dan `8123456`. Acepta miles (`1.234,5`), rechaza lo que no entra exacto: mas de 6
 * decimales significativos (no redondea), negativos, cero, texto y valores por encima del tope de la API.
 * Con un solo signo (`1.234`) lo toma como decimal; la confirmacion muestra como lo interpreto.
 */
export function parseIndexDecimal(input: string): IndexDecimalResult {
  let text = input.replace(/\s/g, "");
  if (text === "") return fail("empty");
  const negative = text.startsWith("-");
  if (negative || text.startsWith("+")) text = text.slice(1);
  if (!/^[\d.,]+$/.test(text)) return fail("not_a_number");

  const parts = splitDecimal(text);
  if (parts === null || !/^\d*$/.test(parts.integer) || !/^\d*$/.test(parts.fraction)) {
    return fail("not_a_number");
  }
  if (parts.integer === "" && parts.fraction === "") return fail("not_a_number");
  if (negative) return fail("negative");

  const fraction = parts.fraction.replace(/0+$/, "");
  if (fraction.length > SCALE_DIGITS) return fail("too_many_decimals");
  const integer = parts.integer.replace(/^0+/, "");
  if (integer.length > 16) return fail("too_high");

  const value =
    BigInt(integer === "" ? "0" : integer) * BigInt(INDEX_VALUE_SCALE) +
    BigInt(fraction.padEnd(SCALE_DIGITS, "0"));
  if (value === 0n) return fail("zero");
  if (value > INDEX_VALUE_E6_MAX_BIGINT) return fail("too_high");
  return { ok: true, valueE6: Number(value) };
}

function split(valueE6: number): { integer: string; fraction: string } {
  const big = BigInt(valueE6);
  const scale = BigInt(INDEX_VALUE_SCALE);
  return {
    integer: (big / scale).toString(),
    fraction: (big % scale).toString().padStart(SCALE_DIGITS, "0"),
  };
}

/** Numero legible con los 6 decimales: `7123456789 -> "7.123,456789"`. */
export function formatIndexValue(valueE6: number): string {
  const { integer, fraction } = split(valueE6);
  return `${integer.replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${fraction}`;
}

/** Texto para precargar el campo al corregir: sin separador de miles, con coma. */
export function formatIndexInput(valueE6: number): string {
  const { integer, fraction } = split(valueE6);
  return `${integer},${fraction}`;
}
