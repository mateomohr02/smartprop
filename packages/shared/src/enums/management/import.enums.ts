import { z } from "zod";

/**
 * Hojas de la plantilla de importación (`ImportRow.sheet`, modelo-datos §8.3.8, L20). **El orden es el de
 * aplicación**: cada hoja puede referirse a las anteriores (un contrato a una persona y a un inmueble).
 */
export const IMPORT_SHEETS = [
  "people",
  "properties",
  "contracts",
  "opening_lessee",
  "opening_owner",
  "opening_deposit",
  "opening_cash",
] as const;
export const ImportSheetSchema = z.enum(IMPORT_SHEETS, "La hoja de importación no es válida");
export type ImportSheet = z.infer<typeof ImportSheetSchema>;

/** Formato del archivo (`ImportJob.fileFormat`): se verifica por los primeros bytes, no por la extensión. */
export const IMPORT_FORMATS = ["csv", "xlsx"] as const;
export const ImportFormatSchema = z.enum(IMPORT_FORMATS, "El formato de importación no es válido");
export type ImportFormat = z.infer<typeof ImportFormatSchema>;

/**
 * Estado de una importación (`ImportJob.status`): `validated` → `confirmed` → `running` → `completed` | `failed`;
 * `cancelled` (el usuario) y `expired` (a los 7 días sin confirmar). Ninguno vuelve atrás (D48 O-12: una
 * importación no se deshace entera, se corrige con reversas).
 */
export const IMPORT_STATUSES = [
  "validated",
  "confirmed",
  "running",
  "completed",
  "failed",
  "cancelled",
  "expired",
] as const;
export const ImportStatusSchema = z.enum(
  IMPORT_STATUSES,
  "El estado de la importación no es válido",
);
export type ImportStatus = z.infer<typeof ImportStatusSchema>;

/** Estado de una fila (`ImportRow.status`): `valid` | `error` | `skipped` (omitida al confirmar) | `applied`. */
export const IMPORT_ROW_STATUSES = ["valid", "error", "skipped", "applied"] as const;
export const ImportRowStatusSchema = z.enum(
  IMPORT_ROW_STATUSES,
  "El estado de la fila no es válido",
);
export type ImportRowStatus = z.infer<typeof ImportRowStatusSchema>;

/**
 * Código de error de una fila (`ImportRow.errors[].code`). Nunca lleva el valor que falló (SEC-30): la persona
 * ve el campo, el número de fila y el texto fijo del código (`IMPORT_ROW_ERROR_MESSAGES`).
 */
export const IMPORT_ROW_ERROR_CODES = [
  // Una celda
  "REQUIRED",
  "INVALID_TEXT",
  "INVALID_VALUE",
  "INVALID_EMAIL",
  "INVALID_PHONE",
  "INVALID_DOCUMENT",
  "INVALID_CBU",
  "INVALID_CBU_ALIAS",
  "INVALID_DATE",
  "INVALID_PERIOD",
  "INVALID_AMOUNT",
  "INVALID_PERCENT",
  "INVALID_NUMBER",
  "INVALID_CURRENCY",
  "INVALID_REGIME",
  "INVALID_INDEX",
  "INVALID_ROLE",
  // Reglas entre campos de una misma fila
  "DATE_RANGE_INVALID",
  "LEASE_REGIME_MISMATCH",
  "ADJUST_PERIODICITY_INVALID",
  "OWNER_SHARES_INVALID",
  "DUPLICATE_OWNER",
  // Contra el resto del archivo y contra la base (los verifica la API)
  "DUPLICATE_IN_FILE",
  "ALREADY_EXISTS",
  "REFERENCE_NOT_FOUND",
  "REFERENCE_IN_ERROR",
  "PROPERTY_TYPE_UNKNOWN",
  "CONTRACT_ALREADY_ENDED",
  "CONTRACT_OVERLAP",
  "PERIOD_OUT_OF_RANGE",
  "DEPOSIT_AMOUNT_MISMATCH",
] as const;
export const ImportRowErrorCodeSchema = z.enum(
  IMPORT_ROW_ERROR_CODES,
  "El código de error de la fila no es válido",
);
export type ImportRowErrorCode = z.infer<typeof ImportRowErrorCodeSchema>;

/**
 * Por qué una importación terminó en `failed` (sin datos personales). La aplicación es todo o nada: ante
 * cualquiera de estos hace rollback completo (L20-15).
 */
export const IMPORT_FAILURE_CODES = [
  "ROW_NOT_APPLICABLE",
  "STATE_CHANGED",
  "OPENING_UNBALANCED",
  "AMOUNT_LIMIT_EXCEEDED",
  "INTERNAL_ERROR",
] as const;
export const ImportFailureCodeSchema = z.enum(
  IMPORT_FAILURE_CODES,
  "El código de falla de la importación no es válido",
);
export type ImportFailureCode = z.infer<typeof ImportFailureCodeSchema>;

/**
 * Qué entidad creó una fila al aplicarse (`ImportRow.createdEntityType`). Las filas de saldos de propietarios y de
 * depósitos no crean una entidad propia: solo suman movimientos al asiento de apertura (`opening_balance`) de su
 * moneda, y quedan sin entidad.
 */
export const IMPORT_CREATED_ENTITY_TYPES = [
  "person",
  "property",
  "lease_contract",
  "installment",
  "cash_account",
] as const;
export const ImportCreatedEntityTypeSchema = z.enum(
  IMPORT_CREATED_ENTITY_TYPES,
  "El tipo de entidad creada no es válido",
);
export type ImportCreatedEntityType = z.infer<typeof ImportCreatedEntityTypeSchema>;

/** Avisos de la vista previa: no impiden confirmar, pero la persona debe verlos. */
export const IMPORT_WARNING_CODES = [
  "OPENING_COVERAGE_DEFICIT",
  "OPENING_EQUITY_NEGATIVE",
] as const;
export const ImportWarningCodeSchema = z.enum(
  IMPORT_WARNING_CODES,
  "El código de aviso de la importación no es válido",
);
export type ImportWarningCode = z.infer<typeof ImportWarningCodeSchema>;
