"use server";

import {
  MediaOrderSchema,
  MediaRegisterSchema,
  MediaSignRequestSchema,
  MediaSignResponseDtoSchema,
  PropertyMediaDtoSchema,
  UpdateMediaSchema,
  type MediaSignResponseDto,
  type PropertyMediaDto,
} from "@smartprop/shared";
import { z } from "zod";
import { callAction } from "@/lib/api/server/action-call";
import { invalidInput, type ActionResult } from "../types/action-result";

const Id = z.uuid();

/** `POST /properties/:id/media/sign`: la API valida tipo, formato y tamano y firma la subida a la carpeta del tenant. */
export async function signMediaAction(
  propertyId: string,
  input: unknown,
): Promise<ActionResult<MediaSignResponseDto>> {
  const parsed = MediaSignRequestSchema.safeParse(input);
  if (!Id.safeParse(propertyId).success || !parsed.success) return invalidInput();
  return callAction(`/properties/${propertyId}/media/sign`, {
    method: "POST",
    body: parsed.data,
    schema: MediaSignResponseDtoSchema,
  });
}

/** `POST /properties/:id/media`: registra un archivo ya subido (la API lo verifica contra Cloudinary). */
export async function registerMediaAction(
  propertyId: string,
  input: unknown,
): Promise<ActionResult<PropertyMediaDto>> {
  const parsed = MediaRegisterSchema.safeParse(input);
  if (!Id.safeParse(propertyId).success || !parsed.success) return invalidInput();
  return callAction(`/properties/${propertyId}/media`, {
    method: "POST",
    body: parsed.data,
    schema: PropertyMediaDtoSchema,
  });
}

/** `PUT /properties/:id/media/:mediaId`: reemplaza el texto alternativo por idioma. */
export async function updateMediaAltAction(
  propertyId: string,
  mediaId: string,
  input: unknown,
): Promise<ActionResult<PropertyMediaDto>> {
  const parsed = UpdateMediaSchema.safeParse(input);
  if (!Id.safeParse(propertyId).success || !Id.safeParse(mediaId).success || !parsed.success) {
    return invalidInput();
  }
  return callAction(`/properties/${propertyId}/media/${mediaId}`, {
    method: "PUT",
    body: parsed.data,
    schema: PropertyMediaDtoSchema,
  });
}

/** `PUT /properties/:id/media/order`: el orden completo; la portada es la primera imagen. */
export async function reorderMediaAction(
  propertyId: string,
  input: unknown,
): Promise<ActionResult<PropertyMediaDto[]>> {
  const parsed = MediaOrderSchema.safeParse(input);
  if (!Id.safeParse(propertyId).success || !parsed.success) return invalidInput();
  return callAction(`/properties/${propertyId}/media/order`, {
    method: "PUT",
    body: parsed.data,
    schema: z.array(PropertyMediaDtoSchema),
  });
}

/** `DELETE /properties/:id/media/:mediaId`. */
export async function deleteMediaAction(
  propertyId: string,
  mediaId: string,
): Promise<ActionResult<null>> {
  if (!Id.safeParse(propertyId).success || !Id.safeParse(mediaId).success) return invalidInput();
  return callAction(`/properties/${propertyId}/media/${mediaId}`, {
    method: "DELETE",
    schema: z.null(),
  });
}
