import { z } from "zod";
import { LocationKindSchema } from "../enums/location-kind.enum.js";
import { NeighborhoodReviewStatusSchema } from "../enums/neighborhood-review-status.enum.js";

/**
 * Un resultado de búsqueda de ubicaciones. `path` va del propio elemento hacia arriba hasta el país
 * (["Crespo", "Paraná", "Entre Ríos", "Argentina"]); la UI lo une con " · " para desambiguar.
 * `reviewStatus` solo es `pending_review` para barrios del propio tenant (o para el superadmin).
 * `matchedAlias` aparece cuando la coincidencia fue por un nombre viejo fusionado (L13).
 */
export const LocationSearchResultDtoSchema = z.object({
  id: z.uuid(),
  kind: LocationKindSchema,
  name: z.string(),
  path: z.array(z.string()).min(1),
  reviewStatus: NeighborhoodReviewStatusSchema,
  matchedAlias: z.string().optional(),
  similarity: z.number().min(0).max(1),
});
export type LocationSearchResultDto = z.infer<typeof LocationSearchResultDtoSchema>;

/** Separador visual del `path` en la UI. */
export const LOCATION_PATH_SEPARATOR = " · ";
