import { z } from "zod";
import { EmailSchema } from "../common/email.schema.js";
import { PersonNameSchema } from "../common/person-name.schema.js";
import { AssignableRoleSchema } from "../enums/user-role.enum.js";

/**
 * Invitación tal como sale de `POST /users` y `GET /users/invitations` (D21.4). Whitelist: nunca incluye
 * el token, su hash ni `tenantId`; el schema descarta cualquier campo no declarado. Hoy solo se listan
 * las pendientes (sin aceptar ni vencer), por eso `status` es siempre `pending`.
 */
export const InvitationDtoSchema = z.object({
  id: z.uuid(),
  email: EmailSchema,
  name: PersonNameSchema,
  role: AssignableRoleSchema,
  status: z.literal("pending", "El estado de la invitación no es válido"),
  expiresAt: z.iso.datetime({ message: "La fecha de vencimiento no es válida" }),
});
export type InvitationDto = z.infer<typeof InvitationDtoSchema>;

/** `GET /users/invitations`: el `data` es la lista de invitaciones pendientes. */
export const InvitationListResponseSchema = z.array(InvitationDtoSchema);
export type InvitationListResponse = z.infer<typeof InvitationListResponseSchema>;

/** `POST /users` (201): devuelve la invitación creada. */
export const InviteUserResponseSchema = InvitationDtoSchema;
export type InviteUserResponse = z.infer<typeof InviteUserResponseSchema>;

/**
 * `POST /users/invitations/:id/resend` (200): la invitación reenviada, igual que la lista. `expiresAt` no cambia (es el
 * vencimiento de la invitación, no el del enlace). Sin cuerpo en el pedido. 404 si es de otro tenant o no existe; 409
 * `INVITATION_ALREADY_ACCEPTED` o `INVITATION_EXPIRED`; 429 si se excede el límite de envíos.
 */
export const ResendInvitationResponseSchema = InvitationDtoSchema;
export type ResendInvitationResponse = z.infer<typeof ResendInvitationResponseSchema>;
