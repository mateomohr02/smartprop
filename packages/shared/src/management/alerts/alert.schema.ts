import { z } from "zod";
import { paginationShape } from "../../common/pagination.schema.js";
import {
  AlertSeveritySchema,
  AlertStatusSchema,
  AlertTypeSchema,
} from "../../enums/management/alert.enums.js";

/** `:id` de las rutas de alertas. */
export const AlertIdParamSchema = z.object({ id: z.uuid("La alerta no es válida") });

/**
 * `GET /alerts?status&type&severity&page`. Las alertas **no se crean ni se editan por la API**: las calcula el job
 * `management-alerts`; el usuario solo las lee y las descarta (`POST /alerts/:id/dismiss`, sin cuerpo).
 */
export const AlertListQuerySchema = z.object({
  status: AlertStatusSchema.optional(),
  type: AlertTypeSchema.optional(),
  severity: AlertSeveritySchema.optional(),
  ...paginationShape,
});
export type AlertListQuery = z.infer<typeof AlertListQuerySchema>;
