import { z } from "zod";
import { CATALOG_SLUG_REGEX, CatalogSlugSchema } from "../catalog/catalog-name.schema.js";
import {
  LISTING_OPERATIONS,
  ListingOperationSchema,
  type ListingOperation,
} from "../enums/listing-operation.enum.js";
import {
  PRICE_CURRENCIES,
  PriceCurrencySchema,
  type PriceCurrency,
} from "../enums/price-currency.enum.js";
import { MAX_PAGE_SIZE } from "../inventory/limits.js";
import { LocaleSchema } from "./locale.js";

/**
 * Filtros del listado del sitio en la URL (D8: "filtros en la URL: indexables y compartibles", S2).
 *
 * DOS representaciones, con una sola fuente de verdad:
 *  1. URL del visitante (`parseListingFilters` / `serializeListingFilters`): LENIENTE. Cada parámetro inválido
 *     se descarta por separado y el resto sobrevive; nunca lanza (una URL rota no puede dar 500).
 *  2. Query de la API (`PublicListingsQuerySchema`): ESTRICTA (400 si viola una regla). El sitio la arma con
 *     `toPublicListingsQuery` a partir de filtros ya normalizados, así que siempre es válida.
 *
 * Reglas (valen en las dos):
 *  - Precios en la URL en UNIDADES ENTERAS de la moneda (el visitante escribe 145000, no 14500000);
 *    la query de la API los lleva en la unidad mínima (×100). La conversión es `toPublicListingsQuery`.
 *  - `min`/`max` y el orden por precio exigen `moneda` (D7: sin conversión entre monedas): sin moneda se descartan.
 *  - `min` > `max` en la URL se intercambian; en la API es un error.
 *  - `barrio` exige `localidad` (un barrio no es único en el país).
 *  - Los parámetros desconocidos (utm_*, fbclid...) se ignoran y NO entran a la URL canónica.
 * Seguridad (el backend debe respetarlo): una publicación con `priceVisible = false` NO participa del filtro
 * de precio ni del orden por precio; si no, un visitante podría deducir el monto oculto por bisección.
 */

/** Nombres de los parámetros (en español, iguales en todos los idiomas: URLs estables). */
export const LISTING_URL_PARAMS = {
  operation: "operacion",
  propertyType: "tipo",
  locality: "localidad",
  neighborhood: "barrio",
  currency: "moneda",
  priceMin: "min",
  priceMax: "max",
  rooms: "amb",
  bedrooms: "dorm",
  sort: "orden",
  page: "pagina",
} as const;

/** Orden de los parámetros en la URL canónica. */
const CANONICAL_ORDER = [
  "operation",
  "propertyType",
  "locality",
  "neighborhood",
  "currency",
  "priceMin",
  "priceMax",
  "rooms",
  "bedrooms",
  "sort",
  "page",
] as const;

export const OPERATION_URL_VALUES: Readonly<Record<ListingOperation, string>> = {
  sale: "venta",
  rent: "alquiler",
  temporary: "temporario",
};

export const LISTING_SORTS = ["recent", "price_asc", "price_desc"] as const;
export const ListingSortSchema = z.enum(LISTING_SORTS, "El orden no es válido");
export type ListingSort = z.infer<typeof ListingSortSchema>;
export const DEFAULT_LISTING_SORT: ListingSort = "recent";

export const SORT_URL_VALUES: Readonly<Record<ListingSort, string>> = {
  recent: "recientes",
  price_asc: "precio-asc",
  price_desc: "precio-desc",
};

/** Tope de página: acota el OFFSET de la consulta (DoS) sin afectar a un tenant chico. */
export const MAX_LISTING_PAGE = 100;
/** Tope de un precio de filtro, en unidades enteras de la moneda. */
export const MAX_FILTER_PRICE = 1_000_000_000;
/** "N+" de ambientes y dormitorios: de 1 a 10. */
export const MAX_FILTER_COUNT = 10;
/** Tamaño de página del listado público por defecto (grilla de 3 columnas). */
export const PUBLIC_PAGE_SIZE_DEFAULT = 12;
/** Todas las monedas tienen 2 decimales: unidad mínima = unidad entera × 100. */
export const CURRENCY_MINOR_UNITS = 100;

const priceUnits = z.number().int().min(0).max(MAX_FILTER_PRICE);
const minCount = z.number().int().min(1).max(MAX_FILTER_COUNT);

