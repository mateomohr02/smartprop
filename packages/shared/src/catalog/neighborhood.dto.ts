import { z } from "zod";
import { NeighborhoodReviewStatusSchema } from "../enums/neighborhood-review-status.enum.js";
import { CatalogSlugSchema } from "./catalog-name.schema.js";
import { LocationRefSchema } from "./location.dto.js";

const neighborhoodBase = {
  id: z.uuid(),
  name: z.string(),
  slug: CatalogSlugSchema,
  locality: LocationRefSchema,
  reviewStatus: NeighborhoodReviewStatusSchema,
};

/**
 * Barrio para el panel y el sitio. Un barrio `pending_review` solo lo ve su creador (D9), por eso `isOwn`
 * indica si lo creó el tenant de la sesión. No expone `createdByTenantId` ni `aliasOfId`.
 */
export const NeighborhoodDtoSchema = z.object({
  ...neighborhoodBase,
  isOwn: z.boolean(),
});
export type NeighborhoodDto = z.infer<typeof NeighborhoodDtoSchema>;

/** Barrio para el backoffice del superadmin: suma `aliasOfId` (barrio destino si fue fusionado). */
export const NeighborhoodAdminDtoSchema = z.object({
  ...neighborhoodBase,
  aliasOfId: z.uuid().nullable(),
});
export type NeighborhoodAdminDto = z.infer<typeof NeighborhoodAdminDtoSchema>;
