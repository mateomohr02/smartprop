import type { ImportFormat } from "../../enums/management/import.enums.js";
import { MAX_IMPORT_BYTES } from "./import-limits.js";

/**
 * Reglas puras del **archivo** que se sube (L20-01 a L20-03, SEC-31). La API verifica antes de leer una sola
 * celda: tamaño, tipo por los primeros bytes (no por la extensión ni por lo que declara el cliente) y, ya dentro de
 * un `.xlsx`, fórmulas, macros y vínculos externos (eso lo hace el lector de la API, que abre el zip).
 */

/** Primeros bytes de un `.xlsx` (un zip): `PK\x03\x04`. */
export const XLSX_MAGIC_BYTES = [0x50, 0x4b, 0x03, 0x04] as const;

/** Cuántos bytes se miran para decidir que un archivo es texto. */
const TEXT_SNIFF_BYTES = 8_192;

/** `true` si el archivo cabe en el tope de 5 MB y no está vacío. */
export function isImportFileSizeValid(sizeBytes: number): boolean {
  return Number.isSafeInteger(sizeBytes) && sizeBytes > 0 && sizeBytes <= MAX_IMPORT_BYTES;
}

/**
 * El formato real del archivo: `xlsx` si empieza con la firma de un zip; `csv` si es texto (sin bytes nulos en el
 * comienzo, lo que descarta PDF, imágenes y UTF-16); `null` si está vacío o es otra cosa binaria. No valida que el
 * zip sea un libro de Excel ni que el texto sea un CSV bien formado: eso es de la lectura posterior.
 */
export function detectImportFormat(bytes: Uint8Array): ImportFormat | null {
  if (bytes.length === 0) return null;
  if (XLSX_MAGIC_BYTES.every((b, i) => bytes[i] === b)) return "xlsx";
  const head = bytes.subarray(0, TEXT_SNIFF_BYTES);
  for (const byte of head) if (byte === 0) return null;
  return "csv";
}
