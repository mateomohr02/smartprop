import { z } from "zod";
import { NewPasswordSchema, OpaqueTokenSchema } from "../common/index.js";

/** `POST /auth/password/reset`: token de un solo uso que vence a los 30 minutos (T8). */
export const PasswordResetSchema = z.object({
  token: OpaqueTokenSchema,
  password: NewPasswordSchema,
});
export type PasswordResetInput = z.infer<typeof PasswordResetSchema>;
