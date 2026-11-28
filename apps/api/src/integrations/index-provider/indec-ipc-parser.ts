import type { IndexObservation } from "@smartprop/shared";
import { isMissingCell, parseDecimalE6, stripBom } from "./decimal.js";
import { normalizeDate } from "./dates.js";
import { IndexProviderError } from "./index-provider.js";

/**
 * Parser del IPC del INDEC (UN solo archivo por fuente, D47.4). Formato que se espera: el CSV de la API de Series de Tiempo de
 * datos.gob.ar para el nivel general del IPC nacional (`ids=148.3_INIVELNAL_DICI_M_26&format=csv`, base dic-2016 = 100):
 *
 *   indice_tiempo,ipc_nivel_general_nacional
 *   2024-01-01,3533.19
 *   2024-02-01,3926.27
 *
 * La primera columna es la fecha del periodo (dia 1 del mes) y la segunda el nivel. Se tolera BOM, CRLF, delimitador `;`,
 * campos entre comillas, coma decimal, `YYYY-MM` y `DD/MM/YYYY`, filas vacias y celdas «sin dato» (`""`, `-`, `s/d`, `///`), que
 * se OMITEN (el mes aun no se publico). Se prefirio el CSV de la serie sobre las planillas `.xls` del INDEC: no exige una
 * dependencia de planillas y el formato es estable. Si hay mas de dos columnas hace falta `valueColumn` (nunca se adivina cual
 * es el nivel general). Un cuerpo que no se entiende (HTML, `.xls`, encabezado ausente, fecha o valor invalido, una fecha que no es
 * el dia 1, dos valores distintos para un mes) es `invalid_response`: no se guarda un parcial.
 * HAY QUE CONFIRMAR CONTRA LA FUENTE REAL: el id de la serie, el nombre de las columnas y que el nivel de cada mes figure en su dia 1.
 */
export interface ParseIpcOptions {
  /** Nombre de la columna del nivel (normalizado en minusculas). Obligatorio si el CSV trae mas de dos columnas. */
  valueColumn?: string;
}

function invalid(message: string): IndexProviderError {
  return new IndexProviderError("invalid_response", message);
}

/** CSV minimo (RFC 4180): comillas dobles con `""` escapada, saltos de linea dentro de comillas. */
export function parseCsvRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let touched = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"') {
      quoted = true;
      touched = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = "";
      touched = true;
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      if (touched || cell !== "") {
        row.push(cell);
        rows.push(row);
      }
      row = [];
      cell = "";
      touched = false;
    } else cell += ch;
  }
  if (quoted) throw invalid("el CSV del INDEC tiene comillas sin cerrar");
  if (touched || cell !== "") {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export function parseIndecIpc(text: string, options: ParseIpcOptions = {}): IndexObservation[] {
  const clean = stripBom(text);
  if (/^\s*</.test(clean) || clean.startsWith("ÐÏ")) {
    throw invalid("la respuesta del INDEC no es un CSV");
  }
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = firstLine.includes(";") && !firstLine.includes(",") ? ";" : ",";
  const rows = parseCsvRows(clean, delimiter).filter((r) => r.some((c) => c.trim() !== ""));
  const header = rows[0];
  if (!header || header.length < 2) throw invalid("el CSV del INDEC no tiene encabezado");
  const names = header.map((h) => h.trim().toLowerCase());
  if (names.some((n) => /^\d/.test(n))) throw invalid("el CSV del INDEC no tiene encabezado");
  let dateColumn = names.findIndex((n) => /tiempo|fecha|date|periodo/.test(n));
  if (dateColumn < 0) dateColumn = 0;
  let valueColumn: number;
  if (options.valueColumn !== undefined) {
    valueColumn = names.indexOf(options.valueColumn.toLowerCase());
    if (valueColumn < 0) throw invalid("el CSV del INDEC no tiene la columna esperada");
  } else {
    if (names.length !== 2) throw invalid("el CSV del INDEC tiene mas de dos columnas");
    valueColumn = dateColumn === 0 ? 1 : 0;
  }
  const seen = new Map<string, bigint>();
  const observations: IndexObservation[] = [];
  for (const row of rows.slice(1)) {
    const rawDate = row[dateColumn] ?? "";
    const rawValue = row[valueColumn] ?? "";
    if (isMissingCell(rawValue)) continue;
    const valueDate = normalizeDate(rawDate);
    const valueE6 = parseDecimalE6(rawValue);
    if (valueDate === null || valueE6 === null)
      throw invalid("una fila del IPC tiene fecha o valor invalido");
    if (!valueDate.endsWith("-01")) throw invalid("el IPC debe venir con el dia 1 del mes");
    const previous = seen.get(valueDate);
    if (previous !== undefined) {
      if (previous !== valueE6)
        throw invalid("el IPC trae dos valores distintos para un mismo mes");
      continue;
    }
    seen.set(valueDate, valueE6);
    observations.push({ series: "ipc", valueDate, valueE6 });
  }
  return observations;
}
