import { z } from "zod";
import { UserRoleSchema } from "../enums/user-role.enum.js";
import { TenantDtoSchema } from "../tenants/tenant.dto.js";
import { UserDtoSchema } from "../users/user.dto.js";

/** Sesión actual: usuario, inmobiliaria (null para superadmin) y rol. */
export const SessionDtoSchema = z
  .object({
    user: UserDtoSchema,
    tenant: TenantDtoSchema.nullable(),
    role: UserRoleSchema,
  })
  .refine((s) => s.role === s.user.role, {
    message: "El rol de la sesión no coincide con el del usuario",
    path: ["role"],
  })
  .refine((s) => (s.tenant === null) === (s.user.role === "superadmin"), {
    message: "Solo el superadmin carece de inmobiliaria",
    path: ["tenant"],
  })
  .refine((s) => s.tenant === null || s.tenant.id === s.user.tenantId, {
    message: "La inmobiliaria de la sesión no coincide con la del usuario",
    path: ["tenant"],
  });
export type SessionDto = z.infer<typeof SessionDtoSchema>;
