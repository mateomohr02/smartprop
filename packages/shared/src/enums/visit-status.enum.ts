import { z } from "zod";

/**
 * Estado de una visita agendada (D6, L04: "visita realizada" y "visita cancelada"). El diccionario de datos
 * no lista los campos de `Visit`; estos valores se derivan de L04 (ver el informe de M5-01).
 */
export const VISIT_STATUSES = ["scheduled", "completed", "canceled"] as const;
export const VisitStatusSchema = z.enum(VISIT_STATUSES, "El estado de la visita no es válido");
export type VisitStatus = z.infer<typeof VisitStatusSchema>;
