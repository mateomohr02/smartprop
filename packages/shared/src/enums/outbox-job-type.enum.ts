import { z } from "zod";

/**
 * `export` (M8-04, D24): exportacion de datos a pedido de un tenant (CSV en un archivo, descarga firmada de 15 minutos).
 * PEDIDO a contracts: lo agrego el backend de M8-04 para no bloquear la tarea (una linea); contracts puede reemplazarlo.
 *
 * `management_import` (D47, GM6-01, expand): aplica una importacion de gestion confirmada (L20). El payload lleva solo
 * el id del trabajo (`ManagementImportPayloadSchema`); los datos estan en `ImportRow`, bajo RLS.
 */
export const OUTBOX_JOB_TYPES = [
  "email",
  "revalidate",
  "admin_alert",
  "export",
  "management_import",
] as const;
export const OutboxJobTypeSchema = z.enum(OUTBOX_JOB_TYPES, "El tipo de job no es válido");
export type OutboxJobType = z.infer<typeof OutboxJobTypeSchema>;
