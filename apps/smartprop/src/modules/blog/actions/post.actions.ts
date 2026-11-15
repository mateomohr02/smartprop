"use server";

import {
  CreatePostSchema,
  ListingListItemDtoSchema,
  MediaSignResponseDtoSchema,
  PostDetailDtoSchema,
  PostMediaSignRequestSchema,
  PostTransitionSchema,
  paginatedSchema,
  type ListingListItemDto,
  type MediaSignResponseDto,
  type PostDetailDto,
} from "@smartprop/shared";
import { z } from "zod";
import { callAction } from "@/lib/api/server/action-call";
import { invalidInput, type ActionResult } from "../types/action-result";

const Id = z.uuid();

/**
 * `POST /posts` (nota nueva, nace borrador) o `PUT /posts/:id`. El cuerpo se vuelve a validar con el schema
 * compartido: el navegador no es confiable. El `tenantId` nunca viaja: la API lo toma de la sesion. El documento
 * lo normaliza la API (lista blanca de nodos); aca solo se manda lo que paso la misma validacion.
 */
export async function savePostAction(
  postId: string | null,
  input: unknown,
): Promise<ActionResult<PostDetailDto>> {
  const parsed = CreatePostSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  if (postId === null) {
    return callAction("/posts", { method: "POST", body: parsed.data, schema: PostDetailDtoSchema });
  }
  if (!Id.safeParse(postId).success) return invalidInput();
  return callAction(`/posts/${postId}`, {
    method: "PUT",
    body: parsed.data,
    schema: PostDetailDtoSchema,
  });
}

/**
 * `POST /posts/:id/transition { to }`. La API decide las aristas (409 `INVALID_TRANSITION`), el rol (403) y que la
 * nota se pueda publicar (422 `PUBLISH_VALIDATION_FAILED` con la lista por campo).
 */
export async function transitionPostAction(
  postId: string,
  input: unknown,
): Promise<ActionResult<PostDetailDto>> {
  const parsed = PostTransitionSchema.safeParse(input);
  if (!Id.safeParse(postId).success || !parsed.success) return invalidInput();
  return callAction(`/posts/${postId}/transition`, {
    method: "POST",
    body: parsed.data,
    schema: PostDetailDtoSchema,
  });
}

/**
 * `POST /posts/media/sign`: firma de subida directa a Cloudinary. La carpeta (`smartprop/<tenant>/blog`) la fija la
 * API desde la sesion; solo imagenes.
 */
export async function signPostMediaAction(
  input: unknown,
): Promise<ActionResult<MediaSignResponseDto>> {
  const parsed = PostMediaSignRequestSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  return callAction("/posts/media/sign", {
    method: "POST",
    body: parsed.data,
    schema: MediaSignResponseDtoSchema,
  });
}

/** Publicaciones del tenant para mencionar en la nota (`GET /listings?q=`). La API filtra por la sesion. */
export async function searchListingsAction(
  query: string,
): Promise<ActionResult<ListingListItemDto[]>> {
  const text = query.trim();
  if (text.length < 2 || text.length > 80) return invalidInput();
  const result = await callAction(`/listings?q=${encodeURIComponent(text)}&pageSize=10`, {
    schema: paginatedSchema(ListingListItemDtoSchema),
  });
  return result.ok ? { ok: true, data: result.data.items } : result;
}
