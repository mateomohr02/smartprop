import {
  IMPORT_TEMPLATE,
  MAX_IMPORT_ROWS,
  isBlankImportRow,
  isImportBlank,
  matchImportHeaders,
  type ImportCell,
  type ImportFormat,
  type ImportSheet,
} from "@smartprop/shared";
import type { ErrorDetail } from "../../shared/errors/AppError.js";
import { ImportFileError, fileInvalid, fileTooLarge } from "./management-imports.errors.js";

/**
 * Armado de una hoja a partir de sus filas crudas (CSV o `.xlsx`): cruza el encabezado con la plantilla (L20-02) y cuenta las filas
 * contra el tope de 5.000 (L20-01).
 */

/** Las celdas de una fila, por clave de columna; una columna opcional que el archivo no trae no figura. */
export type ImportRawRow = Record<string, ImportCell>;

export interface ImportRawSheet {
  readonly sheet: ImportSheet;
  readonly rows: ImportRawRow[];
}

export interface ParsedImportFile {
  readonly format: ImportFormat;
  /** Solo las hojas que el archivo trae con al menos un encabezado, en el orden de aplicacion. */
  readonly sheets: ImportRawSheet[];
  /** Filas de datos de todo el archivo (sin los encabezados ni las filas vacias). */
  readonly rowsTotal: number;
}

/** Tope de columnas de una fila (la hoja mas ancha de la plantilla tiene 15): defensa ante una fila absurda. */
export const IMPORT_MAX_COLUMNS = 60;

/** Acumula las filas de todas las hojas contra el tope de `MAX_IMPORT_ROWS` (413 al pasarse). */
export class RowBudget {
  private count = 0;
  add(): void {
    this.count += 1;
    if (this.count > MAX_IMPORT_ROWS) throw fileTooLarge();
  }
  get total(): number {
    return this.count;
  }
}

/**
 * Cruza el encabezado de una hoja con la plantilla y arma sus filas. `grid` son las filas crudas (la primera NO vacia es el
 * encabezado). Una fila con mas celdas con valor que columnas de encabezado se rechaza: casi siempre es una coma sin entrecomillar que
 * corrio todos los datos una columna.
 */
export function buildSheet(
  sheet: ImportSheet,
  grid: Iterable<readonly ImportCell[]>,
  budget: RowBudget,
): ImportRawSheet | null {
  const title = IMPORT_TEMPLATE[sheet].title;
  let headers: string[] | null = null;
  let columnIndex: Readonly<Record<string, number>> = {};
  const rows: ImportRawRow[] = [];
  for (const cells of grid) {
    if (headers === null) {
      if (cells.every(isImportBlank)) continue;
      let last = cells.length;
      while (last > 0 && isImportBlank(cells[last - 1])) last -= 1;
      headers = cells.slice(0, last).map((c) => (typeof c === "string" ? c : String(c ?? "")));
      if (headers.length > IMPORT_MAX_COLUMNS) {
        throw fileInvalid("La hoja tiene demasiadas columnas", title);
      }
      const match = matchImportHeaders(sheet, headers);
      if (!match.ok) {
        const details: ErrorDetail[] = [];
        if (match.missing.length > 0) {
          details.push({
            field: title,
            message: `Faltan las columnas: ${match.missing.join(", ")}`,
          });
        }
        if (match.unknown.length > 0) {
          details.push({
            field: title,
            message: `Hay ${match.unknown.length} columna(s) que no son de la plantilla`,
          });
        }
        if (match.duplicated.length > 0) {
          details.push({
            field: title,
            message: `Columnas repetidas: ${match.duplicated.join(", ")}`,
          });
        }
        throw new ImportFileError("invalid", details);
      }
      columnIndex = match.columnIndex;
      continue;
    }
    const raw: ImportRawRow = {};
    for (const [key, index] of Object.entries(columnIndex)) {
      const cell = cells[index];
      if (cell !== undefined && cell !== null && !isImportBlank(cell)) raw[key] = cell;
    }
    if (
      cells.length > headers.length &&
      cells.slice(headers.length).some((c) => !isImportBlank(c))
    ) {
      throw fileInvalid("Una fila tiene más celdas que columnas", title);
    }
    if (isBlankImportRow(raw)) continue;
    budget.add();
    rows.push(raw);
  }
  return headers === null ? null : { sheet, rows };
}
