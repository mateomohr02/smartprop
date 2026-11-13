import "server-only";
import {
  AmenityDtoSchema,
  ListingDetailDtoSchema,
  ListingListItemDtoSchema,
  PropertyDtoSchema,
  PropertyTypeDtoSchema,
  RoomTypeDtoSchema,
  UserDtoSchema,
  paginatedSchema,
  type AmenityDto,
  type ListingDetailDto,
  type ListingListItemDto,
  type Paginated,
  type PropertyDto,
  type PropertyTypeDto,
  type RoomTypeDto,
  type UserDto,
  type UserRole,
} from "@smartprop/shared";
import { z } from "zod";
import { ApiError } from "@/lib/api/errors";
import { authedRequest } from "@/lib/api/server/authed";

/**
 * Lecturas de las pantallas P2 y P3 (Server Components). Cada una pasa por el cliente autenticado: la
 * sesion vive en cookies httpOnly y la API decide el tenant y los permisos. Si la sesion vencio, el
 * cliente redirige a renovarla y vuelve a `returnTo`.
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

export function loadListings(
  queryString: string,
  returnTo: string,
): Promise<Loaded<Paginated<ListingListItemDto>>> {
  return load(() =>
    authedRequest(`/listings${queryString}`, {
      schema: paginatedSchema(ListingListItemDtoSchema),
      context: "render",
      returnTo,
    }),
  );
}

export interface Catalogs {
  propertyTypes: PropertyTypeDto[];
  amenities: AmenityDto[];
  roomTypes: RoomTypeDto[];
}

export async function loadCatalogs(returnTo: string): Promise<Loaded<Catalogs>> {
  return load(async () => {
    const read = <T>(path: string, item: z.ZodType<T>) =>
      authedRequest(path, { schema: z.array(item), context: "render", returnTo });
    const [propertyTypes, amenities, roomTypes] = await Promise.all([
      read("/catalog/property-types", PropertyTypeDtoSchema),
      read("/catalog/amenities", AmenityDtoSchema),
      read("/catalog/room-types", RoomTypeDtoSchema),
    ]);
    return { propertyTypes, amenities, roomTypes };
  });
}

/**
 * Usuarios activos para elegir al agente responsable. `GET /users` es solo de owner y admin: para un agente
 * no se pide (la API respondería 403) y el selector no se muestra.
 */
export async function loadAgents(role: UserRole, returnTo: string): Promise<UserDto[]> {
  if (role !== "owner" && role !== "admin") return [];
  const result = await load(() =>
    authedRequest("/users", { schema: z.array(UserDtoSchema), context: "render", returnTo }),
  );
  return result.ok ? result.data.filter((user) => user.isActive) : [];
}

export function loadProperty(id: string, returnTo: string): Promise<Loaded<PropertyDto>> {
  return load(() =>
    authedRequest(`/properties/${id}`, { schema: PropertyDtoSchema, context: "render", returnTo }),
  );
}

export function loadListing(id: string, returnTo: string): Promise<Loaded<ListingDetailDto>> {
  return load(() =>
    authedRequest(`/listings/${id}`, {
      schema: ListingDetailDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}
