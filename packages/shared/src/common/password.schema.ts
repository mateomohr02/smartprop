import { z } from "zod";

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;

/** Contraseña nueva (invitación, reseteo): mínimo 10 caracteres (`User.passwordHash`). No se normaliza. */
export const NewPasswordSchema = z
  .string("La contraseña es obligatoria")
  .min(PASSWORD_MIN_LENGTH, `La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres`)
  .max(PASSWORD_MAX_LENGTH, `La contraseña no puede superar ${PASSWORD_MAX_LENGTH} caracteres`);
export type NewPassword = z.infer<typeof NewPasswordSchema>;
