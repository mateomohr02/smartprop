import { INDEX_VALUE_E6_MAX_BIGINT } from "@smartprop/shared";

const MISSING_MARKERS = new Set([
  "",
  "-",
  "--",
  "s/d",
  "sd",
  "n/d",
  "nd",
  "...",
  "///",
  "na",
  "n/a",
]);

/** `true` si la celda dice «sin dato» (la serie todavia no publico ese periodo): se omite, no es un error. */
export function isMissingCell(raw: string): boolean {
  return MISSING_MARKERS.has(raw.trim().toLowerCase());
}

/**
 * Convierte un decimal de texto a millonesimos (`8,123456 -> 8123456n`) SIN pasar por `float`. Acepta coma o punto decimal y
 * separador de miles: si hay ambos, el ULTIMO es el decimal; con un solo `,` es decimal; con un solo `.` es decimal, y con varios
 * `.` son miles. Redondea a 6 decimales (mitad hacia arriba). Devuelve `null` si no es un numero positivo valido (signo,
 * exponente, letras, vacio, miles mal agrupados) o si excede el tope de un nivel; `0` tambien es `null`.
 * Ambiguedad conocida: `1.234` (un solo punto) se lee como 1,234, nunca como mil doscientos treinta y cuatro.
 */
export function parseDecimalE6(raw: string): bigint | null {
  const text = raw.trim().replace(/\s+/g, "");
  if (!/^\d[\d.,]*$/.test(text)) return null;
  const lastDot = text.lastIndexOf(".");
  const lastComma = text.lastIndexOf(",");
  let decimalAt = -1;
  if (lastDot >= 0 && lastComma >= 0) decimalAt = Math.max(lastDot, lastComma);
  else if (lastComma >= 0) {
    if (text.indexOf(",") !== lastComma) return null; // varias comas sin punto: ambiguo
    decimalAt = lastComma;
  } else if (lastDot >= 0 && text.indexOf(".") === lastDot) decimalAt = lastDot;
  const intRaw = decimalAt >= 0 ? text.slice(0, decimalAt) : text;
  const fracRaw = decimalAt >= 0 ? text.slice(decimalAt + 1) : "";
  const intDigits = intRaw.replace(/[.,]/g, "");
  // Los separadores de miles deben separar grupos de 3 y ser todos el mismo caracter (descarta `1.2.3` y `1,234.5,6`).
  if (intRaw.length !== intDigits.length) {
    if (!/^\d{1,3}([.,]\d{3})+$/.test(intRaw)) return null;
    if (new Set(intRaw.replace(/\d/g, "")).size > 1) return null;
    // `1.234,5` y `1,234.5` son validos; `1,234,5` ya no pasa porque la coma restante seria el decimal con miles iguales.
    if (decimalAt >= 0 && text[decimalAt] === intRaw.replace(/\d/g, "")[0]) return null;
  }
  if (!/^\d+$/.test(intDigits) || !/^\d*$/.test(fracRaw)) return null;
  if (decimalAt >= 0 && fracRaw.length === 0) return null;
  const frac = fracRaw.padEnd(7, "0");
  let value = BigInt(intDigits) * 1_000_000n + BigInt(frac.slice(0, 6));
  if (frac.charCodeAt(6) >= 53) value += 1n; // '5' o mas: redondea hacia arriba
  if (value <= 0n || value > INDEX_VALUE_E6_MAX_BIGINT) return null;
  return value;
}

/** Valor de un JSON (numero o texto) a millonesimos; `null` si no es valido. */
export function jsonValueToE6(value: unknown): bigint | null {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    const text = String(value);
    return /e/i.test(text) ? null : parseDecimalE6(text);
  }
  if (typeof value === "string") return parseDecimalE6(value);
  return null;
}

/** Marca de orden de bytes UTF-8 que algunos CSV traen al principio (se arma por codigo para no dejar un caracter invisible en el fuente). */
export const BOM = String.fromCharCode(0xfeff);

export function stripBom(text: string): string {
  return text.startsWith(BOM) ? text.slice(1) : text;
}
