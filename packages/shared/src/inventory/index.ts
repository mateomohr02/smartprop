// Los enums de dominio del inventario viven en ../enums (una sola definición); se reexportan acá por comodidad.
export {
  LISTING_STATUSES,
  ListingStatusSchema,
  LISTING_CLOSED_REASONS,
  ListingClosedReasonSchema,
  LISTING_TRANSITION_TARGETS,
  ListingTransitionTargetSchema,
  type ListingStatus,
  type ListingClosedReason,
  type ListingTransitionTarget,
} from "../enums/listing-status.enum.js";
export {
  LISTING_OPERATIONS,
  ListingOperationSchema,
  type ListingOperation,
} from "../enums/listing-operation.enum.js";
export {
  PRICE_CURRENCIES,
  PriceCurrencySchema,
  type PriceCurrency,
} from "../enums/price-currency.enum.js";
export {
  PROPERTY_CONDITIONS,
  PropertyConditionSchema,
  type PropertyCondition,
} from "../enums/property-condition.enum.js";
export { MEDIA_TYPES, MediaTypeSchema, type MediaType } from "../enums/media-type.enum.js";
export {
  LISTING_LOCALES,
  ListingLocaleSchema,
  DEFAULT_LISTING_LOCALE,
  TRANSLATION_STATUSES,
  TranslationStatusSchema,
  type ListingLocale,
  type TranslationStatus,
} from "../enums/listing-locale.enum.js";

export * from "./limits.js";
export * from "./geo.schema.js";
export * from "./slug.js";
export * from "./listing-transitions.js";
export * from "./property.schema.js";
export * from "./listing.schema.js";
export * from "./listing-transition.schema.js";
export * from "./media.schema.js";
export * from "./list-query.schema.js";
export * from "./publishable.js";
export * from "./publish-failure.schema.js";
export * from "./paginated.dto.js";
export * from "./media.dto.js";
export * from "./listing.dto.js";
export * from "./property.dto.js";
