import { z } from "zod";

/** Caracteres de control (C0, DEL y C1): no tienen lugar en un nombre de persona. */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001F\u007F-\u009F]/;

/** Nombre de persona (`User.name`, `Invitation.name`): sin espacios en los bordes, 1 a 120 caracteres. Dato personal. */
export const PersonNameSchema = z
  .string("El nombre es obligatorio")
  .trim()
  .min(1, "El nombre es obligatorio")
  .max(120, "El nombre no puede superar los 120 caracteres")
  .refine((v) => !CONTROL_CHARS.test(v), "El nombre contiene caracteres no permitidos");
export type PersonName = z.infer<typeof PersonNameSchema>;
