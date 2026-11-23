import { z } from "zod";
import { CatalogSlugSchema } from "../../catalog/catalog-name.schema.js";
import { ListingOperationSchema } from "../../enums/listing-operation.enum.js";
import { PriceCurrencySchema } from "../../enums/price-currency.enum.js";
import { PropertyConditionSchema } from "../../enums/property-condition.enum.js";
import { GeoPointSchema } from "../../inventory/geo.schema.js";
import {
  ALT_TEXT_MAX,
  DESCRIPTION_MAX,
  FINANCING_DETAIL_MAX,
  MAX_AMOUNT,
  TITLE_MAX,
} from "../../inventory/limits.js";
import { ListingSlugSchema } from "../../inventory/slug.js";
import { paginatedSchema } from "../../inventory/paginated.dto.js";
import { LocaleSchema } from "../locale.js";

/**
 * DTOs PÚBLICOS del sitio (`/public/listings*`, M4). Son listas blancas pensadas para un visitante anónimo:
 *  - SIN `tenantId`, `propertyId`, `agentId`, ids de medios ni de ubicaciones.
 *  - SIN datos del agente: el diseño no define mostrarlo (D10, `User.name` es 🔴). Ampliar = decisión nueva.
 *  - SIN datos de leads, contactos ni consentimientos (nunca viajan hacia el sitio por estas rutas).
 *  - Precio oculto => no viaja ni el monto ni la moneda (RN-06: el precio existe pero no se publica).
 *  - Ubicación aproximada => no viaja la dirección ni las coordenadas reales (D9, `showExactLocation`).
 * El `id` de la publicación SÍ es público: lo necesitan el formulario de consulta, la métrica
 * `property_view` y el tag de caché `listing:<id>`.
 */

/** Radio del círculo que reemplaza al punto cuando `showExactLocation = false` (docs/modelo-datos.md §4.2). */
export const APPROXIMATE_RADIUS_METERS = 300;

/** Precio público. Con `visible: false` el sitio muestra "Consultar precio" y no hay nada más que leer. */
export const PublicPriceSchema = z.discriminatedUnion("visible", [
  z.object({
    visible: z.literal(true),
    /** Entero en la unidad mínima de `currency` (nunca decimales). */
    amount: z.number().int().positive().max(MAX_AMOUNT),
    currency: PriceCurrencySchema,
  }),
  z.object({ visible: z.literal(false) }),
]);
export type PublicPrice = z.infer<typeof PublicPriceSchema>;

/** Elemento de catálogo (tipo de inmueble, localidad, barrio): nombre para mostrar y slug para filtrar. */
export const PublicRefSchema = z.object({
  name: z.string(),
  slug: CatalogSlugSchema,
});
export type PublicRef = z.infer<typeof PublicRefSchema>;

/**
 * Medio de un inmueble. Se expone el `cloudinaryId` (el sitio arma la URL de entrega con su loader de
 * Cloudinary), nunca una URL con credenciales. `alt` ya viene resuelto al idioma pedido con respaldo al
 * principal (`resolveLocalizedText`); `null` = sin texto alternativo (imagen decorativa). `tour` no se
 * publica: no tiene dónde guardarse todavía.
 */
export const PUBLIC_MEDIA_TYPES = ["image", "video", "floorplan"] as const;
export const PublicMediaSchema = z.object({
  type: z.enum(PUBLIC_MEDIA_TYPES, "El tipo de medio no es válido"),
  cloudinaryId: z.string(),
  alt: z.string().max(ALT_TEXT_MAX).nullable(),
  position: z.number().int().min(0),
});
export type PublicMedia = z.infer<typeof PublicMediaSchema>;

const locationRefs = {
  locality: PublicRefSchema.nullable(),
  neighborhood: PublicRefSchema.nullable(),
};

/**
 * Ubicación del detalle. Unión por `precision`: la variante `approximate` NO declara `address`, así que
 * aunque la API pasara la dirección, el schema la descarta. En `approximate`, `geo` ya viene DESPLAZADO por
 * la API (el centro del círculo no es el punto real) y `radiusMeters` es siempre 300.
 */
export const PublicLocationSchema = z.discriminatedUnion("precision", [
  z.object({
    precision: z.literal("exact"),
    ...locationRefs,
    address: z.string(),
    geo: GeoPointSchema.nullable(),
  }),
  z.object({
    precision: z.literal("approximate"),
    ...locationRefs,
    geo: GeoPointSchema.nullable(),
    radiusMeters: z.literal(APPROXIMATE_RADIUS_METERS),
  }),
]);
export type PublicLocation = z.infer<typeof PublicLocationSchema>;

/** Punto del mapa: exacto, o aproximado (ya desplazado) con su radio. */
export const PublicGeoSchema = z.discriminatedUnion("precision", [
  z.object({ precision: z.literal("exact"), ...GeoPointSchema.shape }),
  z.object({
    precision: z.literal("approximate"),
    ...GeoPointSchema.shape,
    radiusMeters: z.literal(APPROXIMATE_RADIUS_METERS),
  }),
]);
export type PublicGeo = z.infer<typeof PublicGeoSchema>;

const nullableCount = z.number().int().min(0).nullable();
const nullableSurface = z.number().int().positive().nullable();

