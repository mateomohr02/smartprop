import { z } from "zod";
import { ListingLocaleSchema } from "../enums/listing-locale.enum.js";
import {
  ALT_TEXT_MAX,
  MAX_MEDIA_PER_PROPERTY,
  MEDIA_MAX_BYTES,
  MEDIA_MIME_TYPES,
} from "./limits.js";

/**
 * Tipos de medio que se suben a Cloudinary con firma de la API. `tour` (recorrido virtual) no se sube:
 * queda fuera de la firma y del registro hasta que se defina dónde se guarda su URL.
 */
export const UPLOADABLE_MEDIA_TYPES = ["image", "video", "floorplan"] as const;
export const UploadableMediaTypeSchema = z.enum(
  UPLOADABLE_MEDIA_TYPES,
  "El tipo de medio no se puede subir",
);
export type UploadableMediaType = z.infer<typeof UploadableMediaTypeSchema>;

/** Texto alternativo por idioma (SEO y accesibilidad, D1.4). Obligatorio en la portada para publicar. */
export const AltByLocaleSchema = z.partialRecord(
  ListingLocaleSchema,
  z
    .string("El texto alternativo debe ser texto")
    .trim()
    .min(1, "El texto alternativo no puede estar vacío")
    .max(ALT_TEXT_MAX, `El texto alternativo no puede superar los ${ALT_TEXT_MAX} caracteres`),
);
export type AltByLocale = z.infer<typeof AltByLocaleSchema>;

const ALL_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "video/mp4",
] as const satisfies readonly string[];

/**
 * `POST /properties/:id/media/sign`: pide la firma para que el navegador suba directo a Cloudinary.
 * La API valida tipo, formato y tamaño antes de firmar.
 */
export const MediaSignRequestSchema = z
  .object({
    type: UploadableMediaTypeSchema,
    contentType: z.enum(ALL_MIME_TYPES, "Solo se admiten archivos jpg, png, webp o mp4"),
    sizeBytes: z
      .number("El tamaño debe ser un número")
      .int("El tamaño debe ser un número entero")
      .positive("El archivo está vacío"),
  })
  .superRefine((value, ctx) => {
    const allowed: readonly string[] = MEDIA_MIME_TYPES[value.type];
    if (!allowed.includes(value.contentType)) {
      ctx.addIssue({
        code: "custom",
        path: ["contentType"],
        message: "El formato del archivo no corresponde al tipo de medio",
      });
    }
    const max = MEDIA_MAX_BYTES[value.type];
    if (value.sizeBytes > max) {
      ctx.addIssue({
        code: "custom",
        path: ["sizeBytes"],
        message: `El archivo no puede superar los ${Math.floor(max / (1024 * 1024))} MB`,
      });
    }
  });
export type MediaSignRequest = z.infer<typeof MediaSignRequestSchema>;

/** Identificador público de Cloudinary: caracteres seguros y con carpeta (`<tenant>/<archivo>`).
 * Ningún segmento puede ser `.` ni `..` (path traversal) ni estar vacío. */
export const CLOUDINARY_ID_REGEX = /^[A-Za-z0-9_-]+(?:\/(?!\.{1,2}(?:\/|$))[A-Za-z0-9_.-]+)+$/;

/**
 * `POST /properties/:id/media`: registra un archivo ya subido. La API verifica que el id pertenezca a la
 * carpeta del tenant y lo agrega al final del orden.
 */
export const MediaRegisterSchema = z.object({
  type: UploadableMediaTypeSchema,
  cloudinaryId: z
    .string("El identificador del archivo es obligatorio")
    .max(255, "El identificador del archivo es demasiado largo")
    .regex(CLOUDINARY_ID_REGEX, "El identificador del archivo no es válido"),
  altByLocale: AltByLocaleSchema.optional(),
});
export type MediaRegisterInput = z.infer<typeof MediaRegisterSchema>;

/** `PUT /properties/:id/media/:mediaId`: reemplaza el texto alternativo por idioma. */
export const UpdateMediaSchema = z.object({
  altByLocale: AltByLocaleSchema,
});
export type UpdateMediaInput = z.infer<typeof UpdateMediaSchema>;

/**
 * `PUT /properties/:id/media/order`: el orden completo de los medios. La portada es la primera imagen de la
 * lista. La API verifica que sean exactamente los medios del inmueble.
 */
export const MediaOrderSchema = z.object({
  mediaIds: z
    .array(z.uuid("El medio no es válido"))
    .min(1, "Indicá al menos un medio")
    .max(MAX_MEDIA_PER_PROPERTY, `No se pueden ordenar más de ${MAX_MEDIA_PER_PROPERTY} medios`)
    .refine((ids) => new Set(ids).size === ids.length, "Hay medios repetidos"),
});
export type MediaOrderInput = z.infer<typeof MediaOrderSchema>;
