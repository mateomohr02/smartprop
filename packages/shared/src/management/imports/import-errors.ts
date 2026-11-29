import { z } from "zod";
import {
  ImportRowErrorCodeSchema,
  type ImportFailureCode,
  type ImportRowErrorCode,
  type ImportWarningCode,
} from "../../enums/management/import.enums.js";

/**
 * Errores de una fila (`ImportRow.errors`, modelo-datos §8.3.8): `[{field, code}]`, **sin el valor** que falló
 * (SEC-30). `field` es la clave de la columna del dato normalizado (`name`, `documentNumber`, `owner2ShareBp`);
 * el panel la traduce al encabezado de la plantilla con `importColumnHeader`.
 */
export const ImportRowErrorSchema = z.strictObject({
  field: z.string().min(1).max(60),
  code: ImportRowErrorCodeSchema,
});
export type ImportRowError = z.infer<typeof ImportRowErrorSchema>;

/** Lo que se guarda en `ImportRow.errors`: hasta un error por campo y código. */
export const ImportRowErrorsSchema = z.array(ImportRowErrorSchema).max(60);

/** El texto en español de cada código de error de fila: fijo, nunca incluye el valor de la celda. */
export const IMPORT_ROW_ERROR_MESSAGES: Readonly<Record<ImportRowErrorCode, string>> = {
  REQUIRED: "Este dato es obligatorio",
  INVALID_TEXT: "El texto no es válido o es demasiado largo",
  INVALID_VALUE: "El valor no es válido",
  INVALID_EMAIL: "El email no es válido",
  INVALID_PHONE: "El teléfono no es válido",
  INVALID_DOCUMENT: "El documento no es válido para su tipo",
  INVALID_CBU: "El CBU no es válido: tiene que tener 22 dígitos con sus dígitos verificadores",
  INVALID_CBU_ALIAS: "El alias del CBU no es válido: de 6 a 20 caracteres",
  INVALID_DATE: "La fecha no es válida: usá AAAA-MM-DD o DD/MM/AAAA",
  INVALID_PERIOD: "El período no es válido: usá AAAA-MM",
  INVALID_AMOUNT:
    "El importe no es válido: usá números con hasta dos decimales y sin separador de miles",
  INVALID_PERCENT: "El porcentaje no es válido: un número de 0 a 100, sin el signo %",
  INVALID_NUMBER: "El número no es válido",
  INVALID_CURRENCY: "La moneda no es válida: ARS o USD",
  INVALID_REGIME: "El régimen no es válido",
  INVALID_INDEX: "El índice no es válido: icl, ipc o ninguno",
  INVALID_ROLE: "Los roles no son válidos o están repetidos",
  DATE_RANGE_INVALID: "Las fechas no son coherentes entre sí",
  LEASE_REGIME_MISMATCH: "El régimen no admite ese índice o esa periodicidad de ajuste",
  ADJUST_PERIODICITY_INVALID: "La periodicidad del ajuste no corresponde al índice",
  OWNER_SHARES_INVALID: "Los porcentajes de los propietarios tienen que sumar exactamente 100",
  DUPLICATE_OWNER: "Un propietario no puede repetirse en el mismo inmueble",
  DUPLICATE_IN_FILE: "Está repetido en el archivo",
  ALREADY_EXISTS: "Ya existe en el sistema",
  REFERENCE_NOT_FOUND: "No existe lo que se indica en el archivo ni en el sistema",
  REFERENCE_IN_ERROR: "Se refiere a una fila del archivo que tiene errores",
  PROPERTY_TYPE_UNKNOWN: "El tipo de inmueble no está en el catálogo",
  CONTRACT_ALREADY_ENDED: "El contrato ya terminó: solo se importan contratos vigentes",
  CONTRACT_OVERLAP: "Otro contrato ocupa ese inmueble en esas fechas",
  PERIOD_OUT_OF_RANGE: "El período está fuera de la vigencia del contrato",
  DEPOSIT_AMOUNT_MISMATCH: "El depósito no coincide con el del contrato",
};

/** El texto de un código de error de fila. */
export function importRowErrorMessage(code: ImportRowErrorCode): string {
  return IMPORT_ROW_ERROR_MESSAGES[code];
}

/** Por qué falló una importación al aplicarse (`ImportJob.failureCode`), en español y sin datos personales. */
export const IMPORT_FAILURE_MESSAGES: Readonly<Record<ImportFailureCode, string>> = {
  ROW_NOT_APPLICABLE:
    "Una fila no se pudo aplicar. No se cargó nada: corregí el archivo y volvé a subirlo",
  STATE_CHANGED:
    "Los datos del sistema cambiaron después de la vista previa. No se cargó nada: volvé a subir el archivo",
  OPENING_UNBALANCED: "Los saldos iniciales no balancean. No se cargó nada",
  AMOUNT_LIMIT_EXCEEDED: "Los saldos superan el tope permitido. No se cargó nada",
  INTERNAL_ERROR: "No se pudo completar la importación. No se cargó nada: intentá de nuevo",
};

/** Avisos de la vista previa. */
export const IMPORT_WARNING_MESSAGES: Readonly<Record<ImportWarningCode, string>> = {
  OPENING_COVERAGE_DEFICIT:
    "Las cajas de terceros no cubren lo que se debe a propietarios y depósitos. Se abrirá una alerta de fondos de terceros",
  OPENING_EQUITY_NEGATIVE:
    "Lo que se debe a propietarios y depósitos supera lo que hay en cajas. Revisá los saldos antes de confirmar",
};
