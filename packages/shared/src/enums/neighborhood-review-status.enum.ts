import { z } from "zod";

/**
 * `Neighborhood.reviewStatus` (D9): `pending_review` al crearlo un tenant (visible solo para su creador
 * y el superadmin); `approved` cuando el superadmin lo aprueba o si viene del seed.
 */
export const NEIGHBORHOOD_REVIEW_STATUSES = ["approved", "pending_review"] as const;
export const NeighborhoodReviewStatusSchema = z.enum(
  NEIGHBORHOOD_REVIEW_STATUSES,
  "El estado de revisión no es válido",
);
export type NeighborhoodReviewStatus = z.infer<typeof NeighborhoodReviewStatusSchema>;
