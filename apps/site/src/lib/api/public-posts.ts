import "server-only";
import {
  PublicPostDetailDtoSchema,
  PublicPostsPageDtoSchema,
  type PublicPostDetailDto,
  type PublicPostsPageDto,
} from "@smartprop/shared/blog";
import { PUBLIC_RESOURCE_TAGS, cacheTags, type Locale } from "@smartprop/shared/site";
import { cache } from "react";
import { getServerEnv } from "@/config/env";
import { parsePostSlug } from "@/lib/routes/blog-routes";
import { apiFetch } from "./client";
import { ApiNotFoundError } from "./errors";
import { cachedApiCall } from "./public";

/**
 * Lecturas publicas del blog (M7-04: `GET /public/posts` y `GET /public/posts/:locale/:slug`). Como el resto de las
 * lecturas publicas pasan por `cachedApiCall` (ver `public.ts`: el Data Cache de `fetch` no acierta con requests
 * firmados). El `tenantId` sale del entorno del servidor; nada de la URL del visitante llega a la ruta de la API
 * sin validar.
 *
 * Tags: la lista lleva `tenant:<id>:posts`. El detalle lleva ese mismo tag (el worker lo envia siempre junto con
 * `post:<id>`, ver `buildPostRevalidationTags`) y `tenant:<id>:listings` (la nota incluye tarjetas de publicaciones
 * que cambian de precio o se pausan). `post:<id>` no se puede agregar antes de conocer la nota.
 */

/** Tamano de pagina del listado del blog (el contrato admite hasta 24). */
export const BLOG_PAGE_SIZE = 12;

/** Vencimiento corto de lo que un visitante puede inventar sin fin (slugs y paginas): ver `getListingDetail`. */
export const POST_DETAIL_REVALIDATE_SECONDS = 60;

const tenantId = (): string => getServerEnv().TENANT_ID;

/**
 * Pagina de notas publicas en un idioma (de la mas reciente a la mas antigua). Una pagina fuera de rango devuelve
 * `items: []` (la pagina decide: 404). Solo lo que la API considera publico: nada de borradores ni archivadas.
 */
export function getPostsPage(
  locale: Locale,
  page = 1,
  pageSize = BLOG_PAGE_SIZE,
): Promise<PublicPostsPageDto> {
  const query = { locale, page: String(page), pageSize: String(pageSize) };
  return cachedApiCall(
    ["public-posts", tenantId(), locale, query.page, query.pageSize],
    PUBLIC_RESOURCE_TAGS.posts(tenantId()),
    () => apiFetch("/public/posts", { query, schema: PublicPostsPageDtoSchema }),
    // Una pagina profunda la puede inventar un bot: vence pronto como las paginas profundas del listado.
    { revalidate: page > 1 ? POST_DETAIL_REVALIDATE_SECONDS : undefined },
  )();
}

export type PostLookup = { kind: "ok"; post: PublicPostDetailDto } | { kind: "not_found" };

/**
 * Detalle de una nota. Borrador, archivada, sin traduccion publica, idioma no habilitado, de otro tenant o
 * inexistente son el mismo 404 de la API: aca `not_found` (un RESULTADO que tambien se guarda en la cache, con TTL
 * corto). Un `slug` con forma invalida es `not_found` sin llamar. Cualquier otro error se propaga (no se cachea).
 */
export const getPostDetail = cache(async (locale: Locale, rawSlug: string): Promise<PostLookup> => {
  const slug = parsePostSlug(rawSlug);
  if (!slug) return { kind: "not_found" };
  return cachedApiCall<PostLookup>(
    ["public-post", tenantId(), locale, slug],
    [...PUBLIC_RESOURCE_TAGS.posts(tenantId()), cacheTags.tenant(tenantId(), "listings")],
    async () => {
      try {
        const post = await apiFetch(
          `/public/posts/${encodeURIComponent(locale)}/${encodeURIComponent(slug)}`,
          { schema: PublicPostDetailDtoSchema },
        );
        return { kind: "ok", post };
      } catch (error) {
        if (error instanceof ApiNotFoundError) return { kind: "not_found" };
        throw error;
      }
    },
    { revalidate: POST_DETAIL_REVALIDATE_SECONDS },
  )();
});
