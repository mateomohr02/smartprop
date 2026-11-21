import "server-only";
import {
  InvitationListResponseSchema,
  UserDtoSchema,
  type InvitationDto,
  type UserDto,
} from "@smartprop/shared";
import { z } from "zod";
import { ApiError } from "@/lib/api/errors";
import { authedRequest } from "@/lib/api/server/authed";

/**
 * Lecturas de la pantalla de usuarios (Server Components) por el cliente autenticado. Solo dueño y admin las
 * pueden hacer (D10): al agente la API le responde 403, y la pantalla lo trata como una pagina inexistente.
 */

export type Loaded<T> = { ok: true; data: T } | { ok: false; statusCode: number };

async function load<T>(read: () => Promise<T>): Promise<Loaded<T>> {
  try {
    return { ok: true, data: await read() };
  } catch (error) {
    if (error instanceof ApiError) return { ok: false, statusCode: error.statusCode };
    throw error;
  }
}

/** `GET /users`: activos e inactivos del tenant. */
export function loadUsers(returnTo: string): Promise<Loaded<UserDto[]>> {
  return load(() =>
    authedRequest("/users", { schema: z.array(UserDtoSchema), context: "render", returnTo }),
  );
}

/** `GET /users/invitations`: invitaciones pendientes (sin aceptar ni vencer). */
export function loadInvitations(returnTo: string): Promise<Loaded<InvitationDto[]>> {
  return load(() =>
    authedRequest("/users/invitations", {
      schema: InvitationListResponseSchema,
      context: "render",
      returnTo,
    }),
  );
}