/** Filtros normalizados del listado (la forma que usa el sitio). */
export const ListingFiltersSchema = z.object({
  operation: ListingOperationSchema.optional(),
  /** Slug del tipo de inmueble del catálogo (ej. `casa`). Un slug desconocido da 0 resultados, no un error. */
  propertyType: CatalogSlugSchema.optional(),
  locality: CatalogSlugSchema.optional(),
  neighborhood: CatalogSlugSchema.optional(),
  currency: PriceCurrencySchema.optional(),
  priceMin: priceUnits.optional(),
  priceMax: priceUnits.optional(),
  /** Mínimo de ambientes (`Property.rooms`). */
  rooms: minCount.optional(),
  /** Mínimo de dormitorios (`Property.bedrooms`). */
  bedrooms: minCount.optional(),
  sort: ListingSortSchema.default(DEFAULT_LISTING_SORT),
  page: z.number().int().min(1).max(MAX_LISTING_PAGE).default(1),
});
export type ListingFilters = z.infer<typeof ListingFiltersSchema>;

/** Aplica las reglas entre campos (ver cabecera). Idempotente. */
export function normalizeListingFilters(filters: ListingFilters): ListingFilters {
  const next: ListingFilters = { ...filters };
  if (next.neighborhood !== undefined && next.locality === undefined) delete next.neighborhood;
  if (next.currency === undefined) {
    delete next.priceMin;
    delete next.priceMax;
    if (next.sort !== "recent") next.sort = DEFAULT_LISTING_SORT;
  }
  if (next.priceMin !== undefined && next.priceMax !== undefined && next.priceMin > next.priceMax) {
    [next.priceMin, next.priceMax] = [next.priceMax, next.priceMin];
  }
  return next;
}

/** Lo mínimo de `URLSearchParams` (y del `ReadonlyURLSearchParams` de Next) que necesita el parseo. */
export interface SearchParamsReader {
  get(name: string): string | null;
}

export type RawSearchParams =
  SearchParamsReader | string | Readonly<Record<string, string | readonly string[] | undefined>>;

function decodePart(part: string): string {
  const spaced = part.replace(/\+/g, " ");
  try {
    return decodeURIComponent(spaced);
  } catch {
    return spaced; // % mal formado: se usa tal cual; el valor no pasará la validación
  }
}

/** Query string -> primer valor de cada parámetro. Sin `URLSearchParams`: el paquete no asume DOM ni Node. */
function parseQueryString(query: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const pair of (query.startsWith("?") ? query.slice(1) : query).split("&")) {
    if (pair === "") continue;
    const eq = pair.indexOf("=");
    const name = decodePart(eq === -1 ? pair : pair.slice(0, eq));
    if (!values.has(name)) values.set(name, eq === -1 ? "" : decodePart(pair.slice(eq + 1)));
  }
  return values;
}

/** Lector de parámetros: primer valor, recortado y en minúsculas; `undefined` si falta o viene vacío. */
function makeReader(input: RawSearchParams): (name: string) => string | undefined {
  let raw: (name: string) => string | undefined;
  if (typeof input === "string") {
    const values = parseQueryString(input);
    raw = (name) => values.get(name);
  } else if (typeof (input as SearchParamsReader).get === "function") {
    const reader = input as SearchParamsReader;
    raw = (name) => reader.get(name) ?? undefined;
  } else {
    const record = input as Readonly<Record<string, string | readonly string[] | undefined>>;
    raw = (name) => {
      const value = record[name];
      return typeof value === "string" ? value : value?.[0];
    };
  }
  return (name) => {
    const value = raw(name);
    if (value === undefined) return undefined;
    const cleaned = value.trim().toLowerCase();
    return cleaned === "" || cleaned.length > 200 ? undefined : cleaned;
  };
}
function intParam(value: string | undefined, min: number, max: number): number | undefined {
  if (value === undefined || !/^\d{1,10}$/.test(value)) return undefined;
  const n = Number(value);
  return n >= min && n <= max ? n : undefined;
}

function slugParam(value: string | undefined): string | undefined {
  return value !== undefined && value.length <= 120 && CATALOG_SLUG_REGEX.test(value)
    ? value
    : undefined;
}

function invert<K extends string>(
  table: Readonly<Record<K, string>>,
  value: string | undefined,
): K | undefined {
  if (value === undefined) return undefined;
  return (Object.keys(table) as K[]).find((key) => table[key] === value);
}

/**
 * Parsea los filtros de una URL (`searchParams` de Next, `URLSearchParams` o un query string). NUNCA lanza:
 * un valor inválido se descarta y el filtro queda sin aplicar; un valor repetido toma el primero; el
 * resultado ya está normalizado.
 */
