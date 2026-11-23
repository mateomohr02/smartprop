import { z } from "zod";
import { LocationRefSchema } from "../catalog/location.dto.js";
import { ListingLocaleSchema, TranslationStatusSchema } from "../enums/listing-locale.enum.js";
import { ListingOperationSchema } from "../enums/listing-operation.enum.js";
import { PriceCurrencySchema } from "../enums/price-currency.enum.js";
import { ListingClosedReasonSchema, ListingStatusSchema } from "../enums/listing-status.enum.js";
import { FINANCING_DETAIL_MAX } from "./limits.js";
import { ListingSlugSchema } from "./slug.js";

/** Persona por id y nombre (agente responsable, autor de un cambio). Nunca email ni rol. */
export const UserRefSchema = z.object({
  id: z.uuid(),
  name: z.string(),
});
export type UserRef = z.infer<typeof UserRefSchema>;

const dateTime = z.iso.datetime();

export const ListingTranslationDtoSchema = z.object({
  locale: ListingLocaleSchema,
  slug: ListingSlugSchema,
  title: z.string(),
  description: z.string(),
  status: TranslationStatusSchema,
});
export type ListingTranslationDto = z.infer<typeof ListingTranslationDtoSchema>;

/**
 * Publicación para el panel. Lista blanca: sin `tenantId`. Montos enteros en la unidad mínima de
 * `priceCurrency`; `expensesAmountArs` siempre en ARS. `daysOnMarket` (D3) se calcula en la API con
 * `Tenant.timezone` desde el historial: `null` si nunca se publicó.
 */
export const ListingDtoSchema = z.object({
  id: z.uuid(),
  propertyId: z.uuid(),
  operation: ListingOperationSchema,
  status: ListingStatusSchema,
  closedReason: ListingClosedReasonSchema.nullable(),
  priceAmount: z.number().int().positive().nullable(),
  priceCurrency: PriceCurrencySchema,
  priceVisible: z.boolean(),
  expensesAmountArs: z.number().int().min(0).nullable(),
  /** D32. Con valor por defecto al LEER: una API anterior no manda el campo (expand, D4). */
  financingAvailable: z.boolean().default(false),
  financingDetail: z.string().max(FINANCING_DETAIL_MAX).nullable().default(null),
  isFeatured: z.boolean(),
  agent: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  translations: z.array(ListingTranslationDtoSchema),
  publishedAt: dateTime.nullable(),
  daysOnMarket: z.number().int().min(0).nullable(),
  createdAt: dateTime,
  updatedAt: dateTime,
});
export type ListingDto = z.infer<typeof ListingDtoSchema>;

/** Una fila de `ListingStatusHistory`: una por transición (de, a, usuario, fecha). `from` es `null` al crearse. */
export const ListingStatusHistoryDtoSchema = z.object({
  id: z.uuid(),
  listingId: z.uuid(),
  from: ListingStatusSchema.nullable(),
  to: ListingStatusSchema,
  closedReason: ListingClosedReasonSchema.nullable(),
  user: UserRefSchema.nullable(),
  at: dateTime,
});
export type ListingStatusHistoryDto = z.infer<typeof ListingStatusHistoryDtoSchema>;

/** `GET /listings` (fila de P2): resumen de la publicación con lo mínimo del inmueble. */
export const ListingListItemDtoSchema = z.object({
  id: z.uuid(),
  propertyId: z.uuid(),
  operation: ListingOperationSchema,
  status: ListingStatusSchema,
  closedReason: ListingClosedReasonSchema.nullable(),
  title: z.string().nullable(),
  priceAmount: z.number().int().positive().nullable(),
  priceCurrency: PriceCurrencySchema,
  priceVisible: z.boolean(),
  isFeatured: z.boolean(),
  agent: UserRefSchema.nullable(),
  coverThumbnailUrl: z.url().nullable(),
  locality: LocationRefSchema.nullable(),
  daysOnMarket: z.number().int().min(0).nullable(),
  /**
   * Leads de la publicación. Opcional y `null` = no disponible (expand, D4: una API anterior no lo manda y
   * el panel muestra "—", nunca 0).
   */
  leadCount: z.number().int().min(0).nullable().optional(),
  /** Visitas de los últimos 30 días resumidos (días de `Tenant.timezone`). Misma convención que `leadCount`. */
  visits30d: z.number().int().min(0).nullable().optional(),
  updatedAt: dateTime,
});
export type ListingListItemDto = z.infer<typeof ListingListItemDtoSchema>;

/**
 * `GET /listings/:id` (detalle de P3): la publicación con su historial de estados (de, a, motivo, usuario,
 * fecha), de donde salen los días en el mercado. Extiende `ListingDto` con `history`, más reciente al final
 * según el orden que entregue la API.
 */
export const ListingDetailDtoSchema = ListingDtoSchema.extend({
  history: z.array(ListingStatusHistoryDtoSchema),
});
export type ListingDetailDto = z.infer<typeof ListingDetailDtoSchema>;
