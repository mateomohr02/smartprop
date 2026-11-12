import { z } from "zod";
import { CatalogSlugSchema } from "./catalog-name.schema.js";

/** Catálogos globales (decisión 'por tenant' → global): tipos de inmueble, amenities y tipos de ambiente. */
const catalogItemShape = {
  id: z.uuid(),
  name: z.string(),
  slug: CatalogSlugSchema,
};

export const PropertyTypeDtoSchema = z.object(catalogItemShape);
export type PropertyTypeDto = z.infer<typeof PropertyTypeDtoSchema>;

export const AmenityDtoSchema = z.object(catalogItemShape);
export type AmenityDto = z.infer<typeof AmenityDtoSchema>;

export const RoomTypeDtoSchema = z.object(catalogItemShape);
export type RoomTypeDto = z.infer<typeof RoomTypeDtoSchema>;
