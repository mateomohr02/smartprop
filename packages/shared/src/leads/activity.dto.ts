import { z } from "zod";
import { LeadLostReasonSchema } from "../enums/lead-lost-reason.enum.js";
import { LeadStatusSchema } from "../enums/lead-status.enum.js";
import { LeadSourceSchema } from "../enums/lead-source.enum.js";
import { UserRefSchema } from "../inventory/listing.dto.js";
import { LEAD_EMAIL_TEMPLATES } from "./email-payload.js";

const dateTime = z.iso.datetime();

/**
 * Línea de tiempo de un lead (P5). `body` puede contener datos personales escritos por el visitante o el
 * agente (modelo-datos §4.3): solo viaja en el panel. `data` es técnico y NUNCA lleva datos personales
 * (`LeadActivity.data`, jsonb): ids, estados y etiquetas.
 *
 * `user` es `null` cuando el autor es el visitante (consulta) o el sistema (correos, vencimientos).
 */
const activityBase = {
  id: z.uuid(),
  body: z.string().nullable(),
  user: UserRefSchema.nullable(),
  createdAt: dateTime,
};

export const LeadActivityDtoSchema = z.discriminatedUnion("type", [
  z.object({
    ...activityBase,
    type: z.literal("inquiry"),
    data: z.object({ source: LeadSourceSchema }).nullable(),
  }),
  z.object({ ...activityBase, type: z.literal("note"), data: z.null() }),
  z.object({ ...activityBase, type: z.literal("call"), data: z.null() }),
  z.object({
    ...activityBase,
    type: z.literal("status_change"),
    data: z.object({
      from: LeadStatusSchema,
      to: LeadStatusSchema,
      lostReason: LeadLostReasonSchema.nullable(),
    }),
  }),
  z.object({
    ...activityBase,
    type: z.literal("visit"),
    data: z.object({
      visitId: z.uuid(),
      event: z.enum(["scheduled", "completed", "canceled", "rescheduled"]),
    }),
  }),
  z.object({
    ...activityBase,
    type: z.literal("email"),
    data: z.object({
      template: z.enum(LEAD_EMAIL_TEMPLATES),
      /** `tenant` = aviso a la inmobiliaria; `visitor` = confirmación al visitante. */
      recipient: z.enum(["tenant", "visitor"]),
    }),
  }),
]);
export type LeadActivityDto = z.infer<typeof LeadActivityDtoSchema>;
