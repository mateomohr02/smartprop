import { z } from "zod";
import { EmailSchema, PASSWORD_MAX_LENGTH } from "../common/index.js";

/** `POST /auth/login`. No se valida el largo mínimo de la contraseña: el error de credenciales es genérico (T7). */
export const LoginSchema = z.object({
  email: EmailSchema,
  password: z
    .string("La contraseña es obligatoria")
    .min(1, "La contraseña es obligatoria")
    .max(PASSWORD_MAX_LENGTH, "La contraseña no es válida"),
});
export type LoginInput = z.infer<typeof LoginSchema>;
