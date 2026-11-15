import { z } from "zod";

/**
 * Formulario de "Agendar visita": la fecha y hora se escriben como hora de pared de la inmobiliaria
 * (`<input type="datetime-local">`, sin zona). El componente la convierte a un instante UTC con
 * `Tenant.timezone` y arma el `CreateVisitSchema` de `packages/shared`, que la accion vuelve a validar.
 */
export const VisitFormSchema = z.object({
  when: z
    .string()
    .min(1, "Indicá la fecha y la hora de la visita")
    .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "La fecha de la visita no es válida"),
  /** Vacio = el agente asignado al lead (la API lo decide). */
  agentId: z.string(),
});
export type VisitFormValues = z.infer<typeof VisitFormSchema>;
