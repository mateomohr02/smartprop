import { z } from "zod";

/**
 * Valores de `app.role` para acceso fuera de un tenant (D20).
 * `aggregator` (D13) no existe en el MVP-A y no debe agregarse sin una decisión nueva.
 */
export const DB_ROLES = ["superadmin", "system"] as const;
export const DbRoleSchema = z.enum(DB_ROLES, "El rol de base de datos no es válido");
export type DbRole = z.infer<typeof DbRoleSchema>;
