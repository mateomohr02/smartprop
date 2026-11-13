import { z } from "zod";
import {
  ListingClosedReasonSchema,
  ListingTransitionTargetSchema,
} from "../enums/listing-status.enum.js";

/**
 * `POST /listings/:id/transition { to, reason? }`. Cerrar exige `reason` (`sold` | `rented`); el resto
 * de los destinos no lleva motivo. Si la transición es válida en L02 y para el rol se resuelve con
 * `checkTransition`.
 */
export const ListingTransitionSchema = z
  .object({
    to: ListingTransitionTargetSchema,
    reason: ListingClosedReasonSchema.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.to === "closed" && value.reason === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["reason"],
        message: "Indicá si la propiedad se vendió o se alquiló",
      });
    }
    if (value.to !== "closed" && value.reason !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["reason"],
        message: "El motivo solo corresponde al cierre de la publicación",
      });
    }
  });
export type ListingTransition = z.infer<typeof ListingTransitionSchema>;
