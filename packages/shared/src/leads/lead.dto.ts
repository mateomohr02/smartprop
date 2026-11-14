import { z } from "zod";
import { LeadLostReasonSchema } from "../enums/lead-lost-reason.enum.js";
import { LeadSourceSchema } from "../enums/lead-source.enum.js";
import { LeadStatusSchema } from "../enums/lead-status.enum.js";
import { ListingLocaleSchema } from "../enums/listing-locale.enum.js";
import { MetricPageTypeSchema } from "../enums/metric-page-type.enum.js";
import { TrafficChannelSchema } from "../enums/traffic-channel.enum.js";
import { TrafficPlatformSchema } from "../enums/traffic-platform.enum.js";
import { UserRefSchema } from "../inventory/listing.dto.js";
import { paginatedSchema } from "../inventory/paginated.dto.js";
import { LeadActivityDtoSchema } from "./activity.dto.js";
import { ConsentDtoSchema } from "./consent.schema.js";
import { ContactDtoSchema, ContactRefSchema } from "./contact.schema.js";
import { VisitDtoSchema } from "./visit.dto.js";

const dateTime = z.iso.datetime();

/**
 * Lead para el panel. TODOS los DTOs de este archivo son del panel: llevan datos personales del contacto
 * (🔴) y no se devuelven nunca al sitio, al superadmin (SEC-11) ni a un log. Lista blanca: sin `tenantId` ni
 * `visitorDayHash` (el hash diario es interno, D3).
 *
 * La atribución (`channel`, `platform`, `campaign`) es `null` en las cargas manuales: la consulta no vino del
 * sitio. `seenAt` nulo = nadie abrió el lead todavía (columna ● de P4).
 */
const leadListItemShape = {
  id: z.uuid(),
  contact: ContactRefSchema,
  listing: z.object({ id: z.uuid(), title: z.string().nullable() }).nullable(),
  source: LeadSourceSchema,
  channel: TrafficChannelSchema.nullable(),
  platform: TrafficPlatformSchema.nullable(),
  campaign: z.string().nullable(),
  assignedUser: UserRefSchema.nullable(),
  status: LeadStatusSchema,
  lostReason: LeadLostReasonSchema.nullable(),
  seenAt: dateTime.nullable(),
  firstResponseAt: dateTime.nullable(),
  createdAt: dateTime,
  updatedAt: dateTime,
};

/** Fila de `GET /leads` (P4). Sin email ni teléfono: solo el nombre del contacto. */
export const LeadListItemDtoSchema = z.object(leadListItemShape);
export type LeadListItemDto = z.infer<typeof LeadListItemDtoSchema>;

/** `GET /leads` paginado. */
export const LeadListDtoSchema = paginatedSchema(LeadListItemDtoSchema);
export type LeadListDto = z.infer<typeof LeadListDtoSchema>;

/**
 * `GET /leads/:id` (P5): el lead con su contacto completo, atribución, consentimiento, línea de tiempo (más
 * antigua primero) y visitas. Es la respuesta de `POST /leads`, `PUT /leads/:id` y `POST /leads/:id/transition`.
 */
export const LeadDetailDtoSchema = z.object({
  ...leadListItemShape,
  contact: ContactDtoSchema,
  landingPageType: MetricPageTypeSchema.nullable(),
  locale: ListingLocaleSchema.nullable(),
  consent: ConsentDtoSchema.nullable(),
  activities: z.array(LeadActivityDtoSchema),
  visits: z.array(VisitDtoSchema),
});
export type LeadDetailDto = z.infer<typeof LeadDetailDtoSchema>;

/** `POST /visits` y `GET /visits` paginado (lista de próximas visitas). */
export const VisitListDtoSchema = paginatedSchema(VisitDtoSchema);
export type VisitListDto = z.infer<typeof VisitListDtoSchema>;
