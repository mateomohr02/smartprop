import { z } from "zod";
import { paginationShape } from "../common/pagination.schema.js";
import { VisitStatusSchema } from "../enums/visit-status.enum.js";

const dayKey = (label: string) => z.iso.date(`${label} no es una fecha válida (AAAA-MM-DD)`);

/**
 * `POST /visits` (D6: "agenda simple desde el lead: fecha, publicación, agente"). `scheduledAt` es un instante
 * UTC en ISO 8601 con zona (`2026-11-20T13:00:00Z`); el panel lo muestra en `Tenant.timezone`. Que la fecha
 * sea futura lo valida la API con el reloj inyectado (`Clock`), no este schema.
 */
export const CreateVisitSchema = z.object({
  leadId: z.uuid("El lead no es válido"),
  /** Publicación que se visita; por defecto la del lead. */
  listingId: z.uuid("La publicación no es válida").nullable().optional(),
  /** Agente que acompaña; por defecto el asignado al lead. */
  agentId: z.uuid("El agente no es válido").nullable().optional(),
  scheduledAt: z.iso.datetime({ offset: true, error: "La fecha de la visita no es válida" }),
});
export type CreateVisit = z.infer<typeof CreateVisitSchema>;

/**
 * `PUT /visits/:id` (propuesta, la arquitectura solo lista `GET/POST /visits`): marcar la visita como
 * realizada o cancelada, o reprogramarla. Una cosa por vez.
 */
export const UpdateVisitSchema = z
  .object({
    status: z.enum(["completed", "canceled"], "El estado de la visita no es válido").optional(),
    scheduledAt: z.iso
      .datetime({ offset: true, error: "La fecha de la visita no es válida" })
      .optional(),
    agentId: z.uuid("El agente no es válido").nullable().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.status === undefined && v.scheduledAt === undefined && v.agentId === undefined) {
      ctx.addIssue({ code: "custom", message: "Indicá al menos un dato para actualizar" });
    }
    if (v.status !== undefined && v.scheduledAt !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["scheduledAt"],
        message: "No se puede reprogramar una visita al marcarla como realizada o cancelada",
      });
    }
  });
export type UpdateVisit = z.infer<typeof UpdateVisitSchema>;

/** `GET /visits`: próximas visitas. Por defecto, las agendadas ordenadas por fecha ascendente. */
export const VisitListQuerySchema = z
  .object({
    ...paginationShape,
    order: z.enum(["asc", "desc"], "El orden no es válido").default("asc"),
    status: VisitStatusSchema.optional(),
    leadId: z.uuid("El lead no es válido").optional(),
    listingId: z.uuid("La publicación no es válida").optional(),
    agentId: z.uuid("El agente no es válido").optional(),
    from: dayKey("La fecha inicial").optional(),
    to: dayKey("La fecha final").optional(),
  })
  .refine((v) => v.from === undefined || v.to === undefined || v.from <= v.to, {
    message: "La fecha inicial no puede ser posterior a la final",
    path: ["from"],
  });
export type VisitListQuery = z.infer<typeof VisitListQuerySchema>;
