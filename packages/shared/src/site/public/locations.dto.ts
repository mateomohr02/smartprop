import { z } from "zod";
import { CatalogSlugSchema } from "../../catalog/catalog-name.schema.js";

/**
 * `GET /public/locations` (D9, cache tag `tenant:<id>:locations`): SOLO ubicaciones con publicaciones
 * activas visibles en el idioma pedido (para el filtro "Ubicación", S2). `count` cuenta publicaciones
 * `published` con traducción pública; nunca hay una entrada con `count: 0`. Barrios en `pending_review` del
 * propio tenant se incluyen (D9); su estado de revisión no se expone.
 */
export const PublicLocationNeighborhoodDtoSchema = z.object({
  name: z.string(),
  slug: CatalogSlugSchema,
  count: z.number().int().min(1),
});
export const PublicLocationLocalityDtoSchema = z.object({
  name: z.string(),
  slug: CatalogSlugSchema,
  /** Para desambiguar localidades homónimas en el selector. */
  provinceName: z.string(),
  count: z.number().int().min(1),
  neighborhoods: z.array(PublicLocationNeighborhoodDtoSchema),
});
export const PublicLocationsDtoSchema = z.object({
  localities: z.array(PublicLocationLocalityDtoSchema),
});
export type PublicLocationsDto = z.infer<typeof PublicLocationsDtoSchema>;
