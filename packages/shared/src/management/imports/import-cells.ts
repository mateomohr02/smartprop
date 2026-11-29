import { isLocalDay } from "../common/local-day.js";
import { MAX_MANAGEMENT_AMOUNT } from "../money/amount.js";

/**
 * Lectura de las **celdas** de una planilla (L20-05, L20-18). Funciones puras: reciben lo que el lector de CSV o
 * de `.xlsx` entrega por celda (un texto o un número; **nunca una fórmula evaluada**: la API rechaza el archivo si
 * trae fórmulas) y devuelven el valor normalizado o `null` si la celda no es válida. Nada de esto interpreta una
 * celda como código: un texto que empieza con `=`, `+`, `-` o `@` es texto, y en un campo numérico o de fecha
 * simplemente no cumple el formato (L20-18).
 */

export type ImportCell = string | number | null | undefined;

/** `true` si la celda está vacía (sin valor o solo espacios). */
export function isImportBlank(raw: unknown): boolean {
  return raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "");
}

/** Quita acentos, pasa a minúsculas y recorta: la forma en que se comparan encabezados, hojas y valores de lista. */
export function normalizeImportKey(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

/** El texto de una celda (números como texto), recortado; `null` si no es un texto ni un número finito o está vacía. */
export function importCellText(raw: unknown): string | null {
  if (typeof raw === "number") return Number.isFinite(raw) ? String(raw) : null;
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  return text === "" ? null : text;
}

const PLAIN_NUMBER = /^\d+(?:[.,]\d{1,2})?$/;
const AMBIGUOUS_THOUSANDS = /^\d{1,3}[.,]\d{3}$/;

/**
 * Un importe en la **unidad principal** de la moneda (pesos, dólares) con hasta dos decimales, pasado a la unidad
 * mínima (centavos). Acepta `1500`, `1500,50`, `1500.5` y un `$` delante. **Rechaza** (`null`) lo ambiguo: separadores
 * de miles (`1.500,50`), un solo separador seguido de exactamente tres dígitos (`1.500`: ¿mil quinientos o uno con
 * cinco?), negativos, signos y fórmulas, más de dos decimales y todo lo que supere el tope de la gestión. Cero es
 * válido acá: si el campo exige un monto positivo lo decide el schema de la fila.
 */
export function parseImportAmount(raw: unknown): number | null {
  let text = importCellText(raw);
  if (text === null) return null;
  if (typeof raw === "number" && /e/i.test(text)) return null; // notación científica
  text = text.replace(/^\$\s*/, "");
  if (!PLAIN_NUMBER.test(text) || AMBIGUOUS_THOUSANDS.test(text)) return null;
  const [whole = "", fraction = ""] = text.split(/[.,]/);
  const wholeDigits = whole.replace(/^0+(?=\d)/, "");
  if (wholeDigits.length > 14) return null;
  const cents = Number(wholeDigits) * 100 + Number(fraction.padEnd(2, "0"));
  return cents <= MAX_MANAGEMENT_AMOUNT ? cents : null;
}

const PLAIN_PERCENT = /^\d{1,3}(?:[.,]\d{1,2})?$/;

/**
 * Un porcentaje (de 0 a 100, hasta dos decimales) pasado a basis points: `50 → 5000`, `33,33 → 3333`, `0,1 → 10`.
 * Se escribe el número **sin el signo `%`** y sin el formato porcentaje de la planilla (que guarda `0,5` por 50 %).
 * `null` si no cumple el formato o supera 100.
 */
export function parseImportPercentBp(raw: unknown): number | null {
  const text = importCellText(raw);
  if (text === null || (typeof raw === "number" && /e/i.test(text))) return null;
  if (!PLAIN_PERCENT.test(text)) return null;
  const [whole = "", fraction = ""] = text.split(/[.,]/);
  const bp = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return bp <= 10_000 ? bp : null;
}

/** Un entero sin signo de hasta 6 dígitos (día de vencimiento, meses): `null` si no lo es. */
export function parseImportInteger(raw: unknown): number | null {
  const text = importCellText(raw);
  if (text === null || !/^\d{1,6}$/.test(text)) return null;
  return Number(text);
}

const ISO_DAY = /^(\d{4})-(\d{1,2})-(\d{1,2})$/;
const AR_DAY = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/;

function toDay(year: string, month: string, day: string): string | null {
  const value = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  return isLocalDay(value) ? value : null;
}

/**
 * Un día de calendario como `AAAA-MM-DD`: acepta `2026-03-01` y `1/3/2026` o `01-03-2026` (**día/mes/año**, como se
 * escribe en la Argentina). Un número suelto (el serial de una planilla) no se acepta: el lector de `.xlsx` entrega
 * las celdas de fecha ya como texto `AAAA-MM-DD`. `null` si no existe en el calendario.
 */
export function parseImportDate(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  const iso = ISO_DAY.exec(text);
  if (iso) return toDay(iso[1]!, iso[2]!, iso[3]!);
  const ar = AR_DAY.exec(text);
  if (ar) return toDay(ar[3]!, ar[2]!, ar[1]!);
  return null;
}

const MONTH_FIRST = /^(\d{4})-(\d{1,2})$/;
const MONTH_LAST = /^(\d{1,2})\/(\d{4})$/;

/**
 * Un período (mes) como día 1: acepta `2026-03`, `03/2026` o una fecha completa **del día 1** (`2026-03-01`,
 * `01/03/2026`). Cualquier otro día es inválido (`null`): el período no se redondea en silencio.
 */
export function parseImportPeriod(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  const first = MONTH_FIRST.exec(text);
  if (first) return toDay(first[1]!, first[2]!, "1");
  const last = MONTH_LAST.exec(text);
  if (last) return toDay(last[2]!, last[1]!, "1");
  const day = parseImportDate(text);
  return day !== null && day.endsWith("-01") ? day : null;
}
