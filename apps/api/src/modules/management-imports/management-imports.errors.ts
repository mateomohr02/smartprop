import type { ErrorDetail } from "../../shared/errors/AppError.js";
import { CodedError } from "../../shared/http/errors.js";

/**
 * Errores de la importacion (L20, GM6-03). Todos son `CodedError` con el codigo estable de `ERROR_CODES`. Ningun mensaje lleva el
 * valor de una celda ni un encabezado que escribio la persona (SEC-30, SEC-31): solo textos fijos y nombres de la plantilla.
 */

/** 413: el archivo supera los 5 MB o las 5.000 filas (L20-01). */
export const importFileTooLarge = (): CodedError =>
  new CodedError("El archivo supera los 5 MB o las 5.000 filas", 413, "IMPORT_FILE_TOO_LARGE");

/** 422: formato, columnas, hoja o contenido que no son los de la plantilla (L20-02, L20-03). */
export const importFileInvalid = (details: ErrorDetail[] = []): CodedError =>
  new CodedError("El archivo no es una planilla válida", 422, "IMPORT_FILE_INVALID", details);

/** 409: el mismo archivo (SHA-256) ya se confirmo (L20-04). */
export const importDuplicateFile = (): CodedError =>
  new CodedError("Este archivo ya se importó", 409, "IMPORT_DUPLICATE_FILE");

/** 409: la importacion no esta en un estado que admita la accion (cancelar una ya cancelada, vencida o confirmada). */
export const importInvalidTransition = (): CodedError =>
  new CodedError("La importación ya no admite esta acción", 409, "INVALID_TRANSITION");

/**
 * Lo que el lector (CSV o `.xlsx`) lanza: `too_large` -> 413, `invalid` -> 422. `details` son textos fijos (con el nombre de la hoja o
 * de las columnas de la PLANTILLA), nunca lo que trae el archivo.
 */
export class ImportFileError extends Error {
  constructor(
    readonly kind: "too_large" | "invalid",
    readonly details: ErrorDetail[] = [],
  ) {
    super(kind === "too_large" ? "import file too large" : "import file invalid");
    this.name = "ImportFileError";
  }
}

export const fileInvalid = (message: string, field?: string): ImportFileError =>
  new ImportFileError("invalid", [field === undefined ? { message } : { field, message }]);

export const fileTooLarge = (): ImportFileError => new ImportFileError("too_large");

/** `ImportFileError` -> `CodedError` (el que responde la API). */
export function toImportHttpError(error: ImportFileError): CodedError {
  return error.kind === "too_large" ? importFileTooLarge() : importFileInvalid(error.details);
}
