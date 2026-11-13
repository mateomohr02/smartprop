import { z } from "zod";
import { TenantSlugSchema } from "../tenants/tenant-slug.schema.js";
import { LocationSearchResultDtoSchema } from "./location-search.dto.js";
import { NeighborhoodAdminDtoSchema } from "./neighborhood.dto.js";

/**
 * Ítem de la bandeja de revisión (solo superadmin). El creador se identifica únicamente por el slug de su
 * tenant: ningún dato de contactos, leads ni usuarios (D20).
 */
export const CatalogReviewItemDtoSchema = z.object({
  neighborhood: NeighborhoodAdminDtoSchema,
  path: z.array(z.string()).min(1),
  createdByTenant: z.object({ slug: TenantSlugSchema }).nullable(),
  createdAt: z.iso.datetime({ offset: true }),
  similar: z.array(LocationSearchResultDtoSchema),
});
export type CatalogReviewItemDto = z.infer<typeof CatalogReviewItemDtoSchema>;

export const CatalogReviewListDtoSchema = z.object({
  items: z.array(CatalogReviewItemDtoSchema),
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1),
  total: z.number().int().min(0),
});
export type CatalogReviewListDto = z.infer<typeof CatalogReviewListDtoSchema>;

/** Resultado de aprobar o corregir: el barrio ya revisado. */
export const CatalogReviewResultDtoSchema = z.object({
  neighborhood: NeighborhoodAdminDtoSchema,
});
export type CatalogReviewResultDto = z.infer<typeof CatalogReviewResultDtoSchema>;

/**
 * Resultado de la fusión: cuántas filas se reasignaron por tabla/recurso (p. ej. `{ properties: 3 }`)
 * y el id del alias (el barrio origen, que queda apuntando al destino para que la búsqueda por el nombre viejo siga funcionando).
 */
export const MergeCatalogItemsResponseSchema = z.object({
  targetId: z.uuid(),
  aliasId: z.uuid(),
  reassigned: z.record(z.string(), z.number().int().min(0)),
});
export type MergeCatalogItemsResponse = z.infer<typeof MergeCatalogItemsResponseSchema>;
