import { z } from "zod";

/** Estado de una publicación (L02, D12). `closed` es definitivo: no se reabre (D15 punto 2). */
export const LISTING_STATUSES = ["draft", "published", "paused", "closed"] as const;
export const ListingStatusSchema = z.enum(
  LISTING_STATUSES,
  "El estado de la publicación no es válido",
);
export type ListingStatus = z.infer<typeof ListingStatusSchema>;

/** Motivo de cierre: vendida o alquilada (D1.3). Solo existe cuando el estado es `closed`. */
export const LISTING_CLOSED_REASONS = ["sold", "rented"] as const;
export const ListingClosedReasonSchema = z.enum(
  LISTING_CLOSED_REASONS,
  "El motivo de cierre debe ser vendida o alquilada",
);
export type ListingClosedReason = z.infer<typeof ListingClosedReasonSchema>;

/**
 * Destinos válidos de `POST /listings/:id/transition`. `draft` nunca es destino (un borrador se elimina,
 * no se vuelve a él) y `closed` lleva su `ListingClosedReason`.
 */
export const LISTING_TRANSITION_TARGETS = ["published", "paused", "closed"] as const;
export const ListingTransitionTargetSchema = z.enum(
  LISTING_TRANSITION_TARGETS,
  "El destino de la transición no es válido",
);
export type ListingTransitionTarget = z.infer<typeof ListingTransitionTargetSchema>;
