import { z } from "zod";
import { CatalogNameSchema } from "./catalog-name.schema.js";
import { LocationSearchResultDtoSchema } from "./location-search.dto.js";
import { NeighborhoodDtoSchema } from "./neighborhood.dto.js";

/** `POST /catalog/neighborhoods`: el tenant propone un barrio; queda `pending_review` y lo puede usar de inmediato (D9). */
export const CreateNeighborhoodSchema = z.object({
  localityId: z.uuid("La localidad no es válida"),
  name: CatalogNameSchema,
});
export type CreateNeighborhoodInput = z.infer<typeof CreateNeighborhoodSchema>;

/** Respuesta del alta: el barrio creado y los parecidos existentes, para que la UI avise. */
export const CreateNeighborhoodResponseSchema = z.object({
  neighborhood: NeighborhoodDtoSchema,
  similar: z.array(LocationSearchResultDtoSchema),
});
export type CreateNeighborhoodResponse = z.infer<typeof CreateNeighborhoodResponseSchema>;
