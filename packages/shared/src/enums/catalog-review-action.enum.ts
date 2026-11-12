import { z } from "zod";

/** Acciones del superadmin sobre un barrio pendiente (L13): aprobar, corregir el nombre o fusionar con uno existente. */
export const CATALOG_REVIEW_ACTIONS = ["approve", "correct", "merge"] as const;
export const CatalogReviewActionSchema = z.enum(
  CATALOG_REVIEW_ACTIONS,
  "La acción de revisión no es válida",
);
export type CatalogReviewAction = z.infer<typeof CatalogReviewActionSchema>;
