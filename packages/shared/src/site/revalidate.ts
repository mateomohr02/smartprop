import { z } from "zod";
import { apiSuccessSchema } from "../http/api-response.schema.js";

/**
 * Contrato de la revalidación del sitio (L07, L08, D1): tags de caché y `POST <sitio>/api/revalidate`.
 * UNA sola definición para los tres lados:
 *  - la API/worker arma los tags (`buildRevalidationTags`) y llama al sitio (cliente `SiteRevalidator`);
 *  - el sitio etiqueta cada `fetch` con los tags del recurso (`PUBLIC_RESOURCE_TAGS`) y valida el pedido.
 *
 * Tags (D8, L08). El del tenant agrupa por tipo de recurso:
 *   `tenant:<id>:site`      configuración publicada (`/public/site`)
 *   `tenant:<id>:listings`  listado, mapa y destacadas
 *   `tenant:<id>:sitemap`   sitemap
 *   `tenant:<id>:locations` filtro de ubicaciones
 *   `listing:<id>`          detalle de UNA publicación
 *   `tenant:<id>:posts`     lista de notas del blog y sección "Del blog" (M7-01, expand)
 *   `post:<id>`             detalle de UNA nota, en todos sus idiomas (M7-01, expand)
 * Agregar un tipo no rompe a nadie (el sitio ignora lo que no etiqueta).
 * Nota de diseño: D8 menciona `tenant:<id>:properties`; la arquitectura y L08 usan `listings`. Manda `listings`.
 */

export const TENANT_CACHE_TAG_KINDS = [
  "site",
  "listings",
  "sitemap",
  "locations",
  "posts",
] as const;
export const TenantCacheTagKindSchema = z.enum(
  TENANT_CACHE_TAG_KINDS,
  "El tipo de tag no es válido",
);
export type TenantCacheTagKind = z.infer<typeof TenantCacheTagKindSchema>;

export const cacheTags = {
  tenant: (tenantId: string, kind: TenantCacheTagKind): string => `tenant:${tenantId}:${kind}`,
  listing: (listingId: string): string => `listing:${listingId}`,
  post: (postId: string): string => `post:${postId}`,
} as const;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const TENANT_TAG = new RegExp(`^tenant:(${UUID}):(${TENANT_CACHE_TAG_KINDS.join("|")})$`, "i");
const LISTING_TAG = new RegExp(`^listing:(${UUID})$`, "i");
const POST_TAG = new RegExp(`^post:(${UUID})$`, "i");

/**
 * Tag interpretado. Los de `listing` y `post` no llevan el tenant (como en L08): el sitio sirve un solo
 * tenant, su caché solo contiene recursos de ese tenant y un id ajeno no invalida nada propio.
 */
export type ParsedCacheTag =
  | { scope: "tenant"; tenantId: string; kind: TenantCacheTagKind }
  | { scope: "listing"; listingId: string }
  | { scope: "post"; postId: string };

/** Interpreta un tag; `null` si no es uno de los definidos (el sitio lo rechaza: 400). */
export function parseCacheTag(tag: string): ParsedCacheTag | null {
  const tenant = TENANT_TAG.exec(tag);
  if (tenant) {
    return {
      scope: "tenant",
      tenantId: tenant[1]!.toLowerCase(),
      kind: tenant[2]!.toLowerCase() as TenantCacheTagKind,
    };
  }
  const listing = LISTING_TAG.exec(tag);
  if (listing) return { scope: "listing", listingId: listing[1]!.toLowerCase() };
  const post = POST_TAG.exec(tag);
  return post ? { scope: "post", postId: post[1]!.toLowerCase() } : null;
}

export const CacheTagSchema = z
  .string("El tag es obligatorio")
  .max(100, "El tag es demasiado largo")
  .refine((tag) => parseCacheTag(tag) !== null, "El tag no es válido");

/** Tags de cada recurso del sitio (los que pone el `fetch` de `apps/site`). */
export const PUBLIC_RESOURCE_TAGS = {
  site: (tenantId: string): string[] => [cacheTags.tenant(tenantId, "site")],
  listings: (tenantId: string): string[] => [cacheTags.tenant(tenantId, "listings")],
  map: (tenantId: string): string[] => [cacheTags.tenant(tenantId, "listings")],
  locations: (tenantId: string): string[] => [cacheTags.tenant(tenantId, "locations")],
  sitemap: (tenantId: string): string[] => [cacheTags.tenant(tenantId, "sitemap")],
  listingDetail: (listingId: string): string[] => [cacheTags.listing(listingId)],
  /** Lista de notas y sección "Del blog" (M7-01). */
  posts: (tenantId: string): string[] => [cacheTags.tenant(tenantId, "posts")],
  /**
   * Detalle de una nota (M7-01). Lleva además `tenant:<id>:listings`: la nota incluye las tarjetas de las
   * publicaciones que menciona, que cambian con ellas (precio, pausa, cierre).
   */
  postDetail: (tenantId: string, postId: string): string[] => [
    cacheTags.post(postId),
    cacheTags.tenant(tenantId, "listings"),
  ],
} as const;

