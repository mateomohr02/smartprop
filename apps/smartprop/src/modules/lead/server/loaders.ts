import "server-only";
import {
  LeadDetailDtoSchema,
  LeadListDtoSchema,
  ListingListItemDtoSchema,
  UserLookupListResponseSchema,
  paginatedSchema,
  type LeadDetailDto,
  type LeadListDto,
  type ListingListItemDto,
  type UserLookupDto,
} from "@smartprop/shared";
import { ApiError } from "@/lib/api/errors";
import { authedRequest } from "@/lib/api/server/authed";

/**
 * Lecturas de P4 y P5 (Server Components) por el cliente autenticado: la sesion vive en cookies httpOnly y la
 * API decide el tenant y los permisos. `GET /leads/:id` registra la primera apertura (`seenAt`) del lead.
 */

export type Loaded<T> = { ok: true; data: T } | { ok: false; statusCode: number };

/** Atrapa solo los errores de la API: un redirect (sesion, pago) tiene que seguir de largo. */
async function load<T>(read: () => Promise<T>): Promise<Loaded<T>> {
  try {
    return { ok: true, data: await read() };
  } catch (error) {
    if (error instanceof ApiError) return { ok: false, statusCode: error.statusCode };
    throw error;
  }
}

export function loadLeads(queryString: string, returnTo: string): Promise<Loaded<LeadListDto>> {
  return load(() =>
    authedRequest(`/leads${queryString}`, {
      schema: LeadListDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

export function loadLead(id: string, returnTo: string): Promise<Loaded<LeadDetailDto>> {
  return load(() =>
    authedRequest(`/leads/${id}`, { schema: LeadDetailDtoSchema, context: "render", returnTo }),
  );
}

/**
 * Publicaciones para elegir en el filtro y en la carga manual (las 100 mas recientes: el tope de la pagina). Si
 * falla, la pantalla sigue sin ese selector.
 */
export async function loadListingOptions(returnTo: string): Promise<ListingListItemDto[]> {
  const result = await load(() =>
    authedRequest("/listings?pageSize=100", {
      schema: paginatedSchema(ListingListItemDtoSchema),
      context: "render",
      returnTo,
    }),
  );
  return result.ok ? result.data.items : [];
}

/**
 * Compañeros de la inmobiliaria para reasignar un lead y filtrar por "Asignado" (`GET /users/lookup`: solo `id` y
 * `name` de los activos; lo leen owner, admin y agent). Si falla, el selector sigue sin esas opciones y la API
 * decide en cada cambio.
 */
export async function loadUserLookup(returnTo: string): Promise<UserLookupDto[]> {
  const result = await load(() =>
    authedRequest("/users/lookup", {
      schema: UserLookupListResponseSchema,
      context: "render",
      returnTo,
    }),
  );
  return result.ok ? result.data : [];
}
