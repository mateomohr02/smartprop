import { CodedError } from "../../shared/http/errors.js";

/**
 * Errores de las personas y los titulares (D47). Todos son `CodedError` con el codigo estable de `ERROR_CODES`. Ningun mensaje
 * lleva datos personales: ni el documento, ni el nombre, ni el CBU.
 */

/**
 * 409 `PERSON_DUPLICATE`: ya hay una persona con ese documento. El sobre lleva `existingId` (el errorHandler lo copia) para que el
 * panel proponga la existente (L14-04). El id de una persona del mismo tenant no es un dato personal.
 */
export class PersonDuplicateError extends CodedError {
  constructor(readonly existingId: string) {
    super("Ya existe una persona con ese documento", 409, "PERSON_DUPLICATE");
    this.name = "PersonDuplicateError";
  }
}

const TRANSITION_MESSAGES = {
  already_archived: "La persona ya está archivada",
  not_archived: "La persona no está archivada",
  live_relations: "La persona tiene contratos o inmuebles vigentes",
  anonymized: "La persona está anonimizada y no se puede modificar",
  contact_anonymized: "El contacto está anonimizado y no se puede convertir",
} as const;

/** 409: la accion no corresponde en el estado actual de la persona (ya archivada, anonimizada, con relaciones vivas...). */
export const invalidPersonTransition = (reason: keyof typeof TRANSITION_MESSAGES): CodedError =>
  new CodedError(TRANSITION_MESSAGES[reason], 409, "INVALID_TRANSITION");

/** 422 por campo (sin repetir el valor recibido). */
export const personFieldInvalid = (field: string, message: string): CodedError =>
  new CodedError("Datos invalidos", 422, "VALIDATION_ERROR", [{ field, message }]);
