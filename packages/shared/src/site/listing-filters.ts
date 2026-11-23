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
 *  - `min`/`max` exigen `moneda` (D7: sin conversión entre monedas): sin moneda se descartan. El ORDEN por precio ya
 *    no la exige (D41): sin moneda la API agrupa por moneda (USD primero, después ARS) y ordena por monto dentro de
 *    cada grupo, sin convertir; con moneda, solo esa.
 *  - `min` > `max` en la URL se intercambian; en la API es un error.
 *  - `barrio` exige `localidad` (un barrio no es único en el país).
 *  - D32: `comodidades` (slugs del catálogo separados por coma; se exigen TODAS; tope `MAX_FILTER_AMENITIES`),
 *    `banos` y `sup` (superficie total, m²) son MÍNIMOS; `expensas` es un MÁXIMO en ARS (unidades
 *    enteras en la URL, ×100 en la API como los precios; sin `moneda`: siempre ARS; una publicación sin expensas
 *    cargadas no cumple el filtro); `financiacion=si` es el único valor válido del filtro "con financiación".
 *  - Los parámetros desconocidos (utm_*, fbclid...) se ignoran y NO entran a la URL canónica.
 * D41, orden (`orden=`: recientes | precio-asc | precio-desc | populares):
 *  - Las publicaciones DESTACADAS van siempre primero en CUALQUIER orden, sin importar su popularidad; el orden
 *    elegido se aplica dentro de las destacadas y, aparte, dentro del resto. Lo implementa la API (`isFeatured DESC`
 *    como primera clave de orden); el sitio no reordena.
 *  - `popular` = vistas del detalle (`property_view`) de los últimos 30 días (días cerrados del resumen más los
 *    abiertos en vivo), desempate por más reciente. NO exige moneda y NO expone números al visitante (el DTO
 *    público no lleva el conteo).
 *  - El orden aplica al listado (`GET /public/listings`); el mapa (`/public/listings/map`) no ordena.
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
  amenities: "comodidades",
  bathrooms: "banos",
  totalM2Min: "sup",
  expensesMax: "expensas",
  financing: "financiacion",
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
  "amenities",
  "bathrooms",
  "totalM2Min",
  "expensesMax",
  "financing",
  "sort",
  "page",
] as const;

export const OPERATION_URL_VALUES: Readonly<Record<ListingOperation, string>> = {
  sale: "venta",
  rent: "alquiler",
  temporary: "temporario",
};

/** D41: ningún orden exige moneda (`popular` = `populares`; los de precio agrupan por moneda si no hay una elegida). */
export const LISTING_SORTS = ["recent", "price_asc", "price_desc", "popular"] as const;
export const ListingSortSchema = z.enum(LISTING_SORTS, "El orden no es válido");
export type ListingSort = z.infer<typeof ListingSortSchema>;
export const DEFAULT_LISTING_SORT: ListingSort = "recent";

export const SORT_URL_VALUES: Readonly<Record<ListingSort, string>> = {
  recent: "recientes",
  price_asc: "precio-asc",
  price_desc: "precio-desc",
  popular: "populares",
};

/** Órdenes por precio: sin moneda agrupan por moneda (nunca convierten, D7); `priceVisible = false` no participa del monto. */
export const PRICE_LISTING_SORTS = [
  "price_asc",
  "price_desc",
] as const satisfies readonly ListingSort[];

/** Tope de página: acota el OFFSET de la consulta (DoS) sin afectar a un tenant chico. */
export const MAX_LISTING_PAGE = 100;
/** Tope de un precio de filtro, en unidades enteras de la moneda. */
export const MAX_FILTER_PRICE = 1_000_000_000;
/** "N+" de ambientes y dormitorios: de 1 a 10. */
export const MAX_FILTER_COUNT = 10;
/** D32: tope de comodidades que se pueden exigir a la vez. */
export const MAX_FILTER_AMENITIES = 10;
/** D32: tope de la superficie total mínima (m²), igual que el de `Property.totalM2`. */
export const MAX_FILTER_SURFACE_M2 = 100_000_000;
/** Valor de la URL que activa "con financiación" (`financiacion=si`). */
export const FINANCING_URL_VALUE = "si";
/** Largo máximo del valor de `comodidades` en la URL: 10 slugs de hasta 60 caracteres y sus comas. */
const AMENITIES_PARAM_MAX_LENGTH = 700;
/** Tamaño de página del listado público por defecto (grilla de 3 columnas). */
export const PUBLIC_PAGE_SIZE_DEFAULT = 12;
/** Todas las monedas tienen 2 decimales: unidad mínima = unidad entera × 100. */
export const CURRENCY_MINOR_UNITS = 100;

const priceUnits = z.number().int().min(0).max(MAX_FILTER_PRICE);
const minCount = z.number().int().min(1).max(MAX_FILTER_COUNT);
const amenitySlugs = z.array(CatalogSlugSchema).min(1).max(MAX_FILTER_AMENITIES);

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
  /** D32: slugs de comodidades del catálogo; la publicación debe tenerlas TODAS. Ordenados y sin repetir. */
  amenities: amenitySlugs.optional(),
  /** D32: mínimo de baños (`Property.bathrooms`). */
  bathrooms: minCount.optional(),
  /** D32: superficie total mínima en m² (`Property.totalM2`). */
  totalM2Min: z.number().int().min(1).max(MAX_FILTER_SURFACE_M2).optional(),
  /** D32: expensas máximas en ARS, unidades ENTERAS (la API las lleva ×100). */
  expensesMax: priceUnits.optional(),
  /** D32: `true` = solo publicaciones con financiación. Ausente = sin filtrar (nunca `false`). */
  financing: z.literal(true).optional(),
  sort: ListingSortSchema.default(DEFAULT_LISTING_SORT),
  page: z.number().int().min(1).max(MAX_LISTING_PAGE).default(1),
});
export type ListingFilters = z.infer<typeof ListingFiltersSchema>;