export function parseListingFilters(input: RawSearchParams): ListingFilters {
  const p = LISTING_URL_PARAMS;
  const get = makeReader(input);
  const page = intParam(get(p.page), 1, Number.MAX_SAFE_INTEGER);
  const currency = get(p.currency)?.toUpperCase();
  const draft: ListingFilters = {
    sort: invert(SORT_URL_VALUES, get(p.sort)) ?? DEFAULT_LISTING_SORT,
    page: Math.min(page ?? 1, MAX_LISTING_PAGE),
  };
  const operation = invert(OPERATION_URL_VALUES, get(p.operation));
  if (operation) draft.operation = operation;
  const propertyType = slugParam(get(p.propertyType));
  if (propertyType) draft.propertyType = propertyType;
  const locality = slugParam(get(p.locality));
  if (locality) draft.locality = locality;
  const neighborhood = slugParam(get(p.neighborhood));
  if (neighborhood) draft.neighborhood = neighborhood;
  if (currency && (PRICE_CURRENCIES as readonly string[]).includes(currency)) {
    draft.currency = currency as PriceCurrency;
  }
  const priceMin = intParam(get(p.priceMin), 0, MAX_FILTER_PRICE);
  if (priceMin !== undefined) draft.priceMin = priceMin;
  const priceMax = intParam(get(p.priceMax), 0, MAX_FILTER_PRICE);
  if (priceMax !== undefined) draft.priceMax = priceMax;
  const rooms = intParam(get(p.rooms), 1, MAX_FILTER_COUNT);
  if (rooms !== undefined) draft.rooms = rooms;
  const bedrooms = intParam(get(p.bedrooms), 1, MAX_FILTER_COUNT);
  if (bedrooms !== undefined) draft.bedrooms = bedrooms;
  return normalizeListingFilters(draft);
}

const queryPair = (name: string, value: string): string => `${name}=${encodeURIComponent(value)}`;

/**
 * Serializa a la forma CANÓNICA: parámetros en orden fijo, valores en minúsculas, sin los valores por
 * defecto (`orden=recientes`, `pagina=1`) ni parámetros ajenos. Sin `?`; vacío si no hay filtros.
 * `serialize(parse(x))` es idempotente y es la URL que va en el `canonical` del listado.
 */
export function serializeListingFilters(filters: ListingFilters): string {
  const f = normalizeListingFilters(filters);
  const p = LISTING_URL_PARAMS;
  const out: string[] = [];
  for (const key of CANONICAL_ORDER) {
    switch (key) {
      case "operation":
        if (f.operation) out.push(queryPair(p.operation, OPERATION_URL_VALUES[f.operation]));
        break;
      case "currency":
        if (f.currency) out.push(queryPair(p.currency, f.currency.toLowerCase()));
        break;
      case "sort":
        if (f.sort !== DEFAULT_LISTING_SORT) out.push(queryPair(p.sort, SORT_URL_VALUES[f.sort]));
        break;
      case "page":
        if (f.page !== 1) out.push(queryPair(p.page, String(f.page)));
        break;
      default: {
        const value = f[key];
        if (value !== undefined) out.push(queryPair(p[key], String(value)));
      }
    }
  }
  return out.join("&");
}

/** Query string canónica de lo que llegó en la URL (para `canonical` y para redirigir URLs no canónicas). */
export function canonicalListingQuery(input: RawSearchParams): string {
  return serializeListingFilters(parseListingFilters(input));
}

/** `true` si hay algún filtro aplicado (el orden y la página no cuentan). El listado filtrado no se indexa. */
export function hasActiveListingFilters(filters: ListingFilters): boolean {
  return CANONICAL_ORDER.filter((k) => k !== "sort" && k !== "page").some(
    (k) => filters[k] !== undefined,
  );
}

/* -------------------------------------------------------------------------------------------------
 * Query de la API (`GET /public/listings`, `/public/listings/map`, `/public/locations`)
 * ------------------------------------------------------------------------------------------------- */

const queryInt = (label: string, min: number, max: number) =>
  z
    .string(`${label} debe ser un número`)
    .regex(/^\d{1,12}$/, `${label} debe ser un número entero`)
    .transform(Number)
    .pipe(
      z
        .number()
        .int()
        .min(min, `${label}: el mínimo es ${min}`)
        .max(max, `${label}: el máximo es ${max}`),
    );

const apiFilterShape = {
  /** Sin `locale` rige el idioma principal del tenant. Un idioma no habilitado responde 404/vacío. */
  locale: LocaleSchema.optional(),
  operation: z.enum(LISTING_OPERATIONS, "La operación no es válida").optional(),
  propertyType: CatalogSlugSchema.optional(),
  locality: CatalogSlugSchema.optional(),
  neighborhood: CatalogSlugSchema.optional(),
  currency: z.enum(PRICE_CURRENCIES, "La moneda no es válida").optional(),
  /** Unidad mínima de `currency` (centavos), a diferencia de la URL del visitante. */
  priceMin: queryInt("El precio mínimo", 0, MAX_FILTER_PRICE * CURRENCY_MINOR_UNITS).optional(),
  priceMax: queryInt("El precio máximo", 0, MAX_FILTER_PRICE * CURRENCY_MINOR_UNITS).optional(),
  rooms: queryInt("Los ambientes", 1, MAX_FILTER_COUNT).optional(),
  bedrooms: queryInt("Los dormitorios", 1, MAX_FILTER_COUNT).optional(),
};

