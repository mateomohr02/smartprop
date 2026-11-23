import "server-only";
import {
  PUBLIC_RESOURCE_TAGS,
  PublicListingDetailDtoSchema,
  PublicListingParamsSchema,
  PublicListingsPageDtoSchema,
  PublicLocationsQuerySchema,
  PublicLocationsDtoSchema,
  PublicMapDtoSchema,
  SitemapDtoSchema,
  toPublicListingsQuery,
  type ListingFilters,
  type Locale,
  type PublicListingDetailDto,
  type PublicListingsPageDto,
  type PublicRef,
  type PublicLocationsDto,
  type PublicMapDto,
  type SitemapDto,
} from "@smartprop/shared/site";
import { MAX_PAGE_SIZE } from "@smartprop/shared/inventory";
import { cache } from "react";
import { getServerEnv } from "@/config/env";
import { apiFetch } from "./client";
import { ApiGoneError, ApiNotFoundError } from "./errors";
import { cachedApiCall } from "./public";

/**
 * Lecturas publicas de M4-04 (listado, mapa, ubicaciones, detalle, sitemap). TODAS pasan por `cachedApiCall`
 * (`unstable_cache`, ver `public.ts`) y no por un `fetch` etiquetado: cada request firmado lleva nonce y firma
 * distintos y el Data Cache de `fetch` nunca acertaria. La clave de cada lectura es el recurso + su query CANONICA
 * (ya validada con los schemas de `packages/shared`), nunca texto crudo de la URL del visitante.
 *
 * El `tenantId` sale del entorno del servidor (`TENANT_ID`); ninguna funcion lo recibe por parametro.
 */

function tenantId(): string {
  return getServerEnv().TENANT_ID;
}

/** Clave estable de un objeto plano: pares ordenados (la cache no depende del orden de las claves). */
function queryKey(query: Record<string, string>): string {
  return Object.keys(query)
    .sort()
    .map((key) => `${key}=${query[key]}`)
    .join("&");
}

/**
 * Consultas con valores que un visitante (o un bot) puede inventar sin fin: precios (1.000.000.000 de valores) y paginas
 * profundas. No se guardan la hora completa: vencen en 2 minutos, asi la cache en disco no crece sin limite.
 */
export const VOLATILE_REVALIDATE_SECONDS = 120;
const VOLATILE_PAGE_FROM = 4;
export function isVolatileQuery(filters: ListingFilters): boolean {
  return (
    filters.priceMin !== undefined ||
    filters.priceMax !== undefined ||
    // D32: superficie y expensas son numeros libres; las comodidades se combinan sin fin.
    filters.totalM2Min !== undefined ||
    filters.expensesMax !== undefined ||
    filters.amenities !== undefined ||
    filters.page >= VOLATILE_PAGE_FROM
  );
}

/** Pagina del listado para unos filtros YA normalizados. `featured` es el listado de "Destacadas" del home. */
export function getListingsPage(
  filters: ListingFilters,
  locale: Locale,
  options: { pageSize?: number; featured?: boolean } = {},
): Promise<PublicListingsPageDto> {
  const query = toPublicListingsQuery(filters, { locale, ...options });
  return cachedApiCall(
    ["public-listings", tenantId(), queryKey(query)],
    PUBLIC_RESOURCE_TAGS.listings(tenantId()),
    () => apiFetch("/public/listings", { query, schema: PublicListingsPageDtoSchema }),
    { revalidate: isVolatileQuery(filters) ? VOLATILE_REVALIDATE_SECONDS : undefined },
  )();
}

/** Puntos del mapa para los mismos filtros (sin orden ni paginacion: la API devuelve hasta `MAP_POINTS_MAX`). */
export function getMapPoints(filters: ListingFilters, locale: Locale): Promise<PublicMapDto> {
  const full = toPublicListingsQuery(filters, { locale });
  const { sort: _sort, page: _page, pageSize: _pageSize, ...query } = full;
  return cachedApiCall(
    ["public-map", tenantId(), queryKey(query)],
    PUBLIC_RESOURCE_TAGS.map(tenantId()),
    () => apiFetch("/public/listings/map", { query, schema: PublicMapDtoSchema }),
    { revalidate: isVolatileQuery(filters) ? VOLATILE_REVALIDATE_SECONDS : undefined },
  )();
}

/** Ubicaciones con publicaciones activas (filtro "Ubicacion"), opcionalmente de una operacion. */
export function getLocations(
  locale: Locale,
  operation?: ListingFilters["operation"],
): Promise<PublicLocationsDto> {
  const parsed = PublicLocationsQuerySchema.parse({ locale, ...(operation ? { operation } : {}) });
  const query: Record<string, string> = { locale: parsed.locale ?? locale };
  if (parsed.operation) query.operation = parsed.operation;
  return cachedApiCall(
    ["public-locations", tenantId(), queryKey(query)],
    PUBLIC_RESOURCE_TAGS.locations(tenantId()),
    () => apiFetch("/public/locations", { query, schema: PublicLocationsDtoSchema }),
  )();
}

export type ListingLookup =
  { kind: "ok"; listing: PublicListingDetailDto } | { kind: "not_found" } | { kind: "gone" };

