import { z } from "zod";

/** Nivel de una ubicación del catálogo global (D9): País → Provincia → Departamento → Localidad → Barrio. */
export const LOCATION_KINDS = [
  "country",
  "province",
  "department",
  "locality",
  "neighborhood",
] as const;
export const LocationKindSchema = z.enum(LOCATION_KINDS, "El tipo de ubicación no es válido");
export type LocationKind = z.infer<typeof LocationKindSchema>;
