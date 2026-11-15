import { z } from "zod";
import { buildPostRevalidationTags } from "../site/revalidate.js";

/**
 * Payload del job `revalidate` de una nota (M7-01, L08). Cumple la lista blanca del outbox: SOLO
 * identificadores y una etiqueta técnica; nada de título, texto ni autor. El tenant sale del contexto del job,
 * nunca del payload. El tipo de job sigue siendo `revalidate` (no se suma un valor al enum del outbox): el
 * handler distingue este payload del de inmuebles (`propertyId`) por la clave `postId`; ambos son estrictos.
 *
 * Tags que invalida (`buildPostRevalidationTags`): `tenant:<id>:posts`, `tenant:<id>:sitemap` y `post:<id>`.
 * Una nota que menciona publicaciones se invalida también cuando CAMBIA UNA PUBLICACIÓN: ese camino ya lo cubre
 * `tenant:<id>:listings` (el detalle de la nota lleva ese tag, ver `PUBLIC_RESOURCE_TAGS.postDetail`).
 */
export const POST_REVALIDATE_EVENTS = [
  "post.created",
  "post.updated",
  "post.published",
  "post.archived",
] as const;
export const PostRevalidateEventSchema = z.enum(POST_REVALIDATE_EVENTS, "El evento no es válido");
export type PostRevalidateEvent = z.infer<typeof PostRevalidateEventSchema>;

export const PostRevalidatePayloadSchema = z.strictObject({
  postId: z.uuid(),
  event: PostRevalidateEventSchema,
});
export type PostRevalidatePayload = z.infer<typeof PostRevalidatePayloadSchema>;

/**
 * Clave de idempotencia del `OutboxJob`: un job por cambio. `version` identifica el cambio (por ejemplo los
 * milisegundos de `Post.updatedAt`); dos ediciones distintas no se pisan y reintentar el mismo job sí es inocuo.
 * Ej.: `revalidate:post.published:<postId>:1763000000000`. ASCII sin espacios: cumple `IdempotencyKeySchema`.
 */
export function postRevalidateIdempotencyKey(
  payload: PostRevalidatePayload,
  version: number,
): string {
  return `revalidate:${payload.event}:${payload.postId}:${version}`;
}

/** Tags que invalida un job de nota. Una sola definición con el sitio (`CacheTagSchema` los acepta todos). */
export function postRevalidateTags(tenantId: string, payload: PostRevalidatePayload): string[] {
  return buildPostRevalidationTags(tenantId, payload.postId);
}
