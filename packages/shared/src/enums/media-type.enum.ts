import { z } from "zod";

/** Tipo de medio de un inmueble (`PropertyMedia.type`). */
export const MEDIA_TYPES = ["image", "video", "floorplan", "tour"] as const;
export const MediaTypeSchema = z.enum(MEDIA_TYPES, "El tipo de medio no es válido");
export type MediaType = z.infer<typeof MediaTypeSchema>;
