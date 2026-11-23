import { z } from "zod";
import { ListingOperationSchema } from "../enums/listing-operation.enum.js";
import { ListingStatusSchema } from "../enums/listing-status.enum.js";
import { paginationShape, searchTextSchema as searchText } from "../common/pagination.schema.js";
import { defineTableQuery } from "../common/table-query.js";
import { LISTING_OPERATIONS } from "../enums/listing-operation.enum.js";
import { PRICE_CURRENCIES } from "../enums/price-currency.enum.js";
import { LISTING_STATUSES } from "../enums/listing-status.enum.js";
import { MAX_AMOUNT } from "./limits.js";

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

/**
 * D40: columnas de la tabla de publicaciones (P2) que se pueden ordenar y filtrar en la API. LISTA BLANCA: los
 * nombres son los de `ListingListItemDto`. `price` es `priceAmount` en la unidad mínima de la moneda y, como no se
 * convierte entre monedas (D7), solo se filtra junto con `f.currency=in:<una moneda>`; ordenar por precio sigue
 * como antes (la API decide cómo tratar las monedas y las publicaciones con precio oculto).
 * `leadCount` y `visits30d` son agregados (consulta con unión o subconsulta).
 */
export const LISTING_TABLE_COLUMNS = {
  title: { type: "text" },
  operation: { type: "enum", values: LISTING_OPERATIONS },
  status: { type: "enum", values: LISTING_STATUSES },
  price: { type: "number", min: 0, max: MAX_AMOUNT },
  currency: { type: "enum", values: PRICE_CURRENCIES, sortable: false },
  isFeatured: { type: "boolean" },
  agent: { type: "id", sortable: false },
  locality: { type: "id", sortable: false },
  daysOnMarket: { type: "number", min: 0, max: 36_500 },
  leadCount: { type: "number", min: 0, max: 1_000_000_000 },
  visits30d: { type: "number", min: 0, max: 1_000_000_000 },
  publishedAt: { type: "date" },
  createdAt: { type: "date" },
  updatedAt: { type: "date" },
} as const;
export const listingTable = defineTableQuery(LISTING_TABLE_COLUMNS, {
  defaultSort: { field: "updatedAt", dir: "desc" },
});

/**
 * `GET /listings` (P2): filtros por estado, operación, tipo, localidad, texto y agente, más (D40) `sort`
 * (`campo:dir,...`) y `f.<columna>` de `LISTING_TABLE_COLUMNS`. Los parámetros anteriores siguen valiendo y se
 * combinan con AND con los filtros por columna.
 */
export const ListingListQuerySchema = listingTable
  .extend(
    z.object({
      ...paginationShape,
      q: searchText,
      status: ListingStatusSchema.optional(),
      operation: ListingOperationSchema.optional(),
      propertyTypeId: z.uuid("El tipo de inmueble no es válido").optional(),
      localityId: z.uuid("La localidad no es válida").optional(),
      agentId: z.uuid("El agente no es válido").optional(),
    }),
  )
  .superRefine((query, ctx) => {
    const currency = query.filters.currency;
    if (
      query.filters.price !== undefined &&
      !(currency?.op === "in" && currency.values.length === 1)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["f.price"],
        message: "Para filtrar por precio indicá una sola moneda (f.currency=in:ARS)",
      });
    }
  });
export type ListingListQuery = z.infer<typeof ListingListQuerySchema>;