/** Aplica las reglas entre campos (ver cabecera). Idempotente. */
export function normalizeListingFilters(filters: ListingFilters): ListingFilters {
  const next: ListingFilters = { ...filters };
  if (next.amenities !== undefined) {
    const unique = [...new Set(next.amenities)].sort().slice(0, MAX_FILTER_AMENITIES);
    if (unique.length === 0) delete next.amenities;
    else next.amenities = unique;
  }
  if (next.neighborhood !== undefined && next.locality === undefined) delete next.neighborhood;
  if (next.currency === undefined) {
    delete next.priceMin;
    delete next.priceMax;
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
function makeReader(
  input: RawSearchParams,
): (name: string, maxLength?: number) => string | undefined {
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
  return (name, maxLength = 200) => {
    const value = raw(name);
    if (value === undefined) return undefined;
    const cleaned = value.trim().toLowerCase();
    return cleaned === "" || cleaned.length > maxLength ? undefined : cleaned;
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

/**
 * Lista de slugs separados por coma: cada slug inválido se descarta por separado, se quitan repetidos y se
 * toman los primeros `MAX_FILTER_AMENITIES`. `undefined` si no queda ninguno.
 */
function slugListParam(value: string | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  const slugs = value
    .split(",")
    .map((part) => slugParam(part.trim()))
    .filter((slug): slug is string => slug !== undefined);
  const unique = [...new Set(slugs)].slice(0, MAX_FILTER_AMENITIES);
  return unique.length > 0 ? unique : undefined;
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
  const amenities = slugListParam(get(p.amenities, AMENITIES_PARAM_MAX_LENGTH));
  if (amenities) draft.amenities = amenities;
  const bathrooms = intParam(get(p.bathrooms), 1, MAX_FILTER_COUNT);
  if (bathrooms !== undefined) draft.bathrooms = bathrooms;
  const totalM2Min = intParam(get(p.totalM2Min), 1, MAX_FILTER_SURFACE_M2);
  if (totalM2Min !== undefined) draft.totalM2Min = totalM2Min;
  const expensesMax = intParam(get(p.expensesMax), 0, MAX_FILTER_PRICE);
  if (expensesMax !== undefined) draft.expensesMax = expensesMax;
  if (get(p.financing) === FINANCING_URL_VALUE) draft.financing = true;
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
      case "amenities":
        if (f.amenities) {
          out.push(`${p.amenities}=${f.amenities.map(encodeURIComponent).join(",")}`);
        }
        break;
      case "financing":
        if (f.financing) out.push(queryPair(p.financing, FINANCING_URL_VALUE));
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
  /**
   * D32 (todos opcionales: expand). Comodidades: slugs del catálogo separados por coma; se exigen TODAS; hasta
   * `MAX_FILTER_AMENITIES`, sin repetir. Salida: `string[]`.
   */
  amenities: z
    .string("Las comodidades deben ser un texto")
    .max(AMENITIES_PARAM_MAX_LENGTH, "La lista de comodidades es demasiado larga")
    .transform((v) => v.split(",").map((part) => part.trim()))
    .pipe(
      z
        .array(CatalogSlugSchema, "Las comodidades no son válidas")
        .min(1, "Indicá al menos una comodidad")
        .max(MAX_FILTER_AMENITIES, `Podés exigir hasta ${MAX_FILTER_AMENITIES} comodidades`)
        .refine((list) => new Set(list).size === list.length, "Hay comodidades repetidas"),
    )
    .optional(),
  bathrooms: queryInt("Los baños", 1, MAX_FILTER_COUNT).optional(),
  /** Superficie total mínima en m². */
  totalM2Min: queryInt("La superficie mínima", 1, MAX_FILTER_SURFACE_M2).optional(),
  /** Expensas máximas en la unidad mínima de ARS (centavos), como los precios. Sin expensas cargadas: no cumple. */
  expensesMax: queryInt(
    "Las expensas máximas",
    0,
    MAX_FILTER_PRICE * CURRENCY_MINOR_UNITS,
  ).optional(),
  /** `true` = solo con financiación. */
  financing: z
    .enum(["true"], "El filtro de financiación no es válido")
    .transform((): true => true)
    .optional(),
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
  // D41 (ajuste): el orden por precio YA NO exige moneda (sin moneda se agrupa por moneda, USD primero); solo el
  // filtro de precio la exige.
  if (hasPrice && !value.currency) {
    ctx.addIssue({
      code: "custom",
      path: ["currency"],
      message: "Indicá la moneda para filtrar por precio",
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
  if (f.amenities) out.amenities = f.amenities.join(",");
  if (f.bathrooms !== undefined) out.bathrooms = String(f.bathrooms);
  if (f.totalM2Min !== undefined) out.totalM2Min = String(f.totalM2Min);
  if (f.expensesMax !== undefined) out.expensesMax = String(f.expensesMax * CURRENCY_MINOR_UNITS);
  if (f.financing) out.financing = "true";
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
