import { z } from "zod";
import { SessionDtoSchema } from "./session.dto.js";

/** Ruta de aterrizaje tras iniciar sesión (L12): superadmin a `/admin`, el resto a `/panel`. */
export const ROLE_HOME_PATHS = {
  superadmin: "/admin",
  owner: "/panel",
  admin: "/panel",
  agent: "/panel",
} as const;
export const RedirectPathSchema = z.enum(["/admin", "/panel"]);
export type RedirectPath = z.infer<typeof RedirectPathSchema>;

/** Login completo: las cookies httpOnly ya se fijaron. */
export const LoginSuccessSchema = z
  .object({
    requiresTwoFactor: z.literal(false),
    redirectTo: RedirectPathSchema,
    session: SessionDtoSchema,
  })
  .refine((r) => r.redirectTo === ROLE_HOME_PATHS[r.session.role], {
    message: "La ruta de redirección no corresponde al rol",
    path: ["redirectTo"],
  });
export type LoginSuccess = z.infer<typeof LoginSuccessSchema>;

/** Contraseña correcta de un superadmin: falta el código TOTP (todavía no hay sesión). */
export const LoginTwoFactorSchema = z.object({
  requiresTwoFactor: z.literal(true),
});
export type LoginTwoFactor = z.infer<typeof LoginTwoFactorSchema>;

export const LoginResponseSchema = z.union([LoginSuccessSchema, LoginTwoFactorSchema]);
export type LoginResponse = z.infer<typeof LoginResponseSchema>;

/** La verificación del código TOTP devuelve el login completo. */
export const TotpVerifyResponseSchema = LoginSuccessSchema;
export type TotpVerifyResponse = LoginSuccess;