/**
 * Detalle de una publicacion. El 404 y el 410 son RESULTADOS y se guardan en la cache igual que un 200 (hasta que se
 * invalide el tag o venza `DETAIL_REVALIDATE_SECONDS`, 60 s, para acotar las URLs inventadas).
 * Se etiqueta con `tenant:<id>:listings` (lo mismo que cubre 404/410: una reactivacion o un cierre invalidan la
 * pagina). Los tags dinamicos de `X-Cache-Tags` (`listing:<id>`) no se pueden sumar a una lectura de `unstable_cache`
 * despues de responder; el worker siempre envia `tenant:<id>:listings` junto con `listing:<id>` (L08).
 *
 * `locale` y `slug` se validan con el schema de la API ANTES de armar la ruta (un valor invalido es `not_found`
 * sin llamar). Cualquier otro error (red, 5xx, contrato roto) se propaga: no se cachea y la pagina muestra el error.
 */
/**
 * TTL de la lectura del detalle. Corto a proposito: un visitante puede inventar slugs sin fin y cada 404 queda guardado
 * (como resultado, con el tag de listados, para que una reactivacion invalide la pagina); con 60 s ninguna entrada
 * inventada vive mas de un minuto. Una publicacion real se vuelve a leer a lo sumo una vez por minuto, y solo cuando
 * la pagina se regenera (`revalidate = 300` o tag), no en cada visita.
 */
export const DETAIL_REVALIDATE_SECONDS = 60;

export const getListingDetail = cache(
  async (locale: Locale, slug: string): Promise<ListingLookup> => {
    const params = PublicListingParamsSchema.safeParse({ locale, slug });
    if (!params.success) return { kind: "not_found" };
    const { locale: safeLocale, slug: safeSlug } = params.data;
    return cachedApiCall<ListingLookup>(
      ["public-listing", tenantId(), safeLocale, safeSlug],
      PUBLIC_RESOURCE_TAGS.listings(tenantId()),
      async () => {
        try {
          const listing = await apiFetch(
            `/public/listings/${encodeURIComponent(safeLocale)}/${encodeURIComponent(safeSlug)}`,
            { schema: PublicListingDetailDtoSchema },
          );
          return { kind: "ok", listing };
        } catch (error) {
          if (error instanceof ApiNotFoundError) return { kind: "not_found" };
          if (error instanceof ApiGoneError) return { kind: "gone" };
          throw error;
        }
      },
      { revalidate: DETAIL_REVALIDATE_SECONDS },
    )();
  },
);

/** Datos del sitemap (solo publicadas con traduccion publica). */
export function getSitemap(): Promise<SitemapDto> {
  return cachedApiCall(
    ["public-sitemap", tenantId()],
    PUBLIC_RESOURCE_TAGS.sitemap(tenantId()),
    () => apiFetch("/public/sitemap", { schema: SitemapDtoSchema }),
  )();
}

/**
 * Tipos de inmueble con publicaciones activas (opciones del filtro "Tipo").
 *
 * INTERINO: el contrato publico todavia no tiene `GET /public/property-types` (como `/public/locations`). Mientras
 * tanto se sacan de la primera pagina (hasta 100) del listado de esa operacion, que cubre a una inmobiliaria chica;
 * con mas de 100 publicaciones activas el filtro podria no ofrecer un tipo poco frecuente (la URL con `tipo=` sigue
 * funcionando). Reportado como pregunta de contrato: al existir el endpoint solo cambia esta funcion.
 */
export async function getPropertyTypeOptions(
  locale: Locale,
  operation?: ListingFilters["operation"],
): Promise<PublicRef[]> {
  const page = await getListingsPage(
    { sort: "recent", page: 1, ...(operation ? { operation } : {}) },
    locale,
    { pageSize: MAX_PAGE_SIZE },
  );
  const bySlug = new Map<string, PublicRef>();
  for (const item of page.items) bySlug.set(item.propertyType.slug, item.propertyType);
  return [...bySlug.values()].sort((a, b) => a.name.localeCompare(b.name, "es"));
}

/** Cuantas publicaciones se revisan para armar las opciones del filtro de comodidades (ver `getAmenityOptions`). */
export const AMENITY_SCAN_LIMIT = 30;
const AMENITY_OPTIONS_REVALIDATE_SECONDS = 600;

/**
 * Comodidades del catalogo con publicaciones activas (opciones del filtro "Comodidades", D32).
 *
 * INTERINO: el contrato publico todavia no tiene `GET /public/amenities` (como `/public/locations`). Mientras tanto se
 * juntan de los detalles (ya cacheados por `getListingDetail`) de las primeras `AMENITY_SCAN_LIMIT` publicaciones
 * activas: alcanza para una inmobiliaria chica; con mas publicaciones una comodidad poco frecuente podria no ofrecerse
 * (la URL con `comodidades=` sigue funcionando). Reportado como pregunta de contrato: al existir el endpoint solo
 * cambia esta funcion. Un detalle que falla se saltea: el filtro nunca rompe el listado.
 */
export function getAmenityOptions(locale: Locale): Promise<PublicRef[]> {
  return cachedApiCall<PublicRef[]>(
    ["public-amenities", tenantId(), locale],
    PUBLIC_RESOURCE_TAGS.listings(tenantId()),
    async () => {
      const page = await getListingsPage({ sort: "recent", page: 1 }, locale, {
        pageSize: AMENITY_SCAN_LIMIT,
      });
      const lookups = await Promise.all(
        page.items.map((item) => getListingDetail(locale, item.slug).catch(() => null)),
      );
      const bySlug = new Map<string, PublicRef>();
      for (const lookup of lookups) {
        if (lookup?.kind !== "ok") continue;
        for (const amenity of lookup.listing.amenities) bySlug.set(amenity.slug, amenity);
      }
      return [...bySlug.values()].sort((a, b) => a.name.localeCompare(b.name, locale));
    },
    { revalidate: AMENITY_OPTIONS_REVALIDATE_SECONDS },
  )();
}