/**
 * L08: tags a invalidar cuando cambia un inmueble o una publicación. Lista del tenant + el detalle de cada
 * publicación del inmueble. Mismo resultado que `buildRevalidationTags` del handler del worker (la API puede
 * reemplazar su copia por esta función). Los ids de publicación se deduplican y ordenan: salida estable.
 */
export function buildRevalidationTags(tenantId: string, listingIds: readonly string[]): string[] {
  return [
    cacheTags.tenant(tenantId, "listings"),
    cacheTags.tenant(tenantId, "sitemap"),
    cacheTags.tenant(tenantId, "locations"),
    ...[...new Set(listingIds)].sort().map((id) => cacheTags.listing(id)),
  ];
}

/**
 * M7: tags a invalidar cuando cambia una nota (alta, edición, publicar, archivar): la lista y la sección
 * "Del blog", el sitemap y el detalle de esa nota. Salida estable.
 */
export function buildPostRevalidationTags(tenantId: string, postId: string): string[] {
  return [
    cacheTags.tenant(tenantId, "posts"),
    cacheTags.tenant(tenantId, "sitemap"),
    cacheTags.post(postId),
  ];
}

/** L07: tags a invalidar al publicar o revertir la configuración del sitio. */
export function buildSiteRevalidationTags(tenantId: string): string[] {
  return [
    cacheTags.tenant(tenantId, "site"),
    cacheTags.tenant(tenantId, "sitemap"),
    cacheTags.tenant(tenantId, "locations"),
    cacheTags.tenant(tenantId, "listings"),
  ];
}

/* -------------------------------------------------------------------------------------------------
 * POST <sitio>/api/revalidate
 * ------------------------------------------------------------------------------------------------- */

export const REVALIDATE_PATH = "/api/revalidate";
export const REVALIDATE_AUTH_SCHEME = "Bearer";
export const IDEMPOTENCY_KEY_HEADER = "Idempotency-Key";
/** Tope de tags por pedido: el worker manda ~3 + una por publicación del inmueble (máx. 3, D12). */
export const REVALIDATE_MAX_TAGS = 50;

/** Cuerpo: `{ "tags": [...] }`. Los campos desconocidos se ignoran (expand: el worker puede sumar alguno). */
export const RevalidateRequestBodySchema = z.object({
  tags: z
    .array(CacheTagSchema)
    .min(1, "Indicá al menos un tag")
    .max(
      REVALIDATE_MAX_TAGS,
      `No se pueden invalidar más de ${REVALIDATE_MAX_TAGS} tags por pedido`,
    ),
});
export type RevalidateRequestBody = z.infer<typeof RevalidateRequestBodySchema>;

/** Clave de idempotencia del job del outbox: ASCII imprimible sin espacios, hasta 200 caracteres. */
export const IdempotencyKeySchema = z
  .string("La clave de idempotencia es obligatoria")
  .min(1, "La clave de idempotencia no puede estar vacía")
  .max(200, "La clave de idempotencia es demasiado larga")
  .regex(/^[\x21-\x7E]+$/, "La clave de idempotencia solo admite caracteres ASCII visibles");

/** `Authorization: Bearer <REVALIDATE_SECRET>`: extrae el secreto, `null` si falta o está mal formado. */
export function parseBearerToken(header: string | null | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer ([^\s]+)$/.exec(header);
  return match ? match[1]! : null;
}

/** 200: invalidó los tags. Repetir el mismo pedido (misma `Idempotency-Key`) también es 200: es inocuo. */
export const RevalidateResponseSchema = apiSuccessSchema(
  z.object({ revalidated: z.number().int().min(1) }),
);
export type RevalidateResponse = z.infer<typeof RevalidateResponseSchema>;

/**
 * Respuestas del sitio y cómo las trata el worker (`HttpSiteRevalidator`):
 *  - 200: hecho.
 *  - 400 `VALIDATION_ERROR`: cuerpo inválido, tag desconocido o de OTRO tenant (el sitio sirve un solo
 *    tenant: `tenant:<id>:*` debe coincidir con su `TENANT_ID`) -> `rejected`.
 *  - 401 `UNAUTHORIZED`: secreto ausente o incorrecto (comparación en tiempo constante) -> `rejected`.
 *  - 429 / 5xx: se reintenta (`unavailable`).
 * El sitio NO revalida nada antes de autenticar y no devuelve detalle del motivo de un 401.
 */
export const REVALIDATE_RESPONSE_STATUS = {
  ok: 200,
  invalidRequest: 400,
  unauthorized: 401,
} as const;
