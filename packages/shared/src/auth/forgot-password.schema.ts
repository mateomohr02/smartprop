import { z } from "zod";
import { EmailSchema } from "../common/email.schema.js";

/** `POST /auth/password/forgot`. */
export const ForgotPasswordSchema = z.object({
  email: EmailSchema,
});
export type ForgotPasswordInput = z.infer<typeof ForgotPasswordSchema>;

/** Mensaje único, exista o no el email (T8: no revela si la cuenta existe). */
export const FORGOT_PASSWORD_MESSAGE =
  "Si el email está registrado, te enviamos las instrucciones para restablecer tu contraseña.";

export const ForgotPasswordResponseSchema = z.object({
  accepted: z.literal(true),
});
export type ForgotPasswordResponse = z.infer<typeof ForgotPasswordResponseSchema>;
