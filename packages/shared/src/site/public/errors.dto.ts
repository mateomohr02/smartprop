import { z } from "zod";
import { ApiFailSchema } from "../../http/api-response.schema.js";

/**
 * Errores públicos de una publicación (D1.3, FUN-05). 404 `NOT_FOUND`: no existe, está pausada, es borrador,
 * no tiene traducción pública en ese idioma o es de otro tenant (indistinguibles a propósito). 410
 * `LISTING_GONE`: publicación cerrada (vendida o alquilada); el cuerpo NO dice el motivo ni sugiere otras
 * propiedades (decisión del alumno, S4). Ninguno lleva `errors`.
 */
export const PublicNotFoundResponseSchema = ApiFailSchema.omit({ errors: true }).extend({
  code: z.literal("NOT_FOUND"),
});
export type PublicNotFoundResponse = z.infer<typeof PublicNotFoundResponseSchema>;

export const PublicGoneResponseSchema = ApiFailSchema.omit({ errors: true }).extend({
  code: z.literal("LISTING_GONE"),
});
export type PublicGoneResponse = z.infer<typeof PublicGoneResponseSchema>;

/** Códigos HTTP del detalle público. */
export const PUBLIC_LISTING_HTTP_STATUS = { ok: 200, not_found: 404, gone: 410 } as const;
