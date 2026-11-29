import {
  IMPORT_SHEETS,
  IMPORT_TEMPLATE,
  MAX_IMPORT_ROWS,
  resolveImportSheet,
  type ImportCell,
  type ImportSheet,
} from "@smartprop/shared";
import { XMLParser } from "fast-xml-parser";
import { fileInvalid, fileTooLarge } from "./management-imports.errors.js";
import {
  buildSheet,
  IMPORT_MAX_COLUMNS,
  RowBudget,
  type ImportRawSheet,
  type ParsedImportFile,
} from "./management-imports.parse-sheet.js";
import {
  newZipBudget,
  readZipEntries,
  readZipEntry,
  type ZipBudget,
  type ZipEntry,
} from "./management-imports.zip.js";

/**
 * Lector de `.xlsx` (SEC-31, L20-03). Libreria elegida: `fflate` (solo el inflador crudo, para la lectura acotada de `management-imports.zip.ts`
 * y para escribir la plantilla) y `fast-xml-parser` (XML sin dependencias). NO se usa una libreria de planillas porque evaluan o resuelven
 * mas de lo que hace falta: aca no se evalua NADA. Se leen valores ya guardados en el archivo, y se rechaza el libro entero si:
 *  - alguna celda tiene una formula (`<f>`: normal, compartida o de matriz);
 *  - trae macros (`vbaProject`, hojas de macros, controles ActiveX, objetos incrustados) o libros vinculados (`externalLinks`);
 *  - una hoja no es de la plantilla, esta repetida, o el zip se expande mas de lo permitido (zip bomb);
 *  - el XML trae `DOCTYPE` o entidades propias (expansion de entidades).
 * Las celdas de fecha salen como texto `AAAA-MM-DD`; las de formato porcentaje, como el numero que se ve (0,5 con `%` -> «50»).
 */

const FORBIDDEN_PARTS = [
  /vbaproject/i,
  /^xl\/externallinks\//i,
  /^xl\/macrosheets\//i,
  /^xl\/dialogsheets\//i,
  /^xl\/activex\//i,
  /^xl\/embeddings\//i,
  /^xl\/ctrlprops\//i,
];
const FORBIDDEN_CONTENT_TYPES = /macroenabled|vbaproject|externallink|oleobject|activex/i;
const FORMULA_TAG = /<(?:[A-Za-z0-9_-]+:)?f[\s>/]/;
const DOCTYPE = /<!(?:DOCTYPE|ENTITY)/i;
const ROW_TAG = /<(?:[A-Za-z0-9_-]+:)?row[\s>/]/g;
/** Filas `<row>` que admite una hoja antes de parsearla: mucho mas que las 5.000 de datos, para tolerar filas con solo formato. */
const MAX_ROW_ELEMENTS = 20_000;
/** Etiquetas que se cuentan ANTES de parsear (con o sin prefijo de espacio de nombres): celdas, strings compartidos y strings en linea. */
const COUNTED_TAG = /<(?:[A-Za-z0-9_-]+:)?(c|si|is|xf)[\s>/]/g;

/** Columnas de la hoja mas ancha de la plantilla (19 hoy): el ancho de una fila con datos reales. */
const TEMPLATE_MAX_COLUMNS = Math.max(
  ...IMPORT_SHEETS.map((sheet) => IMPORT_TEMPLATE[sheet].columns.length),
);
/**
 * Tope de celdas `<c>` de TODO el libro (se acumula entre hojas). La planilla legitima mas grande son `MAX_IMPORT_ROWS` filas de datos
 * (el tope es del libro entero, no por hoja) por las columnas de la hoja mas ancha; se suman 100 filas de titulo, notas y encabezados y
 * 5 columnas de holgura para celdas vacias con formato. Hoy: 5.100 x 24 = 122.400 celdas (~150 ms de parseo; con el tope viejo, de
 * 20.000 filas x 60 columnas, una hoja hostil de `<c/>` repetidos tardaba segundos).
 */
