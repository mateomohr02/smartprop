import { NewPasswordSchema } from "@smartprop/shared/common";
import { z } from "zod";

/**
 * Formulario de contraseña nueva (reseteo e invitacion). Reusa `NewPasswordSchema` del contrato y agrega
 * solo la confirmacion, que es un campo de la interfaz y no viaja a la API.
 */
export const NewPasswordFormSchema = z
  .object({
    password: NewPasswordSchema,
    confirm: z.string("Repetí la contraseña").min(1, "Repetí la contraseña"),
  })
  .refine((v) => v.password === v.confirm, {
    message: "Las contraseñas no coinciden",
    path: ["confirm"],
  });
export type NewPasswordFormValues = z.infer<typeof NewPasswordFormSchema>;
