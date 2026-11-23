import { z } from "zod";
import { LocaleSchema } from "../locale.js";
import { PublicRefSchema } from "./listing.dto.js";

/**
 * `GET /public/amenities` (D32, cache tag `tenant:<id>:listings`): las comodidades del catálogo global que usan las
 * publicaciones PUBLICADAS del tenant de la firma con traducción pública en el idioma pedido (mismas reglas de visibilidad
 * que el listado). Es la fuente del filtro "Comodidades" del sitio: cada `slug` se manda tal cual en `comodidades=`.
 * Ordenadas por nombre (orden del español). El catálogo todavía no tiene traducciones: `name` sale como está cargado.
 * Nunca incluye una comodidad usada solo por publicaciones de otro tenant, en borrador, pausadas o cerradas.
 */
export const PublicAmenitiesQuerySchema = z.object({
  locale: LocaleSchema.optional(),
});
export type PublicAmenitiesQuery = z.infer<typeof PublicAmenitiesQuerySchema>;

export const PublicAmenitiesDtoSchema = z.object({
  amenities: z.array(PublicRefSchema),
});
export type PublicAmenitiesDto = z.infer<typeof PublicAmenitiesDtoSchema>;