export const MAX_CELL_ELEMENTS = (MAX_IMPORT_ROWS + 100) * (TEMPLATE_MAX_COLUMNS + 5);
/**
 * Tope de strings compartidos (`<si>`). Cada celda de texto apunta a uno, asi que el maximo con sentido es el de celdas; cada uno puede
 * estar repetido, pero Excel los deduplica, de modo que es una cota holgada.
 */
export const MAX_SHARED_STRINGS = (MAX_IMPORT_ROWS + 100) * TEMPLATE_MAX_COLUMNS;
/**
 * Tope de etiquetas de CUALQUIER nombre en una parte (hoja, strings, estilos): corta una hoja de etiquetas desconocidas repetidas,
 * que el conteo por nombre no ve. La planilla legitima mas grande tiene ~200.000 (una `<c>` y una `<v>` por celda) o ~300.000 con
 * strings en linea (`<c>`, `<is>`, `<t>`).
 */
const MAX_XML_TAGS = 400_000;
/** Tope de formatos de celda (`<xf>`): Excel admite 64.000 y una plantilla usa decenas. */
const MAX_STYLE_XFS = 4_096;

/** Cuenta las etiquetas `c`, `si`, `is` y `xf` del texto de una parte y corta (413) en cuanto alguna pasa su tope. */
function assertElementCounts(
  text: string,
  limits: { c?: number; si?: number; is?: number; xf?: number },
): { c: number; is: number } {
  let tags = 0;
  for (let at = text.indexOf("<"); at >= 0; at = text.indexOf("<", at + 1)) {
    tags += 1;
    if (tags > MAX_XML_TAGS) throw fileTooLarge();
  }
  const counts = { c: 0, si: 0, is: 0, xf: 0 };
  for (const match of text.matchAll(COUNTED_TAG)) {
    const tag = match[1] as keyof typeof counts;
    counts[tag] += 1;
    const limit = limits[tag];
    if (limit !== undefined && counts[tag] > limit) throw fileTooLarge();
  }
  return counts;
}

const ARRAY_TAGS = new Set(["sheet", "Relationship", "si", "r", "row", "c", "xf", "numFmt"]);

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
  removeNSPrefix: true,
  ignoreDeclaration: true,
  ignorePiTags: true,
  processEntities: true,
  htmlEntities: false,
  isArray: (name) => ARRAY_TAGS.has(name),
});

type XmlNode = Record<string, unknown>;

const decode = (bytes: Uint8Array): string => new TextDecoder("utf-8").decode(bytes);

function xml(bytes: Uint8Array, text: string = decode(bytes)): XmlNode {
  if (DOCTYPE.test(text)) throw fileInvalid("El archivo no es un libro de Excel válido");
  try {
    return parser.parse(text) as XmlNode;
  } catch {
    throw fileInvalid("El archivo no es un libro de Excel válido");
  }
}

const asArray = <T>(value: unknown): T[] =>
  value === undefined || value === null ? [] : Array.isArray(value) ? (value as T[]) : [value as T];

function child(node: unknown, name: string): XmlNode | undefined {
  if (typeof node !== "object" || node === null) return undefined;
  const value = (node as XmlNode)[name];
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as XmlNode)
    : undefined;
}

const attr = (node: unknown, name: string): string | undefined => {
  if (typeof node !== "object" || node === null) return undefined;
  const value = (node as XmlNode)[`@_${name}`];
  return typeof value === "string" ? value : undefined;
};

/** El texto de un nodo `<t>` (con o sin atributos como `xml:space`). */
function textOf(node: unknown): string {
  if (typeof node === "string") return node;
  if (typeof node === "object" && node !== null) {
    const text = (node as XmlNode)["#text"];
    return typeof text === "string" ? text : "";
  }
  return "";
}

/** Un `<si>` o `<is>`: su `<t>` directo o los `<t>` de sus tramos de formato (`<r>`); se ignoran los fonticos (`<rPh>`). */
function richText(node: unknown): string {
  if (typeof node !== "object" || node === null) return textOf(node);
  const n = node as XmlNode;
  if (n.t !== undefined && n.r === undefined) return textOf(n.t);
  const runs = asArray<XmlNode>(n.r).map((run) => textOf(run.t));
  return n.t !== undefined ? textOf(n.t) + runs.join("") : runs.join("");
}

