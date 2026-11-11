import { z } from "zod";
import { EmailSchema } from "../common/email.schema.js";
import { PersonNameSchema } from "../common/person-name.schema.js";
import { UserRoleSchema } from "../enums/user-role.enum.js";

/**
 * Usuario tal como sale de la API. Whitelist: nunca incluye `passwordHash` ni `totpSecretEnc`;
 * el schema descarta cualquier campo no declarado. `tenantId` es null solo para `superadmin`.
 */
export const UserDtoSchema = z
  .object({
    id: z.uuid(),
    tenantId: z.uuid().nullable(),
    role: UserRoleSchema,
    email: EmailSchema,
    name: PersonNameSchema,
    isActive: z.boolean(),
  })
  .refine((u) => (u.role === "superadmin") === (u.tenantId === null), {
    message: "Solo el superadmin carece de inmobiliaria",
    path: ["tenantId"],
  });
export type UserDto = z.infer<typeof UserDtoSchema>;
