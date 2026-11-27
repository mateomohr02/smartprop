/**
 * Límites del inventario. Se definen una sola vez para que API, panel y sitio validen lo mismo.
 * Los montos son enteros en la unidad mínima de la moneda (centavos): nunca `float`.
 */

/**
 * Tope de un monto. Cabe en un entero seguro de JS y en `bigint` de Postgres; NO en `int4`
 * (2.147.483.647): un precio en pesos en centavos lo supera, por eso la columna debe ser `bigint`.
 */
export const MAX_AMOUNT = 1_000_000_000_000;

/**
 * Rectángulo que contiene a Argentina continental y Tierra del Fuego. Es una cota gruesa: también contiene
 * partes de países vecinos (p. ej. Uruguay y Paraguay); ese refinamiento depende del catálogo de ubicaciones.
 */
export const ARGENTINA_BOUNDS = {
  latMin: -55.1,
  latMax: -21.7,
  lngMin: -73.6,
  lngMax: -53.6,
} as const;

export const ADDRESS_MIN = 3;
export const ADDRESS_MAX = 200;

/** Longitud máxima que admite el esquema (borrador) y mínima que se exige para publicar. */
export const TITLE_MAX = 150;
export const TITLE_MIN_TO_PUBLISH = 10;
export const DESCRIPTION_MAX = 5000;
/** D32: detalle de financiación de una publicación (texto plano). */
export const FINANCING_DETAIL_MAX = 500;
/** @deprecated D46: la descripción es opcional para publicar; ya no se exige un mínimo. Sin uso en shared. */
export const DESCRIPTION_MIN_TO_PUBLISH = 50;

export const ALT_TEXT_MAX = 200;
export const SLUG_MAX = 120;

export const MAX_AMENITIES = 60;
export const MAX_ROOM_TYPES = 30;
export const MAX_ROOM_QUANTITY = 50;
export const MAX_MEDIA_PER_PROPERTY = 60;

/**
 * Carpeta raíz de Cloudinary de SmartProp. Los medios de un inmueble viven en
 * `smartprop/<tenantId>/properties/<propertyId>/<archivo>`; el prefijo se arma siempre desde la sesión.
 */
export const CLOUDINARY_ROOT_FOLDER = "smartprop";

export const MAX_PAGE_SIZE = 100;
export const DEFAULT_PAGE_SIZE = 20;

/** Tamaño máximo de subida por tipo de medio, en bytes. */
export const MEDIA_MAX_BYTES = {
  image: 10 * 1024 * 1024,
  floorplan: 10 * 1024 * 1024,
  video: 100 * 1024 * 1024,
} as const;

/** Tipos MIME aceptados (D16: jpg/png/webp/mp4). */
export const MEDIA_MIME_TYPES = {
  image: ["image/jpeg", "image/png", "image/webp"],
  floorplan: ["image/jpeg", "image/png", "image/webp"],
  video: ["video/mp4"],
} as const;

/** D46: tamaños máximos de los recursos de marca que sube el superadmin (logos y favicon), en bytes. */
export const BRAND_ASSET_MAX_BYTES = {
  logoLight: 2 * 1024 * 1024,
  logoDark: 2 * 1024 * 1024,
  favicon: 512 * 1024,
} as const;

/**
 * D46: tipos MIME aceptados por recurso de marca. Logos: SVG (vectorial, habitual en marcas), PNG, WebP y JPEG.
 * Favicon: PNG, SVG e ICO (los dos tipos MIME que los navegadores usan para `.ico`); sin WebP/JPEG porque no
 * son formatos de favicon universales.
 */
export const BRAND_ASSET_MIME_TYPES = {
  logoLight: ["image/svg+xml", "image/png", "image/webp", "image/jpeg"],
  logoDark: ["image/svg+xml", "image/png", "image/webp", "image/jpeg"],
  favicon: ["image/png", "image/svg+xml", "image/x-icon", "image/vnd.microsoft.icon"],
} as const;
