import { z } from "zod";

/** Motivo de pérdida de un lead (D6, L04): obligatorio al pasar a `lost`. Se usa en métricas (motivos de pérdida). */
export const LEAD_LOST_REASONS = [
  "price",
  "location",
  "financing",
  "no_response",
  "went_elsewhere",
  "other",
] as const;
export const LeadLostReasonSchema = z.enum(LEAD_LOST_REASONS, "El motivo de pérdida no es válido");
export type LeadLostReason = z.infer<typeof LeadLostReasonSchema>;
