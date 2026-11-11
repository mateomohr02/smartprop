import { z } from "zod";
import { EmailSchema } from "../common/email.schema.js";
import { AssignableRoleSchema } from "../enums/user-role.enum.js";

/** `POST /users`: invita a un usuario. El dueño es único (D10), por eso solo `admin` o `agent`. */
export const InviteUserSchema = z.object({
  email: EmailSchema,
  role: AssignableRoleSchema,
});
export type InviteUserInput = z.infer<typeof InviteUserSchema>;
