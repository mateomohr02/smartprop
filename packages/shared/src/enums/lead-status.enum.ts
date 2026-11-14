import { z } from "zod";

/**
 * Estado de un lead (L04, D6). "Visto" no es un estado: es `Lead.seenAt`. `won` es terminal; `lost` se puede
 * reabrir hacia `contacted`. La anonimización a los 24 meses (RN-08) es un dato del contacto
 * (`Contact.anonymizedAt`), no un estado del lead.
 */
export const LEAD_STATUSES = [
  "new",
  "contacted",
  "visit_scheduled",
  "visited",
  "negotiating",
  "won",
  "lost",
] as const;
export const LeadStatusSchema = z.enum(LEAD_STATUSES, "El estado del lead no es válido");
export type LeadStatus = z.infer<typeof LeadStatusSchema>;

/** Destinos válidos de `POST /leads/:id/transition`: `new` solo es el estado de entrada, nunca un destino. */
export const LEAD_TRANSITION_TARGETS = [
  "contacted",
  "visit_scheduled",
  "visited",
  "negotiating",
  "won",
  "lost",
] as const;
export const LeadTransitionTargetSchema = z.enum(
  LEAD_TRANSITION_TARGETS,
  "El destino de la transición no es válido",
);
export type LeadTransitionTarget = z.infer<typeof LeadTransitionTargetSchema>;
