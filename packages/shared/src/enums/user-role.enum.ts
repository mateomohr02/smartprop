import { z } from "zod";

/** Roles de usuario (D10). `superadmin` es global de Smart Business; el resto pertenece a un tenant. */
export const USER_ROLES = ["superadmin", "owner", "admin", "agent"] as const;
export const UserRoleSchema = z.enum(USER_ROLES, "El rol no es válido");
export type UserRole = z.infer<typeof UserRoleSchema>;

/** Roles que se pueden asignar al invitar o editar un usuario: el dueño es único y solo se transfiere. */
export const ASSIGNABLE_ROLES = ["admin", "agent"] as const;
export const AssignableRoleSchema = z.enum(ASSIGNABLE_ROLES, "El rol no es válido");
export type AssignableRole = z.infer<typeof AssignableRoleSchema>;
