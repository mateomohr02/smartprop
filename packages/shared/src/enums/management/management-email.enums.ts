import { z } from "zod";

/**
 * Plantillas de los emails de gestión que salen por el outbox (`OutboxJob.type = 'email'`, D15; arquitectura
 * «Gestión»). `settlement_issued` llega en GM5 (su payload lo define esa tarea); `rent_adjustment_notice` y
 * `alerts_digest`, en GM3. El outbox solo guarda IDs y la etiqueta de la plantilla (SEC-30).
 */
export const MANAGEMENT_EMAIL_TEMPLATES = [
  "settlement_issued",
  "rent_adjustment_notice",
  "alerts_digest",
] as const;
export const ManagementEmailTemplateSchema = z.enum(
  MANAGEMENT_EMAIL_TEMPLATES,
  "La plantilla no es válida",
);
export type ManagementEmailTemplate = z.infer<typeof ManagementEmailTemplateSchema>;
