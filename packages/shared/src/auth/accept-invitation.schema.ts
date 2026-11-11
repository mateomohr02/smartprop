import { z } from "zod";
import { NewPasswordSchema, OpaqueTokenSchema } from "../common/index.js";

/** `POST /auth/invitations/accept`. */
export const AcceptInvitationSchema = z.object({
  token: OpaqueTokenSchema,
  password: NewPasswordSchema,
});
export type AcceptInvitationInput = z.infer<typeof AcceptInvitationSchema>;
