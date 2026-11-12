import { z } from "zod";
import { CountryCodeSchema } from "../enums/country-code.enum.js";
import { LocationKindSchema } from "../enums/location-kind.enum.js";

/** Caracteres de control (C0, DEL y C1). */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001F\u007F-\u009F]/;

export const LOCATION_SEARCH_DEFAULT_LIMIT = 10;
export const LOCATION_SEARCH_MAX_LIMIT = 50;

/**
 * `GET /catalog/locations?q=`. `q` se normaliza (espacios de los bordes fuera y espacios internos
 * colapsados); la tolerancia a acentos, mayúsculas y tipeos la resuelve la base (`unaccent` + `pg_trgm`).
 * `limit` y los filtros llegan como texto en la URL.
 */
export const LocationSearchQuerySchema = z.object({
  q: z
    .string("La búsqueda es obligatoria")
    .trim()
    .transform((v) => v.replace(/\s+/g, " "))
    .pipe(
      z
        .string()
        .min(2, "La búsqueda debe tener al menos 2 caracteres")
        .max(80, "La búsqueda no puede superar los 80 caracteres")
        .refine((v) => !CONTROL_CHARS.test(v), "La búsqueda contiene caracteres no permitidos"),
    ),
  limit: z.coerce
    .number("El límite debe ser un número")
    .int("El límite debe ser un entero")
    .min(1, "El límite mínimo es 1")
    .max(LOCATION_SEARCH_MAX_LIMIT, `El límite máximo es ${LOCATION_SEARCH_MAX_LIMIT}`)
    .default(LOCATION_SEARCH_DEFAULT_LIMIT),
  countryCode: CountryCodeSchema.optional(),
  provinceId: z.uuid("La provincia no es válida").optional(),
  kind: LocationKindSchema.optional(),
});
export type LocationSearchQuery = z.infer<typeof LocationSearchQuerySchema>;
