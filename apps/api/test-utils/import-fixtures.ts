import {
  IMPORT_SHEETS,
  IMPORT_TEMPLATE,
  importExampleRow,
  type ImportSheet,
} from "@smartprop/shared";
import { strToU8, zipSync } from "fflate";

/**
 * Archivos de importacion para las pruebas (GM6-03): CSV con una seccion por hoja, `.xlsx` armados a mano (con o sin formulas,
 * macros, vinculos o zips que mienten) y las filas de ejemplo de la plantilla, que son validas todas juntas. Solo datos ficticios.
 */

export type SheetRows = Partial<Record<ImportSheet, Record<string, string>[]>>;

/** Las filas de ejemplo de la plantilla de cada hoja: una importacion completa y valida (contra un catalogo con «departamento»). */
export function exampleRows(): Record<ImportSheet, Record<string, string>[]> {
  return Object.fromEntries(
    IMPORT_SHEETS.map((sheet) => [sheet, [importExampleRow(sheet)]]),
  ) as Record<ImportSheet, Record<string, string>[]>;
}

const csvField = (value: string, delimiter: string): string =>
  /["\r\n]/.test(value) || value.includes(delimiter) ? `"${value.replace(/"/g, '""')}"` : value;

/**
 * Un CSV con una seccion por hoja (`#hoja,<nombre>`), todas las columnas de la plantilla en su orden. `delimiter` y `eol` permiten
 * escribirlo como lo haria Excel con configuracion regional de la Argentina (`;`).
 */
export function buildCsv(
  rows: SheetRows,
  options: { delimiter?: string; eol?: string; bom?: boolean } = {},
): Buffer {
  const delimiter = options.delimiter ?? ",";
  const eol = options.eol ?? "\r\n";
  const lines: string[] = [];
  for (const sheet of IMPORT_SHEETS) {
    const data = rows[sheet];
    if (!data) continue;
    const spec = IMPORT_TEMPLATE[sheet];
    if (lines.length > 0) lines.push("");
    lines.push(["#hoja", spec.title].map((c) => csvField(c, delimiter)).join(delimiter));
    lines.push(spec.columns.map((c) => csvField(c.header, delimiter)).join(delimiter));
    for (const row of data) {
      lines.push(spec.columns.map((c) => csvField(row[c.key] ?? "", delimiter)).join(delimiter));
    }
  }
  return Buffer.from((options.bom ? "﻿" : "") + lines.join(eol) + eol, "utf8");
}

/** Un CSV ya escrito a mano (para casos que `buildCsv` no puede armar: encabezados raros, filas largas). */
export const rawCsv = (text: string): Buffer => Buffer.from(text, "utf8");

// ---------------------------------------------------------------------------------------------------------------------
// XLSX
// ---------------------------------------------------------------------------------------------------------------------

export type XlsxCell =
  | string
  | null
  | { num: string; style?: number }
  | { shared: number }
  | { formula: string; value?: string }
  | { error: string };

export interface XlsxSheet {
  name: string;
  rows?: XlsxCell[][];
  /** XML completo de la hoja (pisa `rows`): para formulas «escondidas», filas sueltas o sin `sheetData`. */
  xml?: string;
}

export interface XlsxOptions {
  /** Partes extra del zip (macros, vinculos, objetos incrustados...). */
  parts?: Record<string, string | Uint8Array>;
  /** Dentro de `<workbook>`, despues de `<sheets>` (p. ej. `<externalReferences>`). */
  workbookExtra?: string;
  contentTypesExtra?: string;
  sharedStrings?: string[];
  stylesXml?: string;
  date1904?: boolean;
  /** Atributo extra de cada `<Relationship>` de las hojas (p. ej. `TargetMode="External"`). */
  sheetRelExtra?: string;
}

/** Estilos de prueba: 0 general, 1 fecha (14), 2 porcentaje (10), 3 fecha propia `yyyy-mm-dd`, 4 texto. */
export const TEST_STYLES_XML =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
  `<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/></numFmts>` +
  `<cellXfs count="5"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="10"/><xf numFmtId="164"/><xf numFmtId="49"/></cellXfs>` +
  `</styleSheet>`;

const escapeXml = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function colName(index: number): string {
  let n = index + 1;
  let name = "";
  while (n > 0) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

function cellXml(cell: XlsxCell, ref: string): string {
  if (cell === null) return "";
  if (typeof cell === "string") {
    return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(cell)}</t></is></c>`;
  }
  if ("num" in cell) {
    return `<c r="${ref}"${cell.style ? ` s="${cell.style}"` : ""}><v>${cell.num}</v></c>`;
  }
  if ("shared" in cell) return `<c r="${ref}" t="s"><v>${cell.shared}</v></c>`;
  if ("formula" in cell) {
    return `<c r="${ref}"><f>${escapeXml(cell.formula)}</f><v>${cell.value ?? "0"}</v></c>`;
  }
  return `<c r="${ref}" t="e"><v>${escapeXml(cell.error)}</v></c>`;
}

export function worksheetXml(rows: XlsxCell[][]): string {
  const body = rows
    .map(
      (cells, r) =>
        `<row r="${r + 1}">${cells.map((cell, c) => cellXml(cell, `${colName(c)}${r + 1}`)).join("")}</row>`,
    )
    .join("");
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`
  );
}

/** Filas de una hoja de la plantilla como celdas de texto: encabezados + una fila por cada objeto (columnas en el orden de la plantilla). */
export function sheetCells(sheet: ImportSheet, data: Record<string, string>[]): XlsxCell[][] {
  const spec = IMPORT_TEMPLATE[sheet];
  return [
    spec.columns.map((c) => c.header),
    ...data.map((row) => spec.columns.map((c) => (row[c.key] === undefined ? null : row[c.key]!))),
  ];
}

/** Un `.xlsx` valido (zip con las partes minimas) con las hojas dadas. */
export function buildXlsx(sheets: XlsxSheet[], options: XlsxOptions = {}): Buffer {
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
        (options.contentTypesExtra ?? "") +
        `</Types>`,
    ),
    "_rels/.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ),
    "xl/workbook.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
        (options.date1904 ? `<workbookPr date1904="1"/>` : "") +
        `<sheets>${sheets
          .map(
            (s, i) => `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
          )
          .join("")}</sheets>${options.workbookExtra ?? ""}</workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        sheets
          .map(
            (_, i) =>
              `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"${options.sheetRelExtra ?? ""}/>`,
          )
          .join("") +
        `</Relationships>`,
    ),
  };
  sheets.forEach((s, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(s.xml ?? worksheetXml(s.rows ?? []));
  });
  if (options.sharedStrings) {
    files["xl/sharedStrings.xml"] = strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${options.sharedStrings
          .map((t) => `<si><t>${escapeXml(t)}</t></si>`)
          .join("")}</sst>`,
    );
  }
  if (options.stylesXml) files["xl/styles.xml"] = strToU8(options.stylesXml);
  for (const [name, data] of Object.entries(options.parts ?? {})) {
    files[name] = typeof data === "string" ? strToU8(data) : data;
  }
  return Buffer.from(zipSync(files, { level: 6 }));
}

/** Un `.xlsx` con las hojas de la plantilla en el formato `SheetRows`. */
export function buildXlsxFromRows(rows: SheetRows, options: XlsxOptions = {}): Buffer {
  return buildXlsx(
    IMPORT_SHEETS.filter((sheet) => rows[sheet]).map((sheet) => ({
      name: IMPORT_TEMPLATE[sheet].title,
      rows: sheetCells(sheet, rows[sheet]!),
    })),
    options,
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Zips que mienten
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Cambia el tamano descomprimido que DECLARA una parte (en su registro del directorio central y en su cabecera local) sin tocar los
 * datos: el archivo «miente» sobre lo que se expande. Devuelve una copia.
 */
export function patchDeclaredSize(zip: Buffer, partName: string, declared: number): Buffer {
  const copy = Buffer.from(zip);
  let patched = 0;
  for (let i = 0; i + 46 <= copy.length; i++) {
    if (copy.readUInt32LE(i) !== 0x02014b50) continue;
    const nameLength = copy.readUInt16LE(i + 28);
    if (copy.toString("utf8", i + 46, i + 46 + nameLength) !== partName) continue;
    copy.writeUInt32LE(declared, i + 24);
    const local = copy.readUInt32LE(i + 42);
    copy.writeUInt32LE(declared, local + 22);
    patched += 1;
  }
  if (patched === 0) throw new Error(`parte no encontrada: ${partName}`);
  return copy;
}

/** Cambia el CRC-32 declarado de una parte (los datos quedan igual). */
export function patchDeclaredCrc(zip: Buffer, partName: string, crc: number): Buffer {
  const copy = Buffer.from(zip);
  for (let i = 0; i + 46 <= copy.length; i++) {
    if (copy.readUInt32LE(i) !== 0x02014b50) continue;
    const nameLength = copy.readUInt16LE(i + 28);
    if (copy.toString("utf8", i + 46, i + 46 + nameLength) !== partName) continue;
    copy.writeUInt32LE(crc >>> 0, i + 16);
    return copy;
  }
  throw new Error(`parte no encontrada: ${partName}`);
}

/** Marca una parte como cifrada (bit 0 de los flags del directorio central). */
export function patchEncrypted(zip: Buffer, partName: string): Buffer {
  const copy = Buffer.from(zip);
  for (let i = 0; i + 46 <= copy.length; i++) {
    if (copy.readUInt32LE(i) !== 0x02014b50) continue;
    const nameLength = copy.readUInt16LE(i + 28);
    if (copy.toString("utf8", i + 46, i + 46 + nameLength) !== partName) continue;
    copy.writeUInt16LE(copy.readUInt16LE(i + 8) | 1, i + 8);
    return copy;
  }
  throw new Error(`parte no encontrada: ${partName}`);
}