interface RuleSubject {
  currency?: string | undefined;
  priceMin?: number | undefined;
  priceMax?: number | undefined;
  neighborhood?: string | undefined;
  locality?: string | undefined;
  sort?: ListingSort | undefined;
}

function applyApiRules(value: RuleSubject, ctx: z.RefinementCtx): void {
  const hasPrice = value.priceMin !== undefined || value.priceMax !== undefined;
  if ((hasPrice || (value.sort !== undefined && value.sort !== "recent")) && !value.currency) {
    ctx.addIssue({
      code: "custom",
      path: ["currency"],
      message: "Indicá la moneda para filtrar u ordenar por precio",
    });
  }
  if (
    value.priceMin !== undefined &&
    value.priceMax !== undefined &&
    value.priceMin > value.priceMax
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["priceMin"],
      message: "El precio mínimo no puede superar al máximo",
    });
  }
  if (value.neighborhood && !value.locality) {
    ctx.addIssue({
      code: "custom",
      path: ["neighborhood"],
      message: "Indicá la localidad del barrio",
    });
  }
}

/** `GET /public/listings`: filtros + paginación. `featured` es solo del home ("Destacadas"), no es de la URL. */
export const PublicListingsQuerySchema = z
  .object({
    ...apiFilterShape,
    sort: ListingSortSchema.default(DEFAULT_LISTING_SORT),
    page: queryInt("La página", 1, MAX_LISTING_PAGE).default(1),
    pageSize: queryInt("El tamaño de página", 1, MAX_PAGE_SIZE).default(PUBLIC_PAGE_SIZE_DEFAULT),
    featured: z
      .enum(["true", "false"], "El indicador de destacadas no es válido")
      .transform((v) => v === "true")
      .optional(),
  })
  .superRefine(applyApiRules);
export type PublicListingsQuery = z.infer<typeof PublicListingsQuerySchema>;

/** `GET /public/listings/map`: los mismos filtros, sin paginación ni orden (devuelve hasta `MAP_POINTS_MAX`). */
export const PublicMapQuerySchema = z.object(apiFilterShape).superRefine(applyApiRules);
export type PublicMapQuery = z.infer<typeof PublicMapQuerySchema>;

/** `GET /public/locations`: ubicaciones con publicaciones activas, opcionalmente de una operación. */
export const PublicLocationsQuerySchema = z.object({
  locale: LocaleSchema.optional(),
  operation: z.enum(LISTING_OPERATIONS, "La operación no es válida").optional(),
});
export type PublicLocationsQuery = z.infer<typeof PublicLocationsQuerySchema>;

/**
 * Query string para la API a partir de filtros del sitio. Convierte los precios de unidades enteras a unidad
 * mínima y deja fuera lo que no aplica. Devuelve pares listos para `URLSearchParams`.
 */
export function toPublicListingsQuery(
  filters: ListingFilters,
  options: { locale?: z.infer<typeof LocaleSchema>; pageSize?: number; featured?: boolean } = {},
): Record<string, string> {
  const f = normalizeListingFilters(filters);
  const out: Record<string, string> = {};
  if (options.locale) out.locale = options.locale;
  if (f.operation) out.operation = f.operation;
  if (f.propertyType) out.propertyType = f.propertyType;
  if (f.locality) out.locality = f.locality;
  if (f.neighborhood) out.neighborhood = f.neighborhood;
  if (f.currency) out.currency = f.currency;
  if (f.priceMin !== undefined) out.priceMin = String(f.priceMin * CURRENCY_MINOR_UNITS);
  if (f.priceMax !== undefined) out.priceMax = String(f.priceMax * CURRENCY_MINOR_UNITS);
  if (f.rooms !== undefined) out.rooms = String(f.rooms);
  if (f.bedrooms !== undefined) out.bedrooms = String(f.bedrooms);
  out.sort = f.sort;
  out.page = String(f.page);
  out.pageSize = String(options.pageSize ?? PUBLIC_PAGE_SIZE_DEFAULT);
  if (options.featured !== undefined) out.featured = String(options.featured);
  return out;
}

/** Parámetros de ruta de `GET /public/listings/:locale/:slug`. */
export const PublicListingParamsSchema = z.object({
  locale: LocaleSchema,
  slug: z
    .string("El slug es obligatorio")
    .min(1)
    .max(120, "El slug es demasiado largo")
    .regex(CATALOG_SLUG_REGEX, "El slug no es válido"),
});
export type PublicListingParams = z.infer<typeof PublicListingParamsSchema>;
