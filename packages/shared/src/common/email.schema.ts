import { z } from "zod";

/** Email normalizado: sin espacios en los bordes y en minúsculas (`User.email`, único global). */
export const EmailSchema = z
  .string("El email es obligatorio")
  .trim()
  .toLowerCase()
  .max(254, "El email es demasiado largo")
  .pipe(z.email("El email no es válido"));
export type Email = z.infer<typeof EmailSchema>;
