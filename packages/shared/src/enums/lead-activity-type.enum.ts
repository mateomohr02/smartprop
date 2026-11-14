import { z } from "zod";

/** Tipos de actividad de la línea de tiempo de un lead (modelo-datos E04). */
export const LEAD_ACTIVITY_TYPES = [
  "inquiry",
  "note",
  "call",
  "status_change",
  "visit",
  "email",
] as const;
export const LeadActivityTypeSchema = z.enum(
  LEAD_ACTIVITY_TYPES,
  "El tipo de actividad no es válido",
);
export type LeadActivityType = z.infer<typeof LeadActivityTypeSchema>;

/**
 * Tipos que un usuario registra a mano (`POST /leads/:id/activities`). El resto lo genera el sistema:
 * `inquiry` (consulta recibida), `status_change` (transición), `visit` (agenda) y `email` (worker).
 */
export const MANUAL_ACTIVITY_TYPES = ["note", "call"] as const;
export const ManualActivityTypeSchema = z.enum(
  MANUAL_ACTIVITY_TYPES,
  "El tipo de actividad no es válido",
);
export type ManualActivityType = z.infer<typeof ManualActivityTypeSchema>;
