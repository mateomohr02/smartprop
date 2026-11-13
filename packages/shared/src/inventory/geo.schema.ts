import { z } from "zod";
import { ARGENTINA_BOUNDS } from "./limits.js";

/** Punto geográfico dentro de Argentina (`Property.geo`, docs/modelo-datos.md §4.2). */
export const GeoPointSchema = z.object({
  lat: z
    .number("La latitud debe ser un número")
    .min(ARGENTINA_BOUNDS.latMin, "La ubicación debe estar dentro de Argentina")
    .max(ARGENTINA_BOUNDS.latMax, "La ubicación debe estar dentro de Argentina"),
  lng: z
    .number("La longitud debe ser un número")
    .min(ARGENTINA_BOUNDS.lngMin, "La ubicación debe estar dentro de Argentina")
    .max(ARGENTINA_BOUNDS.lngMax, "La ubicación debe estar dentro de Argentina"),
});
export type GeoPoint = z.infer<typeof GeoPointSchema>;