// ---------------------------------------------------------------------------------------------------------------------
// Estilos: que celdas son fechas o porcentajes
// ---------------------------------------------------------------------------------------------------------------------

const BUILTIN_DATE_FORMATS = new Set([
  14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51,
  52, 53, 54, 55, 56, 57, 58,
]);
const BUILTIN_PERCENT_FORMATS = new Set([9, 10]);

function formatKind(code: string): "date" | "percent" | "other" {
  const stripped = code
    .replace(/"[^"]*"/g, "")
    .replace(/\\./g, "")
    .replace(/\[(?![hms]+\])[^\]]*\]/gi, "");
  if (stripped.includes("%")) return "percent";
  return /[dmyhs]/i.test(stripped) ? "date" : "other";
}

interface StyleKinds {
  readonly byStyle: readonly ("date" | "percent" | "other")[];
}

function readStyles(bytes: Uint8Array | null): StyleKinds {
  if (bytes === null) return { byStyle: [] };
  const text = decode(bytes);
  assertElementCounts(text, { xf: MAX_STYLE_XFS });
  const sheet = child(xml(bytes, text), "styleSheet");
  const custom = new Map<number, string>();
  for (const fmt of asArray<XmlNode>(child(sheet, "numFmts")?.numFmt)) {
    const id = Number(attr(fmt, "numFmtId"));
    const code = attr(fmt, "formatCode");
    if (Number.isInteger(id) && code !== undefined) custom.set(id, code);
  }
  const byStyle = asArray<XmlNode>(child(sheet, "cellXfs")?.xf).map((xf) => {
    const id = Number(attr(xf, "numFmtId") ?? 0);
    const code = custom.get(id);
    if (code !== undefined) return formatKind(code);
    if (BUILTIN_DATE_FORMATS.has(id)) return "date" as const;
    if (BUILTIN_PERCENT_FORMATS.has(id)) return "percent" as const;
    return "other" as const;
  });
  return { byStyle };
}

// ---------------------------------------------------------------------------------------------------------------------
// Valores de celda
// ---------------------------------------------------------------------------------------------------------------------

const INVALID_CELL = "#ERROR";
const DECIMAL = /^-?\d+(?:\.\d+)?$/;

/** Numero de serie de una planilla -> `AAAA-MM-DD` (solo la parte de fecha), o `null` si no es una fecha razonable. */
export function excelSerialToDay(serial: number, date1904: boolean): string | null {
  if (!Number.isFinite(serial)) return null;
  const whole = Math.floor(serial);
  if (!date1904 && whole < 61) return null; // antes de marzo de 1900 Excel cuenta un 29 de febrero que no existe
  const days = date1904 ? whole - 24107 : whole - 25569;
  const date = new Date(days * 86_400_000);
  const year = date.getUTCFullYear();
  if (Number.isNaN(year) || year < 1900 || year > 2200) return null;
  return date.toISOString().slice(0, 10);
}

/** `0.5` -> `50`, `0.001` -> `0.1`: corre dos lugares el punto decimal sin pasar por un `float`. `null` si no es un decimal simple. */
export function shiftDecimalTwo(value: string): string | null {
  if (!DECIMAL.test(value)) return null;
  const negative = value.startsWith("-");
  const [whole = "0", fraction = ""] = (negative ? value.slice(1) : value).split(".");
  const digits = `${whole}${fraction.padEnd(2, "0")}`;
  const point = whole.length + 2;
  let intPart = digits.slice(0, point).replace(/^0+(?=\d)/, "");
  let decimals = digits.slice(point).replace(/0+$/, "");
  if (intPart === "") intPart = "0";
  if (decimals !== "") decimals = `.${decimals}`;
  return `${negative ? "-" : ""}${intPart}${decimals}`;
}

