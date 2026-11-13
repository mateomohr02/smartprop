import { z } from "zod";
import { ListingOperationSchema } from "../enums/listing-operation.enum.js";
import { ListingStatusSchema } from "../enums/listing-status.enum.js";
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from "./limits.js";

/** Caracteres de control (C0, DEL y C1). */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001F\u007F-\u009F]/;

/** Paginación por URL: llega como texto, por eso `coerce`. */
const paginationShape = {
  page: z.coerce
    .number("La página debe ser un número")
    .int("La página debe ser un entero")
    .min(1, "La página mínima es 1")
    .default(1),
  pageSize: z.coerce
    .number("El tamaño de página debe ser un número")
    .int("El tamaño de página debe ser un entero")
    .min(1, "El tamaño mínimo de página es 1")
    .max(MAX_PAGE_SIZE, `El tamaño máximo de página es ${MAX_PAGE_SIZE}`)
    .default(DEFAULT_PAGE_SIZE),
  order: z.enum(["asc", "desc"], "El orden no es válido").default("desc"),
};

/** Búsqueda de texto: se normaliza y acota; la tolerancia a acentos la resuelve la base. */
const searchText = z
  .string("La búsqueda debe ser texto")
  .trim()
  .max(80, "La búsqueda no puede superar los 80 caracteres")
  .refine((v) => !CONTROL_CHARS.test(v), "La búsqueda contiene caracteres no permitidos")
  .transform((v) => (v === "" ? undefined : v))
  .optional();

export const PROPERTY_SORT_FIELDS = ["createdAt", "updatedAt"] as const;
export const LISTING_SORT_FIELDS = ["createdAt", "updatedAt", "publishedAt", "price"] as const;

/** `GET /properties`. */
export const PropertyListQuerySchema = z.object({
  ...paginationShape,
  q: searchText,
  propertyTypeId: z.uuid("El tipo de inmueble no es válido").optional(),
  localityId: z.uuid("La localidad no es válida").optional(),
  sort: z.enum(PROPERTY_SORT_FIELDS, "El campo de orden no es válido").default("updatedAt"),
});
export type PropertyListQuery = z.infer<typeof PropertyListQuerySchema>;

/** `GET /listings` (P2): filtros por estado, operación, tipo, localidad, texto y agente. */
export const ListingListQuerySchema = z.object({
  ...paginationShape,
  q: searchText,
  status: ListingStatusSchema.optional(),
  operation: ListingOperationSchema.optional(),
  propertyTypeId: z.uuid("El tipo de inmueble no es válido").optional(),
  localityId: z.uuid("La localidad no es válida").optional(),
  agentId: z.uuid("El agente no es válido").optional(),
  sort: z.enum(LISTING_SORT_FIELDS, "El campo de orden no es válido").default("updatedAt"),
});
export type ListingListQuery = z.infer<typeof ListingListQuerySchema>;
