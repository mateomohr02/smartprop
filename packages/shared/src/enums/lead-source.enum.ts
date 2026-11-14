import { z } from "zod";

/**
 * Origen de un lead (D6): el formulario del sitio (automático) o la carga manual del agente para consultas
 * por WhatsApp, teléfono u oficina. No es la atribución del tráfico (canal/plataforma/campaña).
 */
export const LEAD_SOURCES = ["form", "manual_whatsapp", "manual_phone", "manual_office"] as const;
export const LeadSourceSchema = z.enum(LEAD_SOURCES, "El origen del lead no es válido");
export type LeadSource = z.infer<typeof LeadSourceSchema>;

/** Orígenes que el agente puede elegir en la carga manual (P4): `form` solo lo crea el sitio. */
export const MANUAL_LEAD_SOURCES = ["manual_whatsapp", "manual_phone", "manual_office"] as const;
export const ManualLeadSourceSchema = z.enum(
  MANUAL_LEAD_SOURCES,
  "El origen de la consulta no es válido",
);
export type ManualLeadSource = z.infer<typeof ManualLeadSourceSchema>;
