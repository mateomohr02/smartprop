import { UTM_PLACEMENTS, UtmLinkRequestSchema, type UtmLinkRequest } from "@smartprop/shared";
import { z } from "zod";

/** Destino especial "la home del sitio" (el resto de las opciones es el id de una publicacion). */
export const HOME_DESTINATION = "home";

/** Campos del formulario tal como los escribe la persona (todo texto; la campana vacia es `""`). */
const UtmFieldsSchema = z.object({
  destination: z.union([z.literal(HOME_DESTINATION), z.uuid()], "Elegí a dónde va el link"),
  placement: z.enum(UTM_PLACEMENTS, "Elegí dónde lo vas a compartir"),
  campaign: z.string(),
});
export type UtmFormValues = z.input<typeof UtmFieldsSchema>;

/** Valores del formulario -> pedido de `packages/shared` (la misma validacion que hace la API). */
export function toUtmRequest(values: UtmFormValues): unknown {
  return {
    destination:
      values.destination === HOME_DESTINATION
        ? { kind: "home" }
        : { kind: "listing", listingId: values.destination },
    placement: values.placement,
    campaign: values.campaign,
  };
}

/**
 * Resolver del formulario: primero la forma de los campos y despues el `UtmLinkRequestSchema` compartido, que es el
 * dueno de la regla de la campana (`^[a-z0-9][a-z0-9_-]{0,63}$`) y de los destinos. La API vuelve a validar.
 */
export const UtmFormResolverSchema =
  UtmFieldsSchema.transform(toUtmRequest).pipe(UtmLinkRequestSchema);

export type UtmPayload = UtmLinkRequest;

export const EMPTY_UTM_FORM: UtmFormValues = {
  destination: HOME_DESTINATION,
  placement: "instagram_bio",
  campaign: "",
};
