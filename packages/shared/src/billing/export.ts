import { z } from "zod";
import {
  EXPORT_DATASETS,
  ExportDatasetSchema,
  ExportFormatSchema,
  ExportStatusSchema,
} from "../enums/export-status.enum.js";
import { UserRoleSchema } from "../enums/user-role.enum.js";
import type { TenantStatus } from "../enums/tenant-status.enum.js";
import { apiSuccessSchema } from "../http/api-response.schema.js";
import type { DayKey } from "../metrics/day-key.js";
import { SUBSCRIPTION_DEADLINE_DAYS, daysSinceOverdue } from "./lifecycle.js";

/**
 * Exportación de datos a pedido (decisión de exportación; L11 `canceled`: "exportación a pedido"). CSV de
 * propiedades, publicaciones, leads y posts del PROPIO tenant. El archivo lo genera el worker en el contexto
 * del tenant (RLS): no existe una exportación que cruce tenants, ni el DTO lleva datos de otro. La descarga
 * es por una URL firmada y de corta vida; el DTO de estado nunca lleva la URL ni el contenido.
 */

/** Vida de la URL de descarga firmada (propuesta). */
export const EXPORT_DOWNLOAD_TTL_SECONDS = 900;
/** Días que se conserva el archivo generado antes de pasar a `expired` (propuesta). */
export const EXPORT_FILE_RETENTION_DAYS = 7;

const UtcInstantSchema = z.iso.datetime("La fecha no es válida (UTC)");

/** `POST` de la solicitud: qué conjuntos y en qué formato. Estricto (sin `tenantId` en el body). */
export const ExportRequestSchema = z.strictObject({
  datasets: z
    .array(ExportDatasetSchema)
    .min(1, "Elegí al menos un conjunto de datos")
    .max(EXPORT_DATASETS.length, "Hay demasiados conjuntos de datos")
    .refine((list) => new Set(list).size === list.length, "Un conjunto no puede repetirse")
    .default([...EXPORT_DATASETS]),
  format: ExportFormatSchema.default("csv"),
});
export type ExportRequest = z.infer<typeof ExportRequestSchema>;

/** Estado de una exportación. `readyAt`/`expiresAt` solo cuando está `ready`. Sin URL, sin motivo técnico del fallo. */
export const ExportDtoSchema = z.object({
  id: z.uuid(),
  status: ExportStatusSchema,
  datasets: z.array(ExportDatasetSchema),
  format: ExportFormatSchema,
  requestedByRole: UserRoleSchema,
  requestedAt: UtcInstantSchema,
  readyAt: UtcInstantSchema.nullable(),
  expiresAt: UtcInstantSchema.nullable(),
});
export type ExportDto = z.infer<typeof ExportDtoSchema>;
export const ExportResponseSchema = apiSuccessSchema(ExportDtoSchema);
export type ExportResponse = z.infer<typeof ExportResponseSchema>;

/** Descarga firmada: solo se entrega con la exportación `ready`; vence en `EXPORT_DOWNLOAD_TTL_SECONDS`. */
export const ExportDownloadDtoSchema = z.object({
  url: z.url({ protocol: /^https$/, message: "La dirección de descarga debe ser https" }),
  expiresAt: UtcInstantSchema,
});
export type ExportDownloadDto = z.infer<typeof ExportDownloadDtoSchema>;
export const ExportDownloadResponseSchema = apiSuccessSchema(ExportDownloadDtoSchema);
export type ExportDownloadResponse = z.infer<typeof ExportDownloadResponseSchema>;

/**
 * ¿Se puede pedir una exportación? Mientras el tenant exista: en cualquier estado salvo `purged`; en
 * `canceled`, hasta antes del día 180 (los datos personales se anonimizan ese día, D11). Función pura.
 */
export function isExportAllowed(input: {
  status: TenantStatus;
  currentPeriodEnd: DayKey | null;
  now: Date;
  timezone: string;
}): boolean {
  const { status, currentPeriodEnd, now, timezone } = input;
  if (status === "purged") return false;
  if (status !== "canceled" || currentPeriodEnd === null) return true;
  return daysSinceOverdue(currentPeriodEnd, now, timezone) < SUBSCRIPTION_DEADLINE_DAYS.purge;
}
