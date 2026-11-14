import { z } from "zod";

/**
 * Payloads de los emails de leads por outbox (L03, D15 punto 1, D16 punto 7). Cumplen la lista blanca del
 * outbox: SOLO identificadores y etiquetas técnicas. Nada de nombre, email, teléfono ni texto del mensaje: el
 * worker lee la consulta al ejecutar el job. Tampoco `tenantId`: el tenant sale del contexto del job.
 *
 *  - `lead_new`: aviso a la inmobiliaria (al agente asignado o, sin asignar, a owner y admins; L03, D6). Sale
 *    del dominio del tenant, con respaldo de SmartProp mientras no esté verificado (RT-09, D17).
 *  - `lead_visitor_confirmation`: confirmación automática al visitante (D6).
 *
 * `activityId` es la actividad `inquiry` que originó el aviso: una segunda consulta de la misma persona suma
 * otra actividad y avisa de nuevo.
 */
export const LEAD_EMAIL_TEMPLATES = ["lead_new", "lead_visitor_confirmation"] as const;
export const LeadEmailTemplateSchema = z.enum(LEAD_EMAIL_TEMPLATES, "La plantilla no es válida");
export type LeadEmailTemplate = z.infer<typeof LeadEmailTemplateSchema>;

export const LeadEmailPayloadSchema = z.strictObject({
  template: LeadEmailTemplateSchema,
  leadId: z.uuid(),
  activityId: z.uuid(),
});
export type LeadEmailPayload = z.infer<typeof LeadEmailPayloadSchema>;

const IDEMPOTENCY_SUFFIX: Readonly<Record<LeadEmailTemplate, string>> = {
  lead_new: "notify-tenant",
  lead_visitor_confirmation: "confirm-visitor",
};

/**
 * Clave de idempotencia del `OutboxJob` (`OutboxJob.idempotencyKey`, único): un solo email por consulta y
 * destinatario aunque el job se reintente o la transacción se repita (FUN-02).
 * Ej.: `lead:<leadId>:inquiry:<activityId>:notify-tenant`. Solo UUID y etiquetas: cabe en los 160 caracteres.
 */
export function leadEmailIdempotencyKey(payload: LeadEmailPayload): string {
  return `lead:${payload.leadId}:inquiry:${payload.activityId}:${IDEMPOTENCY_SUFFIX[payload.template]}`;
}
