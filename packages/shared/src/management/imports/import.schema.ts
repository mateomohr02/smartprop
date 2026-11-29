import { z } from "zod";
import { paginationShape } from "../../common/pagination.schema.js";
import {
  ImportFormatSchema,
  ImportRowStatusSchema,
  ImportSheetSchema,
} from "../../enums/management/import.enums.js";

/**
 * Entradas de la importación (`/api/v1/management/imports`, arquitectura «Alertas, reportes, importación y
 * ajustes»). Ninguna lleva `tenantId`. Subir el archivo (`POST /imports`) es un `multipart/form-data` con el campo
 * `file`: no tiene schema JSON; lo valida la API con `import-file.ts` y la plantilla.
 */

export const ImportIdParamSchema = z.object({ id: z.uuid("La importación no es válida") });

/** `GET /imports/template?format=csv|xlsx`: sin formato, `.xlsx`. */
export const ImportTemplateQuerySchema = z.object({
  format: ImportFormatSchema.default("xlsx"),
});
export type ImportTemplateQuery = z.infer<typeof ImportTemplateQuerySchema>;

/**
 * `POST /imports/:id/confirm`. `skipInvalidRows`: las filas con error quedan `skipped` y el resto se aplica; sin
 * esa opción, confirmar una importación con errores es 409 `IMPORT_HAS_ERRORS` (L20-10, L20-11). Lo confirmado se
 * aplica en el worker, todo o nada.
 */
export const ImportConfirmSchema = z.object({
  skipInvalidRows: z.boolean("Indicá si se omiten las filas con error").default(false),
});
export type ImportConfirm = z.infer<typeof ImportConfirmSchema>;

/** `GET /imports/:id/rows?status&sheet&page`. */
export const ImportRowListQuerySchema = z.object({
  status: ImportRowStatusSchema.optional(),
  sheet: ImportSheetSchema.optional(),
  ...paginationShape,
});
export type ImportRowListQuery = z.infer<typeof ImportRowListQuerySchema>;

/**
 * Payload del `OutboxJob` `management_import` (L20 J): **solo el id del trabajo**. Los datos están en `ImportRow`,
 * bajo RLS; el tenant sale del contexto del job. Nunca un dato personal (SEC-30, el outbox guarda IDs).
 */
export const ManagementImportPayloadSchema = z.strictObject({
  importJobId: z.uuid("La importación no es válida"),
});
export type ManagementImportPayload = z.infer<typeof ManagementImportPayloadSchema>;
