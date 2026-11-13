"use server";

import {
  CreateListingSchema,
  ListingDtoSchema,
  ListingTransitionSchema,
  UpdateListingSchema,
  type ListingDto,
} from "@smartprop/shared";
import { z } from "zod";
import { callAction } from "@/lib/api/server/action-call";
import { invalidInput, type ActionResult } from "../types/action-result";

const Id = z.uuid();

/**
 * `POST /listings` (borrador nuevo de un inmueble) o `PUT /listings/:id`. Si falta algun dato para publicar no
 * pasa nada: el borrador admite precio vacio y descripcion corta; eso se exige en `transitionListingAction`.
 */
export async function saveListingAction(
  listingId: string | null,
  propertyId: string,
  input: unknown,
): Promise<ActionResult<ListingDto>> {
  if (listingId === null) {
    const parsed = CreateListingSchema.safeParse(
      typeof input === "object" && input !== null ? { ...input, propertyId } : input,
    );
    if (!parsed.success) return invalidInput();
    return callAction("/listings", { method: "POST", body: parsed.data, schema: ListingDtoSchema });
  }
  if (!Id.safeParse(listingId).success) return invalidInput();
  const parsed = UpdateListingSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction(`/listings/${listingId}`, {
    method: "PUT",
    body: parsed.data,
    schema: ListingDtoSchema,
  });
}

/**
 * `POST /listings/:id/transition { to, reason? }` (L02). La API decide el rol (403 para el agente que cierra),
 * `PUBLISH_VALIDATION_FAILED` (422, con la lista por campo) y `LISTING_CLOSED`/`INVALID_TRANSITION` (409).
 */
export async function transitionListingAction(
  listingId: string,
  input: unknown,
): Promise<ActionResult<ListingDto>> {
  if (!Id.safeParse(listingId).success) return invalidInput();
  const parsed = ListingTransitionSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction(`/listings/${listingId}/transition`, {
    method: "POST",
    body: parsed.data,
    schema: ListingDtoSchema,
  });
}

/** `DELETE /listings/:id`: solo borradores y solo owner/admin (la API responde 403 al agente). */
export async function deleteListingAction(listingId: string): Promise<ActionResult<null>> {
  if (!Id.safeParse(listingId).success) return invalidInput();
  return callAction(`/listings/${listingId}`, { method: "DELETE", schema: z.null() });
}
