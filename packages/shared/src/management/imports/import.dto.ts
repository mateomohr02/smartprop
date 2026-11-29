import { z } from "zod";
import {
  IMPORT_SHEETS,
  ImportCreatedEntityTypeSchema,
  ImportFailureCodeSchema,
  ImportFormatSchema,
  ImportRowErrorCodeSchema,
  ImportRowStatusSchema,
  ImportSheetSchema,
  ImportStatusSchema,
} from "../../enums/management/import.enums.js";
import { paginatedSchema } from "../../inventory/paginated.dto.js";
import {
  IMPORT_PREVIEW_ERROR_SAMPLE_SIZE,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
} from "./import-limits.js";
import { OpeningBalanceDtoSchema } from "./import-opening.js";

/**
 * DTOs de la importación (L20). Lista blanca: sin `tenantId`, sin `fileSha256` y **sin el dato de las filas**
 * (`ImportRow.data` lleva datos personales y solo lo lee el worker). Una fila se muestra por su hoja, su número y
 * sus errores (campo + código + el texto fijo del código, nunca el valor).
 */

const UtcInstantSchema = z.iso.datetime("La fecha no es válida (UTC)");
const count = z.number().int().min(0);

/** Conteos de una hoja por estado de fila. */
export const ImportSheetCountsSchema = z.strictObject({
  total: count,
  valid: count,
  error: count,
  skipped: count,
  applied: count,
});
export type ImportSheetCounts = z.infer<typeof ImportSheetCountsSchema>;

/** `ImportJob.summary` (jsonb): **solo conteos por hoja**; todas las hojas, en cero si el archivo no las trae. */
export const ImportSummarySchema = z.strictObject({
  sheets: z.strictObject(
    Object.fromEntries(IMPORT_SHEETS.map((sheet) => [sheet, ImportSheetCountsSchema])) as Record<
      (typeof IMPORT_SHEETS)[number],
      typeof ImportSheetCountsSchema
    >,
  ),
});
export type ImportSummary = z.infer<typeof ImportSummarySchema>;

/** Un resumen sin filas (todas las hojas en cero). */
export function emptyImportSummary(): ImportSummary {
  const zero = { total: 0, valid: 0, error: 0, skipped: 0, applied: 0 };
  return {
    sheets: Object.fromEntries(
      IMPORT_SHEETS.map((s) => [s, { ...zero }]),
    ) as ImportSummary["sheets"],
  };
}

/** `GET /imports/:id`, `POST /imports/:id/confirm`, `POST /imports/:id/cancel`. */
export const ImportJobDtoSchema = z.object({
  id: z.uuid(),
  status: ImportStatusSchema,
  fileFormat: ImportFormatSchema,
  sizeBytes: z.number().int().min(1).max(MAX_IMPORT_BYTES),
  rowsTotal: z.number().int().min(0).max(MAX_IMPORT_ROWS),
  rowsError: z.number().int().min(0).max(MAX_IMPORT_ROWS),
  skipInvalidRows: z.boolean(),
  summary: ImportSummarySchema,
  /** Solo en `failed`: por qué falló, sin datos personales. */
  failureCode: ImportFailureCodeSchema.nullable(),
  /** Hasta cuándo se puede confirmar (7 días desde la subida). */
  expiresAt: UtcInstantSchema,
  createdAt: UtcInstantSchema,
  updatedAt: UtcInstantSchema,
});
export type ImportJobDto = z.infer<typeof ImportJobDtoSchema>;

/** Un error de una fila, con el texto fijo de su código para que el panel lo muestre. */
export const ImportRowErrorDtoSchema = z.strictObject({
  field: z.string().min(1).max(60),
  code: ImportRowErrorCodeSchema,
  message: z.string().min(1).max(200),
});
export type ImportRowErrorDto = z.infer<typeof ImportRowErrorDtoSchema>;

/** `GET /imports/:id/rows`: una fila **sin su dato** (solo hoja, número, estado y errores). */
export const ImportRowDtoSchema = z.strictObject({
  id: z.uuid(),
  sheet: ImportSheetSchema,
  /** Número de la fila de datos dentro de su hoja, desde 1 (no cuenta el encabezado). */
  rowNo: z.number().int().min(1).max(MAX_IMPORT_ROWS),
  status: ImportRowStatusSchema,
  errors: z.array(ImportRowErrorDtoSchema),
  /** Qué creó la fila al aplicarse; `null` mientras no se aplicó o si solo sumó al asiento de apertura. */
  createdEntityType: ImportCreatedEntityTypeSchema.nullable(),
  createdEntityId: z.uuid().nullable(),
});
export type ImportRowDto = z.infer<typeof ImportRowDtoSchema>;

export const ImportRowListDtoSchema = paginatedSchema(ImportRowDtoSchema);
export type ImportRowListDto = z.infer<typeof ImportRowListDtoSchema>;

/**
 * `POST /imports` → 201 (L20-09): la importación validada, las primeras filas con error
 * (`IMPORT_PREVIEW_ERROR_SAMPLE_SIZE`; el resto, por `GET /imports/:id/rows?status=error`) y los **asientos de
 * apertura** que se generarían, por moneda, con sus avisos.
 */
export const ImportPreviewDtoSchema = z.strictObject({
  job: ImportJobDtoSchema,
  errorSample: z.array(ImportRowDtoSchema).max(IMPORT_PREVIEW_ERROR_SAMPLE_SIZE),
  opening: z.array(OpeningBalanceDtoSchema),
});
export type ImportPreviewDto = z.infer<typeof ImportPreviewDtoSchema>;
