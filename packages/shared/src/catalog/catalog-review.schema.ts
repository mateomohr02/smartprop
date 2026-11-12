import { z } from "zod";
import { NeighborhoodReviewStatusSchema } from "../enums/neighborhood-review-status.enum.js";
import { CatalogNameSchema } from "./catalog-name.schema.js";

export const CATALOG_REVIEW_DEFAULT_PAGE_SIZE = 20;
export const CATALOG_REVIEW_MAX_PAGE_SIZE = 100;

/** `GET /admin/catalog/reviews`: bandeja paginada; por defecto, los pendientes. */
export const CatalogReviewListQuerySchema = z.object({
  status: NeighborhoodReviewStatusSchema.default("pending_review"),
  page: z.coerce
    .number("La página debe ser un número")
    .int("La página debe ser un entero")
    .min(1, "La página mínima es 1")
    .default(1),
  pageSize: z.coerce
    .number("El tamaño de página debe ser un número")
    .int("El tamaño de página debe ser un entero")
    .min(1, "El tamaño de página mínimo es 1")
    .max(
      CATALOG_REVIEW_MAX_PAGE_SIZE,
      `El tamaño de página máximo es ${CATALOG_REVIEW_MAX_PAGE_SIZE}`,
    )
    .default(CATALOG_REVIEW_DEFAULT_PAGE_SIZE),
});
export type CatalogReviewListQuery = z.infer<typeof CatalogReviewListQuerySchema>;

/** `POST /admin/catalog/:id/approve`: cuerpo vacío o con una nota opcional. */
export const ApproveCatalogItemSchema = z.object({
  note: z
    .string("La nota no es válida")
    .trim()
    .max(500, "La nota no puede superar los 500 caracteres")
    .optional(),
});
export type ApproveCatalogItemInput = z.infer<typeof ApproveCatalogItemSchema>;

/** Corrección del nombre de un barrio pendiente (la corrige y lo aprueba el backoffice). */
export const CorrectCatalogNameSchema = z.object({
  name: CatalogNameSchema,
});
export type CorrectCatalogNameInput = z.infer<typeof CorrectCatalogNameSchema>;

const targetId = z.uuid("El barrio destino no es válido");

/**
 * `POST /admin/catalog/:id/merge`: cuerpo de la request. El origen viaja en la URL; como el schema
 * no lo conoce, la API valida "destino distinto del origen" con `mergeCatalogItemsSchemaFor(sourceId)`.
 */
export const MergeCatalogItemsSchema = z.object({ targetId });
export type MergeCatalogItemsInput = z.infer<typeof MergeCatalogItemsSchema>;

/** Variante que rechaza fusionar un barrio consigo mismo (`sourceId` sale del parámetro de la ruta). */
export const mergeCatalogItemsSchemaFor = (sourceId: string) =>
  MergeCatalogItemsSchema.refine((v) => v.targetId !== sourceId, {
    message: "No se puede fusionar un barrio consigo mismo",
    path: ["targetId"],
  });
