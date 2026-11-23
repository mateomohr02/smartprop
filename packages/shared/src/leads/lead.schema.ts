import { z } from "zod";
import { PersonNameSchema } from "../common/person-name.schema.js";
import { paginationShape, queryBoolean, searchTextSchema } from "../common/pagination.schema.js";
import { defineTableQuery } from "../common/table-query.js";
import { blankToUndefined, multilineText } from "../common/text.schema.js";
import { LEAD_LOST_REASONS, LeadLostReasonSchema } from "../enums/lead-lost-reason.enum.js";
import {
  LEAD_SOURCES,
  LeadSourceSchema,
  ManualLeadSourceSchema,
} from "../enums/lead-source.enum.js";
import {
  LEAD_STATUSES,
  LeadStatusSchema,
  LeadTransitionTargetSchema,
} from "../enums/lead-status.enum.js";
import { ManualActivityTypeSchema } from "../enums/lead-activity-type.enum.js";
import { TRAFFIC_CHANNELS, TrafficChannelSchema } from "../enums/traffic-channel.enum.js";
import { TRAFFIC_PLATFORMS } from "../enums/traffic-platform.enum.js";
import { optionalEmail, optionalRawPhone, requireEmailOrPhone } from "./contact.schema.js";
import { ACTIVITY_BODY_MAX } from "./limits.js";

const nullableUuid = (message: string) => z.uuid(message).nullable().optional();

/**
 * Carga manual (`POST /leads`, P4 "Cargar consulta rápida", D6): solo lo mínimo para que se use. El origen es
 * uno de los manuales; la publicación es opcional. El estado inicial es siempre `new` (L04) y la atribución
 * de tráfico queda vacía (la consulta no vino del sitio).
 */
export const CreateManualLeadSchema = z
  .object({
    name: PersonNameSchema,
    phone: optionalRawPhone,
    email: optionalEmail,
    source: ManualLeadSourceSchema,
    listingId: nullableUuid("La publicación no es válida"),
    /** Agente asignado; si falta, lo decide la API según D6 (agente de la publicación o "sin asignar"). */
    assignedUserId: nullableUuid("El usuario asignado no es válido"),
    /** Texto de la consulta, si el agente quiere dejarlo: se guarda como la actividad `inquiry`. */
    message: z.preprocess(
      blankToUndefined,
      multilineText("El mensaje", ACTIVITY_BODY_MAX).optional(),
    ),
  })
  .superRefine(requireEmailOrPhone);
export type CreateManualLead = z.infer<typeof CreateManualLeadSchema>;

/**
 * `PUT /leads/:id`: reasignar el lead y cambiar la publicación de interés. Solo viajan los campos que se
 * cambian; `null` desasigna (bandeja "sin asignar") o quita la publicación. No cambia el estado (eso es
 * `TransitionLeadSchema`) ni los datos del contacto.
 */
export const UpdateLeadSchema = z
  .object({
    assignedUserId: nullableUuid("El usuario asignado no es válido"),
    listingId: nullableUuid("La publicación no es válida"),
  })
  .refine((v) => v.assignedUserId !== undefined || v.listingId !== undefined, {
    message: "Indicá al menos un dato para actualizar",
  });
export type UpdateLead = z.infer<typeof UpdateLeadSchema>;

/**
 * `POST /leads/:id/transition { to, lostReason? }` (L04). Perder exige el motivo (D6); el resto de los
 * destinos no lo lleva. Si la arista existe y el rol alcanza se resuelve con `checkLeadTransition`.
 */
export const TransitionLeadSchema = z
  .object({
    to: LeadTransitionTargetSchema,
    lostReason: LeadLostReasonSchema.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.to === "lost" && value.lostReason === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["lostReason"],
        message: "Indicá por qué se perdió el lead",
      });
    }
    if (value.to !== "lost" && value.lostReason !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["lostReason"],
        message: "El motivo solo corresponde a un lead perdido",
      });
    }
  });
export type TransitionLead = z.infer<typeof TransitionLeadSchema>;

/** `POST /leads/:id/activities`: una nota o una llamada. Los demás tipos los genera el sistema. */
export const CreateLeadActivitySchema = z.object({
  type: ManualActivityTypeSchema,
  body: multilineText("El texto", ACTIVITY_BODY_MAX),
});
export type CreateLeadActivity = z.infer<typeof CreateLeadActivitySchema>;

export const LEAD_SORT_FIELDS = ["createdAt", "updatedAt"] as const;

/** `assignee`: "mis leads" (`me`), la bandeja sin asignar (`unassigned`) o un usuario puntual. */
export const LEAD_ASSIGNEE_FILTERS = ["me", "unassigned"] as const;
const AssigneeFilterSchema = z.union(
  [z.enum(LEAD_ASSIGNEE_FILTERS), z.uuid()],
  "El filtro de asignación no es válido",
);

const dayKey = (label: string) => z.iso.date(`${label} no es una fecha válida (AAAA-MM-DD)`);

/**
 * D40: columnas de la bandeja de leads (P4) que se pueden ordenar y filtrar en la API. LISTA BLANCA. Sin datos
 * personales del contacto (nombre, email, teléfono): se buscan con `q`, que ya resuelve la API. `assignedUser` y
 * `listing` filtran por UUID (`f.assignedUser=in:<id>`); la bandeja "sin asignar" sigue siendo `assignee=unassigned`.
 */
export const LEAD_TABLE_COLUMNS = {
  status: { type: "enum", values: LEAD_STATUSES },
  source: { type: "enum", values: LEAD_SOURCES },
  channel: { type: "enum", values: TRAFFIC_CHANNELS },
  platform: { type: "enum", values: TRAFFIC_PLATFORMS },
  campaign: { type: "text" },
  lostReason: { type: "enum", values: LEAD_LOST_REASONS },
  assignedUser: { type: "id", sortable: false },
  listing: { type: "id", sortable: false },
  createdAt: { type: "date" },
  updatedAt: { type: "date" },
  firstResponseAt: { type: "date" },
} as const;
export const leadTable = defineTableQuery(LEAD_TABLE_COLUMNS, {
  defaultSort: { field: "createdAt", dir: "desc" },
});

const leadListQueryBase = z.object({
  ...paginationShape,
  q: searchTextSchema,
  status: LeadStatusSchema.optional(),
  source: LeadSourceSchema.optional(),
  channel: TrafficChannelSchema.optional(),
  lostReason: LeadLostReasonSchema.optional(),
  listingId: z.uuid("La publicación no es válida").optional(),
  assignee: AssigneeFilterSchema.optional(),
  /** Solo los que ningún usuario abrió todavía (`seenAt` nulo): la columna ● de P4. */
  unseen: queryBoolean("El filtro de no leídos"),
  from: dayKey("La fecha inicial").optional(),
  to: dayKey("La fecha final").optional(),
});

/**
 * `GET /leads` (P4): filtros de la bandeja y paginación. "Mis leads" es `assignee=me` (el usuario sale de la
 * sesión). `from`/`to` son días del calendario de `Tenant.timezone`, ambos inclusive. D40: suma `sort`
 * (`campo:dir,...`) y `f.<columna>` de `LEAD_TABLE_COLUMNS`, que se combinan con AND con los parámetros anteriores.
 */
export const LeadListQuerySchema = leadTable
  .extend(leadListQueryBase)
  .refine((v) => v.from === undefined || v.to === undefined || v.from <= v.to, {
    message: "La fecha inicial no puede ser posterior a la final",
    path: ["from"],
  });
export type LeadListQuery = z.infer<typeof LeadListQuerySchema>;
