import { defineTableQuery } from "../common/table-query.js";
import { ASSIGNABLE_ROLES } from "../enums/user-role.enum.js";

/**
 * D40: tablas de Usuarios del panel. Se cargan COMPLETAS (la inmobiliaria tiene pocos usuarios), así que filtran
 * y ordenan en el cliente con `usersTable.apply(...)`; la URL usa el mismo formato (`sort`, `f.<columna>`) que las
 * tablas paginadas en el servidor. Los nombres son los de `UserDto` e `InvitationDto`. LISTA BLANCA.
 */
export const USER_TABLE_COLUMNS = {
  name: { type: "text" },
  email: { type: "text" },
  role: { type: "enum", values: ["owner", ...ASSIGNABLE_ROLES] },
  isActive: { type: "boolean" },
} as const;
export const usersTable = defineTableQuery(USER_TABLE_COLUMNS, {
  defaultSort: { field: "name", dir: "asc" },
});

export const INVITATION_TABLE_COLUMNS = {
  name: { type: "text" },
  email: { type: "text" },
  role: { type: "enum", values: ASSIGNABLE_ROLES },
  expiresAt: { type: "date" },
} as const;
export const invitationsTable = defineTableQuery(INVITATION_TABLE_COLUMNS, {
  defaultSort: { field: "expiresAt", dir: "asc" },
});
