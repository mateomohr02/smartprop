import { z } from "zod";
import { VisitStatusSchema } from "../enums/visit-status.enum.js";
import { UserRefSchema } from "../inventory/listing.dto.js";
import { ContactRefSchema } from "./contact.schema.js";

/**
 * Visita agendada para el panel (P5, lista de próximas visitas). Lleva el nombre del contacto (dato
 * personal: solo panel). `scheduledAt` es un instante UTC; el panel lo formatea con `Tenant.timezone`.
 */
export const VisitDtoSchema = z.object({
  id: z.uuid(),
  leadId: z.uuid(),
  contact: ContactRefSchema,
  listing: z.object({ id: z.uuid(), title: z.string().nullable() }).nullable(),
  agent: UserRefSchema.nullable(),
  status: VisitStatusSchema,
  scheduledAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
});
export type VisitDto = z.infer<typeof VisitDtoSchema>;
