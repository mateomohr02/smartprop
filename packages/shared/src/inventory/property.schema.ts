import { z } from "zod";
import { PropertyConditionSchema } from "../enums/property-condition.enum.js";
import { GeoPointSchema } from "./geo.schema.js";
import {
  ADDRESS_MAX,
  ADDRESS_MIN,
  MAX_AMENITIES,
  MAX_ROOM_QUANTITY,
  MAX_ROOM_TYPES,
} from "./limits.js";

/** Entero opcional >= 0 con tope (ambientes, dormitorios, baños, antigüedad). `null` borra el dato. */
const count = (label: string, max: number) =>
  z
    .number(`${label} debe ser un número`)
    .int(`${label} debe ser un número entero`)
    .min(0, `${label} no puede ser negativo`)
    .max(max, `${label} no puede superar ${max}`)
    .nullish();

/** Superficie en m²: entero > 0. */
const surface = (label: string) =>
  z
    .number(`${label} debe ser un número`)
    .int(`${label} debe ser un número entero`)
    .positive(`${label} debe ser mayor que 0`)
    .max(100_000_000, `${label} es demasiado grande`)
    .nullish();

/** Ambiente por tipo con cantidad (`PropertyRoom`): p. ej. 2 dormitorios. */
export const PropertyRoomInputSchema = z.object({
  roomTypeId: z.uuid("El tipo de ambiente no es válido"),
  quantity: z
    .number("La cantidad debe ser un número")
    .int("La cantidad debe ser un número entero")
    .min(1, "La cantidad mínima es 1")
    .max(MAX_ROOM_QUANTITY, `La cantidad máxima es ${MAX_ROOM_QUANTITY}`),
});
export type PropertyRoomInput = z.infer<typeof PropertyRoomInputSchema>;

/**
 * Campos del inmueble (`Property`, docs/modelo-datos.md E02 y §4.2). El `tenantId` no se acepta: sale de la
 * sesión. `localityId` es opcional para poder guardar borradores (se exige al publicar, ver `validatePublishable`).
 * `showExactLocation` vale `false` por defecto: el sitio muestra un círculo de ~300 m y oculta la dirección.
 */
export const propertyShape = {
  propertyTypeId: z.uuid("El tipo de inmueble no es válido"),
  localityId: z.uuid("La localidad no es válida").nullish(),
  neighborhoodId: z.uuid("El barrio no es válido").nullish(),
  address: z
    .string("La dirección es obligatoria")
    .trim()
    .min(ADDRESS_MIN, `La dirección debe tener al menos ${ADDRESS_MIN} caracteres`)
    .max(ADDRESS_MAX, `La dirección no puede superar los ${ADDRESS_MAX} caracteres`),
  geo: GeoPointSchema.nullish(),
  showExactLocation: z.boolean("Indicá si se muestra la ubicación exacta").default(false),
  coveredM2: surface("La superficie cubierta"),
  totalM2: surface("La superficie total"),
  rooms: count("La cantidad de ambientes", 99),
  bedrooms: count("La cantidad de dormitorios", 99),
  bathrooms: count("La cantidad de baños", 99),
  ageYears: count("La antigüedad", 300),
  condition: PropertyConditionSchema.nullish(),
  amenityIds: z
    .array(z.uuid("La comodidad no es válida"))
    .max(MAX_AMENITIES, `No se pueden cargar más de ${MAX_AMENITIES} comodidades`)
    .refine((ids) => new Set(ids).size === ids.length, "Hay comodidades repetidas")
    .default([]),
  roomDetails: z
    .array(PropertyRoomInputSchema)
    .max(MAX_ROOM_TYPES, `No se pueden cargar más de ${MAX_ROOM_TYPES} tipos de ambiente`)
    .refine(
      (rooms) => new Set(rooms.map((r) => r.roomTypeId)).size === rooms.length,
      "Hay tipos de ambiente repetidos",
    )
    .default([]),
};

/** `coveredM2 <= totalM2` cuando ambos están cargados. */
export function coveredNotAboveTotal(p: {
  coveredM2?: number | null | undefined;
  totalM2?: number | null | undefined;
}): boolean {
  const { coveredM2, totalM2 } = p;
  if (coveredM2 === null || coveredM2 === undefined) return true;
  if (totalM2 === null || totalM2 === undefined) return true;
  return coveredM2 <= totalM2;
}

const COVERED_ISSUE = {
  message: "La superficie cubierta no puede superar la total",
  path: ["coveredM2"],
};

/** `POST /properties`. */
export const CreatePropertySchema = z
  .object(propertyShape)
  .refine(coveredNotAboveTotal, COVERED_ISSUE);
export type CreatePropertyInput = z.infer<typeof CreatePropertySchema>;

/**
 * `PUT /properties/:id`: reemplazo completo, mismo cuerpo que el alta. Los medios no viajan acá
 * (se gestionan con `/media/*`); `amenityIds` y `roomDetails` reemplazan la lista entera.
 */
export const UpdatePropertySchema = z
  .object(propertyShape)
  .refine(coveredNotAboveTotal, COVERED_ISSUE);
export type UpdatePropertyInput = z.infer<typeof UpdatePropertySchema>;

/**
 * `POST /properties/:id/duplicate`: crea un inmueble nuevo con los mismos datos. Las fotos son propias de cada
 * unidad, así que por defecto no se copian; `includeListing` crea además un borrador de publicación con los
 * mismos datos comerciales (sin slug: se genera del título).
 */
export const DuplicatePropertySchema = z.object({
  copyMedia: z.boolean("Indicá si se copian las fotos").default(false),
  includeListing: z.boolean("Indicá si se copia la publicación").default(true),
});
export type DuplicatePropertyInput = z.infer<typeof DuplicatePropertySchema>;
