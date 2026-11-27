import { DocumentStorageError } from "../../integrations/document-storage/index.js";
import { CodedError } from "../../shared/http/errors.js";

/**
 * Errores de los documentos (D47). Todos son `CodedError` con el codigo estable de `ERROR_CODES`; ningun mensaje lleva nombres de
 * archivo, claves de objeto ni datos personales.
 */

/** 413: el archivo supera `MAX_DOCUMENT_BYTES`. */
export const documentTooLarge = (): CodedError =>
  new CodedError("El archivo supera el tamaño máximo de 10 MB", 413, "DOCUMENT_TOO_LARGE");

/** 422: por sus primeros bytes no es PDF, JPEG ni PNG (la extension y el tipo declarado no cuentan). */
export const documentTypeNotAllowed = (): CodedError =>
  new CodedError("El archivo debe ser un PDF, JPEG o PNG", 422, "DOCUMENT_TYPE_NOT_ALLOWED");

/** 409: el documento no esta disponible (subida en curso o ya borrado). */
export const documentNotAvailable = (): CodedError =>
  new CodedError("El documento no está disponible", 409, "DOCUMENT_NOT_AVAILABLE");

/**
 * Traduce un error del almacen: sin credenciales -> 503 `STORAGE_NOT_CONFIGURED`; caida transitoria -> 503
 * `SERVICE_UNAVAILABLE`. `rejected` y `not_found` son errores de programacion (la API arma la clave y el tipo): se relanzan para
 * que el errorHandler los responda como 500 y queden en `ErrorLog`.
 */
export function translateStorageError(error: unknown): unknown {
  if (!(error instanceof DocumentStorageError)) return error;
  if (error.code === "not_configured") {
    return new CodedError(
      "El almacenamiento de documentos no está configurado",
      503,
      "STORAGE_NOT_CONFIGURED",
    );
  }
  if (error.code === "unavailable") {
    return new CodedError("Servicio no disponible", 503, "SERVICE_UNAVAILABLE");
  }
  return error;
}