/** Tarjeta del listado y de "Destacadas" (`GET /public/listings`, cache tag `tenant:<id>:listings`). */
export const PublicListingCardDtoSchema = z.object({
  id: z.uuid(),
  operation: ListingOperationSchema,
  /** Idioma al que corresponden `slug` y `title` (el pedido; sin respaldo: D1.4). */
  locale: LocaleSchema,
  slug: ListingSlugSchema,
  title: z.string().max(TITLE_MAX),
  price: PublicPriceSchema,
  propertyType: PublicRefSchema,
  /** Solo nombres (sin dirección ni coordenadas): la tarjeta nunca muestra ubicación exacta. */
  location: z.object(locationRefs),
  /**
   * D32: expensas en ARS (unidad mínima, como el detalle). Se muestran aunque el precio esté oculto. `null` = sin
   * dato; por defecto `null` al leer (expand: una API anterior no lo manda).
   */
  expensesAmountArs: z.number().int().min(0).max(MAX_AMOUNT).nullable().default(null),
  /** D32: "Financiación disponible" (etiqueta de la tarjeta). El detalle de texto solo viaja en el detalle. */
  financingAvailable: z.boolean().default(false),
  coveredM2: nullableSurface,
  totalM2: nullableSurface,
  rooms: nullableCount,
  bedrooms: nullableCount,
  bathrooms: nullableCount,
  cover: PublicMediaSchema.nullable(),
  isFeatured: z.boolean(),
});
export type PublicListingCardDto = z.infer<typeof PublicListingCardDtoSchema>;

/** `GET /public/listings`: `{ items, page, pageSize, total, totalPages }`. */
export const PublicListingsPageDtoSchema = paginatedSchema(PublicListingCardDtoSchema);
export type PublicListingsPageDto = z.infer<typeof PublicListingsPageDtoSchema>;

/** Traducción pública de la publicación en otro idioma: alimenta el selector de idioma y `hreflang`. */
export const PublicAlternateSchema = z.object({
  locale: LocaleSchema,
  slug: ListingSlugSchema,
});
export type PublicAlternate = z.infer<typeof PublicAlternateSchema>;

/**
 * `GET /public/listings/:locale/:slug` (cache tag `listing:<id>`). Solo existe para una publicación
 * `published` con traducción pública en ese idioma; `paused`/`draft`/sin traducción aprobada => 404 y
 * `closed` => 410 (ver `resolvePublicListingAccess`).
 */
export const PublicListingDetailDtoSchema = z.object({
  id: z.uuid(),
  operation: ListingOperationSchema,
  locale: LocaleSchema,
  slug: ListingSlugSchema,
  title: z.string().max(TITLE_MAX),
  /** Texto plano: el sitio lo escapa siempre (T5). */
  description: z.string().max(DESCRIPTION_MAX),
  price: PublicPriceSchema,
  /** Expensas en ARS (D7). Se muestran aunque el precio esté oculto. */
  expensesAmountArs: z.number().int().min(0).max(MAX_AMOUNT).nullable(),
  /** D32. `financingDetail` es texto plano (el sitio lo escapa); `null` si no se cargó o no hay financiación. */
  financingAvailable: z.boolean().default(false),
  financingDetail: z.string().max(FINANCING_DETAIL_MAX).nullable().default(null),
  propertyType: PublicRefSchema,
  location: PublicLocationSchema,
  coveredM2: nullableSurface,
  totalM2: nullableSurface,
  rooms: nullableCount,
  bedrooms: nullableCount,
  bathrooms: nullableCount,
  ageYears: nullableCount,
  condition: PropertyConditionSchema.nullable(),
  amenities: z.array(PublicRefSchema),
  roomDetails: z.array(
    z.object({ name: z.string(), slug: CatalogSlugSchema, quantity: z.number().int().min(1) }),
  ),
  /** Ordenados por `position`; la portada es la primera imagen. */
  media: z.array(PublicMediaSchema),
  /** Todos los idiomas públicos de esta publicación, incluido el actual. */
  alternates: z.array(PublicAlternateSchema).min(1),
  isFeatured: z.boolean(),
  publishedAt: z.iso.datetime(),
  /** Para `dateModified` de schema.org; se mueve con cualquier cambio del inmueble o la publicación. */
  updatedAt: z.iso.datetime(),
});
export type PublicListingDetailDto = z.infer<typeof PublicListingDetailDtoSchema>;

/** Tope de puntos que devuelve el mapa; con más, `truncated` es `true` (el mapa no es un listado paginado). */
export const MAP_POINTS_MAX = 500;

export const PublicMapPointDtoSchema = z.object({
  id: z.uuid(),
  operation: ListingOperationSchema,
  locale: LocaleSchema,
  slug: ListingSlugSchema,
  title: z.string().max(TITLE_MAX),
  price: PublicPriceSchema,
  thumbnail: PublicMediaSchema.nullable(),
  geo: PublicGeoSchema,
});
export type PublicMapPointDto = z.infer<typeof PublicMapPointDtoSchema>;

/** `GET /public/listings/map`: solo publicaciones con coordenadas. */
export const PublicMapDtoSchema = z.object({
  points: z.array(PublicMapPointDtoSchema).max(MAP_POINTS_MAX),
  truncated: z.boolean(),
});
export type PublicMapDto = z.infer<typeof PublicMapDtoSchema>;
