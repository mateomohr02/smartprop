import { z } from "zod";
import { NewPasswordSchema, OpaqueTokenSchema } from "../common/index.js";

/** `POST /auth/invitations/accept`. El nombre no se pide: llega en la invitación (`Invitation.name`). */
export const AcceptInvitationSchema = z.object({
  token: OpaqueTokenSchema,
  password: NewPasswordSchema,
});
export type AcceptInvitationInput = z.infer<typeof AcceptInvitationSchema>;
