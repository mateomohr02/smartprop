import "server-only";
import {
  ManagedPropertyListDtoSchema,
  PersonDtoSchema,
  PersonListDtoSchema,
  PropertyDtoSchema,
  PropertyListItemDtoSchema,
  PropertyOwnersDtoSchema,
  paginatedSchema,
  type ManagedPropertyListDto,
  type Paginated,
  type PersonDto,
  type PersonListDto,
  type PropertyDto,
  type PropertyListItemDto,
  type PropertyOwnersDto,
} from "@smartprop/shared";
import { authedRequest } from "@/lib/api/server/authed";
import { load, type Loaded } from "../../shared/server/load";

/**
 * Lecturas de G2 y G3 (Server Components) por el cliente autenticado: la sesion vive en cookies httpOnly y la API
 * decide el tenant, la feature `management` y el rol (el CBU solo viaja para dueño y administrador).
 */

const BASE = "/management";

export function loadPeople(queryString: string, returnTo: string): Promise<Loaded<PersonListDto>> {
  return load(() =>
    authedRequest(`${BASE}/people${queryString}`, {
      schema: PersonListDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

export function loadPerson(id: string, returnTo: string): Promise<Loaded<PersonDto>> {
  return load(() =>
    authedRequest(`${BASE}/people/${id}`, {
      schema: PersonDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

export function loadManagedProperties(
  queryString: string,
  returnTo: string,
): Promise<Loaded<ManagedPropertyListDto>> {
  return load(() =>
    authedRequest(`${BASE}/properties/managed${queryString}`, {
      schema: ManagedPropertyListDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

export function loadPropertyOwners(
  propertyId: string,
  returnTo: string,
): Promise<Loaded<PropertyOwnersDto>> {
  return load(() =>
    authedRequest(`${BASE}/properties/${propertyId}/owners`, {
      schema: PropertyOwnersDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

/** Datos del inmueble (direccion, tipo) de la API de propiedades: la ficha de titulares los muestra arriba. */
export function loadPropertySummary(
  propertyId: string,
  returnTo: string,
): Promise<Loaded<PropertyDto>> {
  return load(() =>
    authedRequest(`/properties/${propertyId}`, {
      schema: PropertyDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

/** Inmuebles de la cartera (`GET /properties`): el selector para cargar titulares a uno que todavia no los tiene. */
export function loadPortfolioProperties(
  queryString: string,
  returnTo: string,
): Promise<Loaded<Paginated<PropertyListItemDto>>> {
  return load(() =>
    authedRequest(`/properties${queryString}`, {
      schema: paginatedSchema(PropertyListItemDtoSchema),
      context: "render",
      returnTo,
    }),
  );
}
