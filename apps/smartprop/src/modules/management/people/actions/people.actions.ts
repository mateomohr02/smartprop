"use server";

import {
  PersonCreateSchema,
  PersonDtoSchema,
  PersonFromContactSchema,
  PersonListDtoSchema,
  PersonUpdateSchema,
  PropertyOwnersDtoSchema,
  PropertyOwnersReplaceSchema,
  type PersonDto,
  type PropertyOwnersDto,
} from "@smartprop/shared";
import { z } from "zod";
import type { ComboboxSearch } from "@/components/ui/search-combobox";
import { callAction, type CallResult } from "@/lib/api/server/action-call";
import { PEOPLE_MESSAGES } from "../messages";
import { maskedDocumentLabel } from "../lib/person";

const Id = z.uuid();
const BASE = "/management";

function invalid<T>(
  message = "Revisá los datos ingresados.",
  code?: string,
  field?: string,
): CallResult<T> {
  return {
    ok: false,
    kind: "validation",
    statusCode: 422,
    ...(code ? { code } : {}),
    message,
    fieldErrors: field ? [{ field, message }] : [],
  };
}

/**
 * Escrituras de personas (G2) y de titulares del inmueble (G3). Cada accion vuelve a validar con el schema compartido
 * (el navegador no es confiable) y llama a la API por el cliente autenticado: el `tenantId` sale de la sesion, nunca
 * del cuerpo. La API decide la feature, el rol (un agente no envia `cbu` ni `cbuAlias`: 403) y que recurso existe.
 */

/** `POST /management/people`. 409 `PERSON_DUPLICATE` trae `existingId`. */
export async function createPersonAction(input: unknown): Promise<CallResult<PersonDto>> {
  const parsed = PersonCreateSchema.safeParse(input);
  if (!parsed.success) return invalid();
  return callAction(`${BASE}/people`, {
    method: "POST",
    body: parsed.data,
    schema: PersonDtoSchema,
  });
}

/** `PUT /management/people/:id`. */
export async function updatePersonAction(
  personId: string,
  input: unknown,
): Promise<CallResult<PersonDto>> {
  if (!Id.safeParse(personId).success) return invalid();
  const parsed = PersonUpdateSchema.safeParse(input);
  if (!parsed.success) return invalid();
  return callAction(`${BASE}/people/${personId}`, {
    method: "PUT",
    body: parsed.data,
    schema: PersonDtoSchema,
  });
}

/** `POST /management/people/from-contact/:contactId`: nombre, email y telefono salen del contacto, en la API. */
export async function convertContactAction(
  contactId: string,
  input: unknown,
): Promise<CallResult<PersonDto>> {
  if (!Id.safeParse(contactId).success) return invalid();
  const parsed = PersonFromContactSchema.safeParse(input);
  if (!parsed.success) return invalid();
  return callAction(`${BASE}/people/from-contact/${contactId}`, {
    method: "POST",
    body: parsed.data,
    schema: PersonDtoSchema,
  });
}

/** `POST /management/people/:id/archive`. 409 `INVALID_TRANSITION` si tiene relaciones vivas. */
export async function archivePersonAction(personId: string): Promise<CallResult<PersonDto>> {
  if (!Id.safeParse(personId).success) return invalid();
  return callAction(`${BASE}/people/${personId}/archive`, {
    method: "POST",
    schema: PersonDtoSchema,
  });
}

/** `POST /management/people/:id/unarchive`. */
export async function unarchivePersonAction(personId: string): Promise<CallResult<PersonDto>> {
  if (!Id.safeParse(personId).success) return invalid();
  return callAction(`${BASE}/people/${personId}/unarchive`, {
    method: "POST",
    schema: PersonDtoSchema,
  });
}

/**
 * `PUT /management/properties/:propertyId/owners`: reemplazo atomico de los titulares. La regla de los porcentajes
 * (suma exacta de 10.000 bp) sale del schema compartido y se responde como `OWNER_SHARES_INVALID`, igual que la API.
 */
export async function replaceOwnersAction(
  propertyId: string,
  input: unknown,
): Promise<CallResult<PropertyOwnersDto>> {
  if (!Id.safeParse(propertyId).success) return invalid();
  const parsed = PropertyOwnersReplaceSchema.safeParse(input);
  if (!parsed.success) {
    const rule = parsed.error.issues.find(
      (issue) => (issue as { params?: { code?: string } }).params?.code === "OWNER_SHARES_INVALID",
    );
    return rule ? invalid(rule.message, "OWNER_SHARES_INVALID", "owners") : invalid();
  }
  return callAction(`${BASE}/properties/${propertyId}/owners`, {
    method: "PUT",
    body: parsed.data,
    schema: PropertyOwnersDtoSchema,
  });
}

/**
 * Busqueda de personas para elegir un titular (`GET /management/people?q=`). Devuelve el formato del combobox: el
 * documento va enmascarado (es la lista, SEC-38).
 */
export async function searchPeopleAction(query: string): Promise<ComboboxSearch> {
  const text = query.trim().slice(0, 80);
  if (text.length < 2) return { ok: true, items: [] };
  const result = await callAction(`${BASE}/people?q=${encodeURIComponent(text)}&pageSize=10`, {
    schema: PersonListDtoSchema,
  });
  if (!result.ok) return { ok: false, message: PEOPLE_MESSAGES.owners.searchFailed };
  return {
    ok: true,
    items: result.data.items.map((person) => ({
      id: person.id,
      label: person.name,
      ...(person.documentType && person.documentNumberMasked
        ? { detail: maskedDocumentLabel(person.documentType, person.documentNumberMasked) }
        : {}),
    })),
  };
}
