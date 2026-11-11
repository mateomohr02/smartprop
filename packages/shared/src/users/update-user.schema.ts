import { z } from "zod";
import { AssignableRoleSchema } from "../enums/user-role.enum.js";

/** `PUT /users/:id`: cambia el rol. Desactivar va por `POST /users/:id/deactivate`; el dueño solo se transfiere. */
export const UpdateUserSchema = z
  .object({
    role: AssignableRoleSchema.optional(),
  })
  .refine((v) => v.role !== undefined, "No hay nada para actualizar");
export type UpdateUserInput = z.infer<typeof UpdateUserSchema>;
