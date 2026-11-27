import { z } from "zod";
import { type DocumentMimeType } from "../../enums/management/document.enums.js";

/**
 * Reglas puras de un archivo de documento (modelo-datos §8.3.8, SEC-24 a SEC-26, SEC-39). La API verifica **antes**
 * de guardar nada en R2: tamaño, tipo por los primeros bytes y nombre saneado. Sin antivirus en la v1 (D48 O-13),
 * por eso solo PDF, JPEG y PNG, y siempre como descarga.
 */

/** Tope de un documento: 10 MB (10.485.760 bytes). La subida pasa por la API, en memoria. */
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

/** Largo máximo del nombre guardado (`Document.fileName`). */
export const DOCUMENT_FILE_NAME_MAX = 120;

/** Vigencia de la URL firmada de descarga: 5 minutos (D47.3, SEC-24). */
export const DOCUMENT_LINK_TTL_SECONDS = 300;

/** Un documento `pending` (subida que no terminó) de más de 1 hora lo limpia el barrido. */
export const DOCUMENT_PENDING_MAX_AGE_MINUTES = 60;

/** El objeto de R2 de un documento `deleted` se borra a los 7 días del borrado lógico. */
export const DOCUMENT_DELETED_RETENTION_DAYS = 7;

/** Primeros bytes de cada tipo admitido (modelo-datos §8.3.8): `%PDF-`, `FF D8 FF` y `89 50 4E 47`. */
export const DOCUMENT_MAGIC_BYTES = {
  "application/pdf": [0x25, 0x50, 0x44, 0x46, 0x2d],
  "image/jpeg": [0xff, 0xd8, 0xff],
  "image/png": [0x89, 0x50, 0x4e, 0x47],
} as const satisfies Record<DocumentMimeType, readonly number[]>;

/**
 * Tipo real del archivo según sus **primeros bytes**; `null` si no es PDF, JPEG ni PNG. Ignora la extensión y lo
 * que declare el cliente (SEC-26). Con menos bytes que la firma, `null`.
 */
export function sniffDocumentMime(bytes: Uint8Array): DocumentMimeType | null {
  for (const mime of Object.keys(DOCUMENT_MAGIC_BYTES) as DocumentMimeType[]) {
    const signature: readonly number[] = DOCUMENT_MAGIC_BYTES[mime];
    if (bytes.length >= signature.length && signature.every((b, i) => bytes[i] === b)) return mime;
  }
  return null;
}

export type DocumentFileCheck =
  | { readonly ok: true; readonly mimeType: DocumentMimeType }
  | { readonly ok: false; readonly code: "DOCUMENT_TOO_LARGE" | "DOCUMENT_TYPE_NOT_ALLOWED" };

/**
 * Verifica un archivo ya leído: primero el tamaño (413 `DOCUMENT_TOO_LARGE`), después el tipo por sus primeros
 * bytes (422 `DOCUMENT_TYPE_NOT_ALLOWED`). Un archivo vacío no tiene tipo reconocible.
 */
export function checkDocumentFile(bytes: Uint8Array): DocumentFileCheck {
  if (bytes.length > MAX_DOCUMENT_BYTES) return { ok: false, code: "DOCUMENT_TOO_LARGE" };
  const mimeType = sniffDocumentMime(bytes);
  if (mimeType === null) return { ok: false, code: "DOCUMENT_TYPE_NOT_ALLOWED" };
  return { ok: true, mimeType };
}

// Caracteres de control (C0, DEL, C1) y los que reordenan o ocultan texto (marcas direccionales y de ancho cero):
// un nombre con una marca de derecha a izquierda (U+202E) antes de la extensión se vería con otra extensión.
// Se arma desde texto con escapes para que el archivo fuente no contenga ninguno de esos caracteres.
const UNSAFE_FILE_NAME_CHARS = new RegExp(
  String.raw`[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]`,
  "g",
);

/** Nombre de reemplazo cuando el original no deja nada utilizable. */
export const DEFAULT_DOCUMENT_FILE_NAME = "documento";

/**
 * Sanea el nombre de un archivo subido (SEC-26): sin `/`, `\`, `..`, caracteres de control ni marcas que
 * reordenan texto, sin punto inicial ni final, de a lo sumo 120 caracteres (conserva la extensión) y nunca vacío.
 * No decide si el tipo es válido: eso lo hace `checkDocumentFile` con el contenido. Puede contener datos
 * personales: nunca va a logs.
 */
export function sanitizeDocumentFileName(raw: string): string {
  if (typeof raw !== "string") throw new TypeError("El nombre del archivo debe ser un texto");
  let name = raw
    .normalize("NFC")
    .replace(UNSAFE_FILE_NAME_CHARS, "")
    .replace(/[/\\]/g, "_")
    .replace(/\.{2,}/g, ".")
    .trim()
    .replace(/^\.+/, "")
    .replace(/[.\s]+$/, "")
    .trim();
  if (name.length > DOCUMENT_FILE_NAME_MAX) {
    const dot = name.lastIndexOf(".");
    const extension = dot > 0 && name.length - dot <= 10 ? name.slice(dot) : "";
    name = name.slice(0, DOCUMENT_FILE_NAME_MAX - extension.length).trimEnd() + extension;
  }
  return name === "" ? DEFAULT_DOCUMENT_FILE_NAME : name;
}

// ---------------------------------------------------------------------------------------------------------------
// Clave del objeto en R2
// ---------------------------------------------------------------------------------------------------------------

const uuidSchema = z.uuid("El identificador no es válido");

/**
 * Clave del objeto de un documento: **siempre** `tenants/<tenantId>/documents/<id>` (el `CHECK` de la base lo
 * impone, SEC-25). La arma solo la API a partir del tenant de la sesión; ninguna ruta acepta una clave del
 * cliente y ninguna respuesta la devuelve (SEC-39). Lanza si algún id no es un UUID.
 */
export function documentStorageKey(tenantId: string, documentId: string): string {
  return `tenants/${uuidSchema.parse(tenantId).toLowerCase()}/documents/${uuidSchema.parse(documentId).toLowerCase()}`;
}

/** Descompone una clave de documento; `null` si no tiene exactamente la forma `tenants/<uuid>/documents/<uuid>`. */
export function parseDocumentStorageKey(
  key: string,
): { tenantId: string; documentId: string } | null {
  if (typeof key !== "string") return null;
  const match = /^tenants\/([0-9a-f-]{36})\/documents\/([0-9a-f-]{36})$/.exec(key);
  if (!match) return null;
  const [, tenantId, documentId] = match;
  if (!uuidSchema.safeParse(tenantId).success || !uuidSchema.safeParse(documentId).success) {
    return null;
  }
  return { tenantId: tenantId!, documentId: documentId! };
}

/**
 * `true` si `key` es la clave del documento `documentId` **de ese tenant**. El worker, al adjuntar un PDF, y la
 * integración de almacenamiento solo leen claves que cumplen esto (SEC-25).
 */
export function isDocumentStorageKeyOf(key: string, tenantId: string, documentId: string): boolean {
  const parsed = parseDocumentStorageKey(key);
  return (
    parsed !== null &&
    parsed.tenantId === tenantId.toLowerCase() &&
    parsed.documentId === documentId.toLowerCase()
  );
}
