import { MAX_DOCUMENT_BYTES, sniffDocumentMime } from "@smartprop/shared";
import { normalizeImage } from "@/modules/property/lib/normalize-image";

/** Formatos del selector de archivos (la API verifica los primeros bytes: esto solo ordena la lista del celular). */
export const DOCUMENT_ACCEPT = "application/pdf,image/jpeg,image/png";

export type PreparedFile =
  | { ok: true; file: File }
  | { ok: false; code: "DOCUMENT_TOO_LARGE" | "DOCUMENT_TYPE_NOT_ALLOWED" };

/** Primeros bytes de un archivo, sin leerlo entero (puede pesar 10 MB). */
async function readHead(file: File, length = 8): Promise<Uint8Array> {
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
 * Deja un archivo listo para subir y avisa antes de enviarlo si no va a pasar: tamano (10 MB) y tipo por sus primeros
 * bytes (PDF, JPEG o PNG; ni la extension ni el tipo declarado cuentan, como en la API). Una foto de la camara que
 * pesa de mas o viene en otro formato (HEIC) se recomprime a JPEG antes de verificarla. La API vuelve a verificar todo.
 */
export async function prepareDocumentFile(file: File, fromCamera: boolean): Promise<PreparedFile> {
  let candidate = file;
  if (fromCamera && file.type.startsWith("image/")) {
    candidate = (await normalizeImage(file, { kind: "image", fromCamera: true })) ?? file;
  }
  if (candidate.size > MAX_DOCUMENT_BYTES) return { ok: false, code: "DOCUMENT_TOO_LARGE" };
  const mime = sniffDocumentMime(await readHead(candidate));
  if (mime === null) return { ok: false, code: "DOCUMENT_TYPE_NOT_ALLOWED" };
  return { ok: true, file: candidate };
}

/** Abre la descarga con la URL firmada recien pedida. No se guarda: vence a los 5 minutos. */
export function startDownload(url: string): void {
  window.location.assign(url);
}
