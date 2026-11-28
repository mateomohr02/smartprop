/**
 * Escritura de CSV para los reportes de la gestión (FUN-31, SEC-32, T23 de `seguridad-validacion.md`). **Una sola
 * implementación** para el libro diario, la morosidad y los contratos vigentes: ninguna exportación arma su CSV a mano.
 *
 * Defensa contra la **inyección de fórmulas**: un texto que empieza con `=`, `+`, `-`, `@`, tabulación o retorno de
 * carro lo evalúa una planilla como una fórmula (`=HYPERLINK(...)`, `=cmd|...`). Toda celda de **texto** (nombres de
 * personas, descripciones, referencias: lo escribe un usuario o un tercero) se neutraliza con una comilla simple
 * delante; los campos con comas, comillas o saltos de línea van entrecomillados (RFC 4180). Los números y los montos
 * los genera el sistema y nunca son texto: se escriben tal cual (un `-5.00` es un número, no una fórmula).
 *
 * Funciones puras, sin framework ni acceso a archivos: la API escribe el resultado a la respuesta en *streaming*.
 */

/** Separador de filas de RFC 4180. */
export const CSV_NEWLINE = "\r\n";

/** Marca de orden de bytes UTF-8: sin ella Excel abre mal los acentos. */
export const CSV_BOM = "﻿";

/** Caracteres con los que una celda de texto se interpretaría como fórmula. */
const FORMULA_TRIGGER = /^[=+\-@\t\r]/;
const NEEDS_QUOTES = /[",\r\n]/;
// Caracteres de control salvo tabulación, salto de línea y retorno de carro, que se manejan aparte.
// eslint-disable-next-line no-control-regex
const OTHER_CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

/**
 * Neutraliza una celda de **texto** (SEC-32): si empieza con `=`, `+`, `-`, `@`, tabulación o retorno de carro le
 * antepone `'`; si tiene comas, comillas o saltos de línea, la entrecomilla duplicando las comillas. Quita los demás
 * caracteres de control. Un texto vacío queda vacío.
 */
export function csvSafeCell(value: string): string {
  if (typeof value !== "string") throw new TypeError("Una celda de texto debe ser un string");
  let text = value.replace(OTHER_CONTROL_CHARS, "");
  if (FORMULA_TRIGGER.test(text)) text = `'${text}`;
  if (NEEDS_QUOTES.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

/**
 * Importe decimal ya formateado: la parte entera, un punto y dos decimales (`-1234.56`). Solo lo crea
 * `csvAmountCell`; el escritor lo emite sin comillas ni prefijo porque es un número del sistema.
 */
export interface CsvNumericCell {
  readonly csvNumeric: string;
}

/**
 * Pasa un monto en la **unidad mínima** (centavos, entero con signo) a una celda decimal con dos decimales y punto:
 * `123456 → 1234.56`, `-5 → -0.05`. ARS y USD tienen dos decimales. Lanza `RangeError` si no es un entero seguro.
 */
export function csvAmountCell(minor: bigint | number): CsvNumericCell {
  let value: bigint;
  if (typeof minor === "bigint") value = minor;
  else if (Number.isSafeInteger(minor)) value = BigInt(minor);
  else throw new RangeError("El monto debe ser un entero en la unidad mínima");
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const whole = abs / 100n;
  const cents = (abs % 100n).toString().padStart(2, "0");
  return { csvNumeric: `${negative ? "-" : ""}${whole}.${cents}` };
}

/** Valor de una celda: texto (se neutraliza), número, `bigint`, booleano, vacío o un importe decimal. */
export type CsvCell = string | number | bigint | boolean | null | undefined | CsvNumericCell;

function isNumericCell(cell: CsvCell): cell is CsvNumericCell {
  return typeof cell === "object" && cell !== null && "csvNumeric" in cell;
}

/** Una celda lista para escribir. */
export function csvCell(cell: CsvCell): string {
  if (cell === null || cell === undefined) return "";
  if (typeof cell === "string") return csvSafeCell(cell);
  if (typeof cell === "number") {
    if (!Number.isFinite(cell)) throw new RangeError("Un número del CSV debe ser finito");
    return String(cell);
  }
  if (typeof cell === "bigint") return cell.toString();
  if (typeof cell === "boolean") return cell ? "true" : "false";
  if (isNumericCell(cell)) {
    if (!/^-?\d+\.\d{2}$/.test(cell.csvNumeric)) throw new RangeError("El importe no es válido");
    return cell.csvNumeric;
  }
  throw new TypeError("La celda no es válida");
}

/** Una fila: las celdas separadas por coma, **sin** el salto de línea final. */
export function csvRow(cells: readonly CsvCell[]): string {
  return cells.map(csvCell).join(",");
}

export interface CsvColumn<T> {
  /** Encabezado fijo del código: igual se neutraliza. */
  readonly header: string;
  readonly cell: (row: T) => CsvCell;
}

/** Encabezado del CSV: una fila, **sin** salto de línea final. */
export function csvHeader<T>(columns: readonly CsvColumn<T>[]): string {
  return csvRow(columns.map((c) => c.header));
}

/** Una fila de datos según las columnas. */
export function csvDataRow<T>(columns: readonly CsvColumn<T>[], row: T): string {
  return csvRow(columns.map((c) => c.cell(row)));
}

/**
 * El CSV completo en memoria (para reportes acotados y para las pruebas): encabezado y filas, cada una terminada en
 * `CRLF`. La API arma el libro diario fila por fila con `csvHeader` y `csvDataRow` para no cargarlo entero.
 */
export function toCsv<T>(
  columns: readonly CsvColumn<T>[],
  rows: readonly T[],
  options: { readonly bom?: boolean } = {},
): string {
  const lines = [csvHeader(columns), ...rows.map((row) => csvDataRow(columns, row))];
  return `${options.bom ? CSV_BOM : ""}${lines.join(CSV_NEWLINE)}${CSV_NEWLINE}`;
}
