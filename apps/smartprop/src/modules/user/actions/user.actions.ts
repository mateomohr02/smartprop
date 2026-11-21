"use server";

import {
  InvitationDtoSchema,
  InviteUserSchema,
  UpdateUserSchema,
  UserDtoSchema,
  type InvitationDto,
  type UserDto,
} from "@smartprop/shared";
import { z } from "zod";
import { callAction } from "@/lib/api/server/action-call";
import {
  TransferOwnershipBodySchema,
  TransferOwnershipResultSchema,
  type TransferOwnershipResult,
} from "../schemas/transfer-ownership.schema";
import { invalidInput, type ActionResult } from "../types/action-result";

const Id = z.uuid();

/**
 * Escrituras de la gestion de usuarios. Cada accion vuelve a validar con el schema compartido y llama a la API por
 * el cliente autenticado: el `tenantId` sale de la sesion, nunca del cuerpo. La API decide los permisos.
 */

/** `POST /users`: invita a un admin o agente (nunca al dueño: D10). */
export async function inviteUserAction(input: unknown): Promise<ActionResult<InvitationDto>> {
  const parsed = InviteUserSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction("/users", { method: "POST", body: parsed.data, schema: InvitationDtoSchema });
}

/** `PUT /users/:id`: cambia el rol. */
export async function changeUserRoleAction(
  userId: string,
  input: unknown,
): Promise<ActionResult<UserDto>> {
  if (!Id.safeParse(userId).success) return invalidInput();
  const parsed = UpdateUserSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction(`/users/${userId}`, {
    method: "PUT",
    body: parsed.data,
    schema: UserDtoSchema,
  });
}

/** `POST /users/:id/deactivate`: desactiva y cierra todas sus sesiones. */
export async function deactivateUserAction(userId: string): Promise<ActionResult<UserDto>> {
  if (!Id.safeParse(userId).success) return invalidInput();
  return callAction(`/users/${userId}/deactivate`, { method: "POST", schema: UserDtoSchema });
}

/** `POST /tenant/transfer-ownership`: solo el dueño, con su contraseña. Cierra la sesion del dueño anterior. */
export async function transferOwnershipAction(
  input: unknown,
): Promise<ActionResult<TransferOwnershipResult>> {
  const parsed = TransferOwnershipBodySchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction("/tenant/transfer-ownership", {
    method: "POST",
    body: parsed.data,
    schema: TransferOwnershipResultSchema,
  });
}
