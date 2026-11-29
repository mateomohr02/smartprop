import {
  CSV_BOM,
  IMPORT_SHEET_SPECS,
  renderImportTemplateCsv,
  type ImportFormat,
  type ImportSheetSpec,
} from "@smartprop/shared";
import { strToU8, zipSync } from "fflate";

/**
 * Plantilla de importacion descargable (`GET /imports/template`, L20-A). Sale de `IMPORT_TEMPLATE` de `packages/shared` (las mismas
 * hojas y columnas que lee la validacion): el CSV con una seccion por hoja y el `.xlsx` con una hoja por seccion, encabezados en negrita
 * y una fila de ejemplo. Las celdas van como TEXTO (cadenas en linea): el libro no lleva formulas, macros ni vinculos, asi que lo que
 * la persona completa y vuelve a subir cumple las reglas de SEC-31 por construccion.
 */

export interface TemplateFile {
  readonly body: Buffer;
  readonly contentType: string;
  readonly fileName: string;
}

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const escapeXml = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** `A`, `B`... `Z`, `AA`: la columna de un indice desde 0 (la plantilla no pasa de 15 columnas). */
function columnName(index: number): string {
  let n = index + 1;
  let name = "";
  while (n > 0) {
    const rest = (n - 1) % 26;
    name = String.fromCharCode(65 + rest) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

function cell(ref: string, text: string, style: number): string {
  return `<c r="${ref}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`;
}

function sheetXml(spec: ImportSheetSpec): string {
  const columns = spec.columns;
  const widths = columns
    .map((c, i) => {
      const width = Math.min(40, Math.max(14, c.header.length + 4, c.example.length + 2));
      return `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`;
    })
    .join("");
  const header = columns.map((c, i) => cell(`${columnName(i)}1`, c.header, 1)).join("");
  const example = columns
    .map((c, i) => (c.example === "" ? "" : cell(`${columnName(i)}2`, c.example, 0)))
    .join("");
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
    `<cols>${widths}</cols>` +
    `<sheetData><row r="1">${header}</row><row r="2">${example}</row></sheetData>` +
    `</worksheet>`
  );
}

const STYLES_XML =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
  `<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>` +
  `<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>` +
  `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
  `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
  `<cellXfs count="2"><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
  `<xf numFmtId="49" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/></cellXfs>` +
  `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
  `</styleSheet>`;

/** El `.xlsx` de la plantilla (una hoja por seccion de `IMPORT_TEMPLATE`). Determinista: mismo contenido, mismos bytes. */
export function renderImportTemplateXlsx(): Buffer {
  const sheets = IMPORT_SHEET_SPECS;
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
        `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
        sheets
          .map(
            (_, i) =>
              `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
          )
          .join("") +
        `</Types>`,
    ),
    "_rels/.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
        `</Relationships>`,
    ),
    "xl/workbook.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
        `<sheets>${sheets
          .map(
            (spec, i) =>
              `<sheet name="${escapeXml(spec.title)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
          )
          .join("")}</sheets></workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        sheets
          .map(
            (_, i) =>
              `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
          )
          .join("") +
        `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
        `</Relationships>`,
    ),
    "xl/styles.xml": strToU8(STYLES_XML),
  };
  sheets.forEach((spec, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(sheetXml(spec));
  });
  // `mtime` fijo: el mismo contenido da siempre los mismos bytes.
  return Buffer.from(zipSync(files, { level: 6, mtime: new Date(Date.UTC(2026, 0, 1)) }));
}

/** La plantilla en el formato pedido. El CSV lleva BOM para que Excel lea bien los acentos. */
export function renderImportTemplate(format: ImportFormat): TemplateFile {
  if (format === "csv") {
    return {
      body: Buffer.from(CSV_BOM + renderImportTemplateCsv(), "utf8"),
      contentType: "text/csv; charset=utf-8",
      fileName: "plantilla-importacion.csv",
    };
  }
  return {
    body: renderImportTemplateXlsx(),
    contentType: XLSX_TYPE,
    fileName: "plantilla-importacion.xlsx",
  };
}
