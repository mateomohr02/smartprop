"use server";

import {
  CreatePropertySchema,
  DuplicatePropertySchema,
  PropertyDtoSchema,
  UpdatePropertySchema,
  type PropertyDto,
} from "@smartprop/shared";
import { z } from "zod";
import { callAction } from "@/lib/api/server/action-call";
import { invalidInput, type ActionResult } from "../types/action-result";

const Id = z.uuid();

/** `POST /properties` (alta) o `PUT /properties/:id` (reemplazo completo). El `tenantId` sale de la sesion. */
export async function savePropertyAction(
  propertyId: string | null,
  input: unknown,
): Promise<ActionResult<PropertyDto>> {
  if (propertyId === null) {
    const parsed = CreatePropertySchema.safeParse(input);
    if (!parsed.success) return invalidInput();
    return callAction("/properties", {
      method: "POST",
      body: parsed.data,
      schema: PropertyDtoSchema,
    });
  }
  if (!Id.safeParse(propertyId).success) return invalidInput();
  const parsed = UpdatePropertySchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction(`/properties/${propertyId}`, {
    method: "PUT",
    body: parsed.data,
    schema: PropertyDtoSchema,
  });
}

/** `POST /properties/:id/duplicate`: copia el inmueble y deja sus publicaciones como borradores. Las fotos no se copian. */
export async function duplicatePropertyAction(
  propertyId: string,
): Promise<ActionResult<PropertyDto>> {
  if (!Id.safeParse(propertyId).success) return invalidInput();
  const body = DuplicatePropertySchema.parse({ copyMedia: false, includeListing: true });
  return callAction(`/properties/${propertyId}/duplicate`, {
    method: "POST",
    body,
    schema: PropertyDtoSchema,
  });
}
