import { z } from "zod";
import { ListingOperationSchema } from "../enums/listing-operation.enum.js";
import { ListingStatusSchema } from "../enums/listing-status.enum.js";
import { paginationShape, searchTextSchema as searchText } from "../common/pagination.schema.js";

export const PROPERTY_SORT_FIELDS = ["createdAt", "updatedAt"] as const;
export const LISTING_SORT_FIELDS = ["createdAt", "updatedAt", "publishedAt", "price"] as const;

/** `GET /properties`. */
export const PropertyListQuerySchema = z.object({
  ...paginationShape,
  q: searchText,
  propertyTypeId: z.uuid("El tipo de inmueble no es válido").optional(),
  localityId: z.uuid("La localidad no es válida").optional(),
  sort: z.enum(PROPERTY_SORT_FIELDS, "El campo de orden no es válido").default("updatedAt"),
});
export type PropertyListQuery = z.infer<typeof PropertyListQuerySchema>;

/** `GET /listings` (P2): filtros por estado, operación, tipo, localidad, texto y agente. */
export const ListingListQuerySchema = z.object({
  ...paginationShape,
  q: searchText,
  status: ListingStatusSchema.optional(),
  operation: ListingOperationSchema.optional(),
  propertyTypeId: z.uuid("El tipo de inmueble no es válido").optional(),
  localityId: z.uuid("La localidad no es válida").optional(),
  agentId: z.uuid("El agente no es válido").optional(),
  sort: z.enum(LISTING_SORT_FIELDS, "El campo de orden no es válido").default("updatedAt"),
});
export type ListingListQuery = z.infer<typeof ListingListQuerySchema>;
