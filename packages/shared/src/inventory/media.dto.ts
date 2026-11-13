import { z } from "zod";
import { MediaTypeSchema } from "../enums/media-type.enum.js";
import { AltByLocaleSchema } from "./media.schema.js";

/**
 * Medio de un inmueble. Lista blanca: `url` y `thumbnailUrl` son URLs derivadas de Cloudinary (públicas por
 * diseño, son de avisos); nunca `tenantId` ni datos de la cuenta de Cloudinary. `isCover` es la primera imagen.
 */
export const PropertyMediaDtoSchema = z.object({
  id: z.uuid(),
  type: MediaTypeSchema,
  cloudinaryId: z.string(),
  url: z.url(),
  thumbnailUrl: z.url(),
  position: z.number().int().min(0),
  isCover: z.boolean(),
  altByLocale: AltByLocaleSchema,
});
export type PropertyMediaDto = z.infer<typeof PropertyMediaDtoSchema>;

/**
 * Respuesta de `POST /properties/:id/media/sign`: lo necesario para subir directo a Cloudinary.
 * `apiKey` es la clave pública; el secreto de la cuenta nunca sale de la API.
 * La firma cubre `folder`, `timestamp`, `allowedFormats` y `uploadPreset` si existen.
 */
export const MediaSignResponseDtoSchema = z.object({
  cloudName: z.string(),
  apiKey: z.string(),
  timestamp: z.number().int().positive(),
  signature: z.string(),
  folder: z.string(),
  uploadPreset: z.string().optional(),
  /**
   * Valor firmado de `allowed_formats` de Cloudinary (separado por comas, p. ej. `jpg,png,webp`). Opcional
   * (expand): el cliente DEBE reenviarlo tal cual en la subida cuando viene, o la firma no vale.
   */
  allowedFormats: z.string().min(1).optional(),
  resourceType: z.enum(["image", "video"]),
});
export type MediaSignResponseDto = z.infer<typeof MediaSignResponseDtoSchema>;
