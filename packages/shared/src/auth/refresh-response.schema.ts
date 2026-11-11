import { z } from "zod";
import { SessionDtoSchema } from "./session.dto.js";

/** `POST /auth/refresh`: los tokens rotan en cookies httpOnly; el cuerpo solo devuelve la sesión. */
export const RefreshResponseSchema = z.object({
  session: SessionDtoSchema,
});
export type RefreshResponse = z.infer<typeof RefreshResponseSchema>;
