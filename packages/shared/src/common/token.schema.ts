import { z } from "zod";

/** Token opaco de un solo uso (invitación, reseteo). El formato lo decide la API; acá solo se acota. */
export const OpaqueTokenSchema = z
  .string("El token es obligatorio")
  .min(1, "El token es obligatorio")
  .max(512, "El token no es válido");
export type OpaqueToken = z.infer<typeof OpaqueTokenSchema>;
