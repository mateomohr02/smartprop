import {
  DOCUMENT_LINK_TTL_SECONDS,
  DOCUMENT_MIME_TYPES,
  MAX_DOCUMENT_BYTES,
  parseDocumentStorageKey,
  sanitizeDocumentFileName,
} from "@smartprop/shared";
import { DocumentStorageError } from "./document-storage.js";

/** Validaciones que corren IGUAL en la implementacion real y en la falsa (los mensajes no llevan valores). */

const MIME_TYPES: readonly string[] = DOCUMENT_MIME_TYPES;

/** La clave tiene la forma `tenants/<uuid>/documents/<uuid>` y es del `tenantId` dado. */
export function assertKeyOfTenant(tenantId: string, key: string): void {
  const parsed = typeof key === "string" ? parseDocumentStorageKey(key) : null;
  if (
    parsed === null ||
    typeof tenantId !== "string" ||
    parsed.tenantId !== tenantId.toLowerCase()
  ) {
    throw new DocumentStorageError("rejected", "clave de documento invalida para el tenant");
  }
}

export function assertPutInput(input: { body: Buffer; contentType: string }): void {
  if (!Buffer.isBuffer(input.body) || input.body.length === 0) {
    throw new DocumentStorageError("rejected", "cuerpo vacio");
  }
  if (input.body.length > MAX_DOCUMENT_BYTES) {
    throw new DocumentStorageError("rejected", "el archivo supera el tamano maximo");
  }
  if (!MIME_TYPES.includes(input.contentType)) {
    throw new DocumentStorageError("rejected", "tipo de archivo no admitido");
  }
}

/**
 * Segundos de vida de la URL: entero entre 1 y `DOCUMENT_LINK_TTL_SECONDS`. Ambas fechas se truncan al segundo (como la
 * fecha de la firma) para que el vencimiento sea exacto y no dependa de los milisegundos.
 */
export function ttlSecondsFor(now: Date, expiresAt: Date): number {
  const seconds = Math.floor(expiresAt.getTime() / 1000) - Math.floor(now.getTime() / 1000);
  if (!Number.isFinite(seconds) || seconds < 1 || seconds > DOCUMENT_LINK_TTL_SECONDS) {
    throw new DocumentStorageError("rejected", "vencimiento de la URL fuera de rango");
  }
  return seconds;
}

export function assertDownloadOpts(opts: { fileName: string; contentType: string }): {
  fileName: string;
  contentType: string;
} {
  if (!MIME_TYPES.includes(opts.contentType)) {
    throw new DocumentStorageError("rejected", "tipo de archivo no admitido");
  }
  if (typeof opts.fileName !== "string") {
    throw new DocumentStorageError("rejected", "nombre de archivo invalido");
  }
  return { fileName: sanitizeDocumentFileName(opts.fileName), contentType: opts.contentType };
}

/** `attachment` con el nombre saneado: respaldo ASCII (`filename`) y el original en UTF-8 (`filename*`, RFC 6266). */
export function attachmentDisposition(fileName: string): string {
  const ascii = fileName.replace(/[^A-Za-z0-9._ -]/g, "_");
  const utf8 = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}
