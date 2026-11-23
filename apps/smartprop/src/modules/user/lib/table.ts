import {
  ASSIGNABLE_ROLES,
  invitationsTable,
  usersTable,
  type InvitationDto,
  type TableState,
  type UserDto,
} from "@smartprop/shared";
import type { ColumnSpec } from "@/components/ui/table-controls";
import { MESSAGES, ROLE_TEXT } from "../messages";

/** Prefijos de la URL: las dos tablas conviven en la pantalla (`u.sort=...`, `i.f.role=in:admin`). */
export const USERS_PREFIX = "u.";
export const INVITATIONS_PREFIX = "i.";

const roleOptions = (roles: readonly (keyof typeof ROLE_TEXT)[]) =>
  roles.map((value) => ({ value, label: ROLE_TEXT[value] }));

export function usersColumns(): ColumnSpec[] {
  const c = MESSAGES.users.columns;
  return [
    { name: "name", label: c.name },
    { name: "email", label: c.email },
    { name: "role", label: c.role, options: roleOptions(["owner", ...ASSIGNABLE_ROLES]) },
    { name: "isActive", label: c.status },
  ];
}

export function invitationsColumns(): ColumnSpec[] {
  const c = MESSAGES.invitations.columns;
  return [
    { name: "name", label: c.name },
    { name: "email", label: c.email },
    { name: "role", label: c.role, options: roleOptions(ASSIGNABLE_ROLES) },
    { name: "expiresAt", label: c.expires },
  ];
}

/** Día AAAA-MM-DD de un instante en la zona de la inmobiliaria (los filtros de fecha son por día, D40). */
export function dayInZone(iso: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Las tablas de usuarios se cargan completas: orden y filtros se aplican acá (`apply` de `packages/shared`). */
export function applyUsers(users: readonly UserDto[], state: TableState): UserDto[] {
  return usersTable.apply(users, state as never, {
    name: (u) => u.name,
    email: (u) => u.email,
    role: (u) => u.role,
    isActive: (u) => u.isActive,
  });
}

export function applyInvitations(
  invitations: readonly InvitationDto[],
  state: TableState,
  timeZone: string,
): InvitationDto[] {
  return invitationsTable.apply(invitations, state as never, {
    name: (i) => i.name,
    email: (i) => i.email,
    role: (i) => i.role,
    expiresAt: (i) => dayInZone(i.expiresAt, timeZone),
  });
}
