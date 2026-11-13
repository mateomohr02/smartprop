import { z } from "zod";

/** Operación de una publicación (D12): una publicación por operación. */
export const LISTING_OPERATIONS = ["sale", "rent", "temporary"] as const;
export const ListingOperationSchema = z.enum(LISTING_OPERATIONS, "La operación no es válida");
export type ListingOperation = z.infer<typeof ListingOperationSchema>;