function cellValue(
  cell: XmlNode,
  shared: readonly string[],
  styles: StyleKinds,
  date1904: boolean,
): ImportCell {
  const type = attr(cell, "t");
  if (type === "inlineStr") return richText(cell.is);
  const raw = cell.v;
  const value = typeof raw === "string" ? raw : textOf(raw);
  if (raw === undefined || value === "") return null;
  if (type === "s") {
    const index = Number(value);
    return Number.isInteger(index) && index >= 0 && index < shared.length
      ? (shared[index] ?? null)
      : INVALID_CELL;
  }
  if (type === "str" || type === "d") return value;
  if (type === "b") return value === "1" ? "true" : "false";
  if (type === "e") return INVALID_CELL;
  // Numero.
  const styleIndex = Number(attr(cell, "s") ?? 0);
  const kind = styles.byStyle[styleIndex] ?? "other";
  if (kind === "date") return excelSerialToDay(Number(value), date1904) ?? INVALID_CELL;
  if (kind === "percent") return shiftDecimalTwo(value) ?? INVALID_CELL;
  return value;
}

/** `B7` -> 1 (indice de columna desde 0), o `-1`. */
function columnIndexOf(ref: string | undefined): number {
  if (ref === undefined) return -1;
  const match = /^([A-Z]{1,3})\d+$/.exec(ref);
  if (!match) return -1;
  let index = 0;
  for (const ch of match[1]!) index = index * 26 + (ch.charCodeAt(0) - 64);
  return index - 1;
}

/** Celdas que le quedan al libro (se descuentan hoja a hoja). */
interface CellBudget {
  remaining: number;
}

function readSheetGrid(
  bytes: Uint8Array,
  shared: readonly string[],
  styles: StyleKinds,
  date1904: boolean,
  title: string,
  cells: CellBudget,
): ImportCell[][] {
  const text = decode(bytes);
  if (FORMULA_TAG.test(text)) {
    throw fileInvalid("El libro tiene fórmulas: pegá los valores y volvé a subirlo", title);
  }
  let rowElements = 0;
  for (const _ of text.matchAll(ROW_TAG)) {
    rowElements += 1;
    if (rowElements > MAX_ROW_ELEMENTS) throw fileTooLarge();
  }
  // Se cuentan celdas y strings en linea ANTES de parsear: el parser arma un objeto por etiqueta y una hoja de `<c/>` repetidos
  // ocupa cientos de MB. El presupuesto de celdas es del libro entero.
  const counted = assertElementCounts(text, { c: cells.remaining, is: cells.remaining });
  cells.remaining -= counted.c;
  const sheetData = child(child(xml(bytes, text), "worksheet"), "sheetData");
  const grid: ImportCell[][] = [];
  for (const row of asArray<XmlNode>(sheetData?.row)) {
    const cells: ImportCell[] = [];
    let next = 0;
    for (const cell of asArray<XmlNode>(row.c)) {
      const at = columnIndexOf(attr(cell, "r"));
      const index = at >= 0 ? at : next;
      if (index >= IMPORT_MAX_COLUMNS) {
        // Mas alla del ancho de la plantilla solo se tolera una celda vacia.
        const value = cellValue(cell, shared, styles, date1904);
        if (value !== null && String(value).trim() !== "") {
          throw fileInvalid("La hoja tiene demasiadas columnas", title);
        }
        continue;
      }
      cells[index] = cellValue(cell, shared, styles, date1904);
      next = index + 1;
    }
    for (let i = 0; i < cells.length; i++) if (cells[i] === undefined) cells[i] = null;
    grid.push(cells);
  }
  return grid;
}

// ---------------------------------------------------------------------------------------------------------------------
// Libro
// ---------------------------------------------------------------------------------------------------------------------

function normalizePartName(base: string, target: string): string {
  const path = target.startsWith("/") ? target.slice(1) : `${base}${target}`;
  const out: string[] = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return out.join("/").toLowerCase();
}

