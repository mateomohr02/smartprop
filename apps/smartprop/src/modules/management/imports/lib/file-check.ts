import { MAX_IMPORT_BYTES, detectImportFormat } from "@smartprop/shared";

export type FileProblem = "empty" | "too_large" | "format";

/** Primeros bytes de un archivo, sin leerlo entero (puede pesar 5 MB). */
async function readHead(file: File, length = 8192): Promise<Uint8Array> {
  const head = file.slice(0, length);
  if (typeof head.arrayBuffer === "function") return new Uint8Array(await head.arrayBuffer());
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(head);
  });
}

/**
 * Avisa antes de subir si el archivo no va a pasar: vacio, mas de 5 MB, o ni un `.xlsx` ni un texto (por los primeros
 * bytes, como la API: ni la extension ni el tipo declarado cuentan). La API vuelve a verificar todo y es la que manda.
 */
export async function checkImportFile(file: File): Promise<FileProblem | null> {
  if (file.size === 0) return "empty";
  if (file.size > MAX_IMPORT_BYTES) return "too_large";
  return detectImportFormat(await readHead(file)) === null ? "format" : null;
}

/** Formatos que ofrece el selector de archivos (solo ordena la lista del celular). */
export const IMPORT_ACCEPT =
  ".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
