import { z } from "zod";
import {
  IndexSeriesSchema,
  IndexValueSourceSchema,
} from "../../enums/management/index-value.enums.js";
import { LocalDaySchema } from "../common/local-day.js";
import { IndexValueE6Schema } from "./index-value.js";

const UtcInstantSchema = z.iso.datetime("La fecha no es válida (UTC)");

/**
 * DTO de un valor de índice (`GET /indexes/:series`, legible por todo rol de gestión). Son datos públicos del
 * BCRA y el INDEC; **no** lleva quién lo cargó. El nivel viaja como entero (`valueE6`, nivel por un millón).
 */
export const IndexValueDtoSchema = z.object({
  series: IndexSeriesSchema,
  valueDate: LocalDaySchema,
  valueE6: IndexValueE6Schema,
  source: IndexValueSourceSchema,
  updatedAt: UtcInstantSchema,
});
export type IndexValueDto = z.infer<typeof IndexValueDtoSchema>;

/** Valor de índice para el backoffice (B5): agrega quién lo cargó a mano (`User.id` del superadmin) o `null`. */
export const AdminIndexValueDtoSchema = IndexValueDtoSchema.extend({
  loadedBy: z.uuid().nullable(),
});
export type AdminIndexValueDto = z.infer<typeof AdminIndexValueDtoSchema>;

/**
 * `GET /admin/indexes/:series?from&to`: los valores del rango y la fecha del último valor **del proveedor**
 * (`null` si el job todavía no trajo ninguno), para ver si el índice está al día.
 */
export const AdminIndexSeriesDtoSchema = z.object({
  series: IndexSeriesSchema,
  values: z.array(AdminIndexValueDtoSchema),
  lastProviderValueDate: LocalDaySchema.nullable(),
});
export type AdminIndexSeriesDto = z.infer<typeof AdminIndexSeriesDtoSchema>;
