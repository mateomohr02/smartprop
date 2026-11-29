import {
  IMPORT_CSV_SHEET_MARKER,
  IMPORT_SHEET_SPECS,
  MAX_IMPORT_ROWS,
  detectImportFormat,
  isImportBlank,
  isImportFileSizeValid,
  resolveImportSheet,
  type ImportSheet,
} from "@smartprop/shared";
import { fileInvalid, fileTooLarge } from "./management-imports.errors.js";
import {
  RowBudget,
  buildSheet,
  type ImportRawSheet,
  type ParsedImportFile,
} from "./management-imports.parse-sheet.js";
import { parseXlsxImport } from "./management-imports.parse-xlsx.js";

/**
 * Lectura de la planilla (L20, O-69): CSV (un archivo con una seccion por hoja) o `.xlsx`. Todo en memoria, sin escribir a disco. Lo
 * que sale son las celdas de cada hoja por CLAVE de columna de la plantilla (`Record<key, celda>`), sin validar: la validacion de cada
 * fila es de `validateImportRow`. Nada de lo que trae el archivo se interpreta como codigo: un `=`, `+`, `-` o `@` inicial es texto
 * (L20-18) y un `.xlsx` con formulas, macros o vinculos externos se rechaza entero (SEC-31).
 */

// ---------------------------------------------------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Lee un CSV (RFC 4180): comillas dobles, `""` como comilla, saltos de linea dentro de un campo entre comillas. El separador es la
 * coma de la plantilla o el punto y coma (el que escribe Excel con configuracion regional de la Argentina): se decide por el primer
 * registro, que es la marca `#hoja`. Devuelve los registros como arreglos de texto.
 */
export function readCsvRecords(text: string): string[][] {
  const first = text.indexOf(IMPORT_CSV_SHEET_MARKER);
  let delimiter = ",";
  if (first === 0) {
    const after = text.charAt(IMPORT_CSV_SHEET_MARKER.length);
    if (after === ";" || after === ",") delimiter = after;
  }
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let quoted = false;
  let fieldStarted = false;
  const endField = (): void => {
    record.push(field);
    field = "";
    fieldStarted = false;
  };
  const endRecord = (): void => {
    endField();
    records.push(record);
    record = [];
  };
  const length = text.length;
  for (let i = 0; i < length; i++) {
    const ch = text.charAt(i);
    if (quoted) {
      if (ch === '"') {
        if (text.charAt(i + 1) === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && !fieldStarted) {
      quoted = true;
      fieldStarted = true;
    } else if (ch === delimiter) {
      endField();
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text.charAt(i + 1) === "\n") i += 1;
      endRecord();
      if (records.length > MAX_IMPORT_ROWS * 2 + IMPORT_SHEET_SPECS.length * 4)
        throw fileTooLarge();
    } else {
      field += ch;
      fieldStarted = true;
    }
  }
  if (quoted) throw fileInvalid("El CSV tiene un texto entre comillas sin cerrar");
  if (fieldStarted || field !== "" || record.length > 0) endRecord();
  return records;
}

function parseCsv(bytes: Uint8Array): ParsedImportFile {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw fileInvalid("El CSV debe estar guardado en UTF-8");
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (text.includes("\u0000")) throw fileInvalid("El archivo no es un CSV");

  const records = readCsvRecords(text);
  const budget = new RowBudget();
  const sections = new Map<ImportSheet, string[][]>();
  let current: string[][] | null = null;
  for (const record of records) {
    const marker = record[0]?.trim().toLowerCase();
    if (marker === IMPORT_CSV_SHEET_MARKER) {
      const sheet = resolveImportSheet(record[1] ?? "");
      if (sheet === null) throw fileInvalid("Hay una hoja que no es de la plantilla");
      if (sections.has(sheet)) throw fileInvalid("Una hoja aparece más de una vez");
      current = [];
      sections.set(sheet, current);
      continue;
    }
    if (current === null) {
      // Antes de la primera marca solo se admiten registros vacios.
      if (record.every(isImportBlank)) continue;
      throw fileInvalid(`El CSV debe empezar con la línea ${IMPORT_CSV_SHEET_MARKER},<hoja>`);
    }
    current.push(record);
  }
  const sheets: ImportRawSheet[] = [];
  for (const spec of IMPORT_SHEET_SPECS) {
    const grid = sections.get(spec.sheet);
    if (!grid) continue;
    const built = buildSheet(spec.sheet, grid, budget);
    if (built) sheets.push(built);
  }
  return { format: "csv", sheets, rowsTotal: budget.total };
}

// ---------------------------------------------------------------------------------------------------------------------
// Entrada
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Lee el archivo subido. El formato se decide por los primeros bytes, no por la extension ni por lo que declara el cliente. Lanza
 * `ImportFileError` (`too_large` para tamano y filas; `invalid` para el resto). Un archivo sin ninguna fila de datos es invalido.
 */
export function parseImportFile(bytes: Uint8Array): ParsedImportFile {
  if (!isImportFileSizeValid(bytes.length)) {
    throw bytes.length === 0 ? fileInvalid("El archivo está vacío") : fileTooLarge();
  }
  const format = detectImportFormat(bytes);
  if (format === null) throw fileInvalid("El formato no es compatible: subí un CSV o un .xlsx");
  const parsed = format === "xlsx" ? parseXlsxImport(bytes) : parseCsv(bytes);
  if (parsed.rowsTotal === 0) throw fileInvalid("El archivo no tiene filas de datos");
  return parsed;
}
