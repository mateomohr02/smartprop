import { z } from "zod";
import {
  AmenityDtoSchema,
  PropertyTypeDtoSchema,
  RoomTypeDtoSchema,
} from "../catalog/catalog-item.dto.js";
import { LocationRefSchema } from "../catalog/location.dto.js";
import { ListingOperationSchema } from "../enums/listing-operation.enum.js";
import { ListingStatusSchema } from "../enums/listing-status.enum.js";
import { PriceCurrencySchema } from "../enums/price-currency.enum.js";
import { PropertyConditionSchema } from "../enums/property-condition.enum.js";
import { GeoPointSchema } from "./geo.schema.js";
import { PropertyMediaDtoSchema } from "./media.dto.js";

const dateTime = z.iso.datetime();

/** Publicación resumida dentro de un inmueble (un inmueble puede tener una por operación, D12). */
export const PropertyListingSummaryDtoSchema = z.object({
  id: z.uuid(),
  operation: ListingOperationSchema,
  status: ListingStatusSchema,
  priceAmount: z.number().int().positive().nullable(),
  priceCurrency: PriceCurrencySchema,
  priceVisible: z.boolean(),
  title: z.string().nullable(),
});
export type PropertyListingSummaryDto = z.infer<typeof PropertyListingSummaryDtoSchema>;

export const PropertyRoomDtoSchema = z.object({
  roomType: RoomTypeDtoSchema,
  quantity: z.number().int().min(1),
});
export type PropertyRoomDto = z.infer<typeof PropertyRoomDtoSchema>;

/**
 * Inmueble para el panel. Lista blanca: sin `tenantId`. Incluye `geo` y la dirección exactas (el panel las ve
 * siempre); el DTO público del sitio, que respeta `showExactLocation`, es de M4.
 */
export const PropertyDtoSchema = z.object({
  id: z.uuid(),
  propertyType: PropertyTypeDtoSchema,
  locality: LocationRefSchema.nullable(),
  neighborhood: LocationRefSchema.nullable(),
  address: z.string(),
  geo: GeoPointSchema.nullable(),
  showExactLocation: z.boolean(),
  coveredM2: z.number().int().positive().nullable(),
  totalM2: z.number().int().positive().nullable(),
  rooms: z.number().int().min(0).nullable(),
  bedrooms: z.number().int().min(0).nullable(),
  bathrooms: z.number().int().min(0).nullable(),
  ageYears: z.number().int().min(0).nullable(),
  condition: PropertyConditionSchema.nullable(),
  amenities: z.array(AmenityDtoSchema),
  roomDetails: z.array(PropertyRoomDtoSchema),
  media: z.array(PropertyMediaDtoSchema),
  listings: z.array(PropertyListingSummaryDtoSchema),
  createdAt: dateTime,
  updatedAt: dateTime,
});
export type PropertyDto = z.infer<typeof PropertyDtoSchema>;

/** `GET /properties`: fila de la cartera de inmuebles. */
export const PropertyListItemDtoSchema = z.object({
  id: z.uuid(),
  propertyType: PropertyTypeDtoSchema,
  locality: LocationRefSchema.nullable(),
  neighborhood: LocationRefSchema.nullable(),
  address: z.string(),
  coveredM2: z.number().int().positive().nullable(),
  totalM2: z.number().int().positive().nullable(),
  bedrooms: z.number().int().min(0).nullable(),
  bathrooms: z.number().int().min(0).nullable(),
  coverThumbnailUrl: z.url().nullable(),
  listings: z.array(PropertyListingSummaryDtoSchema),
  updatedAt: dateTime,
});
export type PropertyListItemDto = z.infer<typeof PropertyListItemDtoSchema>;
