import { z } from "zod";
import { PersonNameSchema } from "../common/person-name.schema.js";
import { AssignableRoleSchema } from "../enums/user-role.enum.js";

/** `PUT /users/:id`: cambia el rol. Desactivar va por `POST /users/:id/deactivate`; el dueño solo se transfiere. */
export const UpdateUserSchema = z
  .object({
    role: AssignableRoleSchema.optional(),
    name: PersonNameSchema.optional(),
  })
  .refine((v) => v.role !== undefined || v.name !== undefined, "No hay nada para actualizar");
export type UpdateUserInput = z.infer<typeof UpdateUserSchema>;
