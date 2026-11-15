import { z } from "zod";
import { PersonNameSchema } from "../common/person-name.schema.js";

/**
 * `GET /users/lookup` (reasignar un lead, elegir agente): solo `id` y `name` de los usuarios ACTIVOS del mismo
 * tenant. Sin email, rol ni estado; lo leen owner, admin y agent (a diferencia de `GET /users`, solo gestión).
 * La lista blanca es el contrato: el schema descarta cualquier otro campo.
 */
export const UserLookupDtoSchema = z.object({
  id: z.uuid(),
  name: PersonNameSchema,
});
export type UserLookupDto = z.infer<typeof UserLookupDtoSchema>;

/** `data` de `GET /users/lookup`: la lista de usuarios activos. */
export const UserLookupListResponseSchema = z.array(UserLookupDtoSchema);
export type UserLookupListResponse = z.infer<typeof UserLookupListResponseSchema>;