export function parseXlsxImport(bytes: Uint8Array): ParsedImportFile {
  const entries = readZipEntries(bytes);
  const byName = new Map<string, ZipEntry>();
  for (const entry of entries) {
    if (FORBIDDEN_PARTS.some((pattern) => pattern.test(entry.name))) {
      throw fileInvalid("El libro tiene macros, controles o vínculos externos");
    }
    byName.set(entry.name.toLowerCase(), entry);
  }
  const budget: ZipBudget = newZipBudget();
  const read = (name: string): Uint8Array | null => {
    const entry = byName.get(name.toLowerCase());
    return entry === undefined ? null : readZipEntry(bytes, entry, budget);
  };

  const contentTypes = read("[Content_Types].xml");
  if (contentTypes === null) throw fileInvalid("El archivo no es un libro de Excel válido");
  if (FORBIDDEN_CONTENT_TYPES.test(decode(contentTypes))) {
    throw fileInvalid("El libro tiene macros, controles o vínculos externos");
  }
  const workbookBytes = read("xl/workbook.xml");
  if (workbookBytes === null) throw fileInvalid("El archivo no es un libro de Excel válido");
  const workbook = child(xml(workbookBytes), "workbook");
  if (workbook === undefined) throw fileInvalid("El archivo no es un libro de Excel válido");
  if (workbook.externalReferences !== undefined) {
    throw fileInvalid("El libro tiene vínculos a otros libros");
  }
  const date1904 = ["1", "true"].includes(attr(child(workbook, "workbookPr"), "date1904") ?? "");

  const relsBytes = read("xl/_rels/workbook.xml.rels");
  if (relsBytes === null) throw fileInvalid("El archivo no es un libro de Excel válido");
  const targets = new Map<string, string>();
  for (const rel of asArray<XmlNode>(child(xml(relsBytes), "Relationships")?.Relationship)) {
    const id = attr(rel, "Id");
    const target = attr(rel, "Target");
    if (attr(rel, "TargetMode")?.toLowerCase() === "external") {
      throw fileInvalid("El libro tiene vínculos externos");
    }
    if (id !== undefined && target !== undefined) targets.set(id, normalizePartName("xl/", target));
  }

  const sharedBytes = read("xl/sharedStrings.xml");
  let shared: string[] = [];
  if (sharedBytes) {
    const text = decode(sharedBytes);
    assertElementCounts(text, { si: MAX_SHARED_STRINGS });
    shared = asArray<XmlNode>(child(xml(sharedBytes, text), "sst")?.si).map((si) => richText(si));
  }
  const styles = readStyles(read("xl/styles.xml"));

  const sheetNodes = asArray<XmlNode>(child(workbook, "sheets")?.sheet);
  if (sheetNodes.length === 0) throw fileInvalid("El libro no tiene hojas");
  const budgetRows = new RowBudget();
  const cellBudget: CellBudget = { remaining: MAX_CELL_ELEMENTS };
  const found = new Map<ImportSheet, ImportRawSheet>();
  for (const node of sheetNodes) {
    const sheet = resolveImportSheet(attr(node, "name"));
    if (sheet === null) throw fileInvalid("Hay una hoja que no es de la plantilla");
    if (found.has(sheet)) throw fileInvalid("Una hoja aparece más de una vez");
    const part = targets.get(attr(node, "id") ?? "");
    const sheetBytes = part === undefined ? null : read(part);
    if (sheetBytes === null) throw fileInvalid("El libro está incompleto");
    const title = IMPORT_TEMPLATE[sheet].title;
    const grid = readSheetGrid(sheetBytes, shared, styles, date1904, title, cellBudget);
    const built = buildSheet(sheet, grid, budgetRows);
    found.set(sheet, built ?? { sheet, rows: [] });
  }
  const sheets = [...found.values()]
    .filter((s) => s.rows.length > 0)
    .sort((a, b) => IMPORT_SHEETS.indexOf(a.sheet) - IMPORT_SHEETS.indexOf(b.sheet));
  return { format: "xlsx", sheets, rowsTotal: budgetRows.total };
}
