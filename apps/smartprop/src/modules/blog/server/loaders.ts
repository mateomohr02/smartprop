import "server-only";
import {
  PostDetailDtoSchema,
  PostListDtoSchema,
  type PostDetailDto,
  type PostListDto,
} from "@smartprop/shared";
import { ApiError } from "@/lib/api/errors";
import { authedRequest } from "@/lib/api/server/authed";
import { PostMetricsSchema, type PostMetrics } from "../types/metrics";

/**
 * Lecturas del blog del panel (Server Components) por el cliente autenticado: la sesion vive en cookies httpOnly y la
 * API decide el tenant, los permisos y el plan. `locked` es el 403 `FEATURE_NOT_AVAILABLE` (el plan no incluye el
 * blog): es un estado de la pantalla ("disponible en otro plan"), no un error.
 */
export type BlogLoaded<T> =
  { ok: true; data: T } | { ok: false; locked: boolean; statusCode: number };

/** Atrapa solo los errores de la API: un redirect (sesion, pago) tiene que seguir de largo. */
async function load<T>(read: () => Promise<T>): Promise<BlogLoaded<T>> {
  try {
    return { ok: true, data: await read() };
  } catch (error) {
    if (error instanceof ApiError) {
      return {
        ok: false,
        locked: error.statusCode === 403 && error.code === "FEATURE_NOT_AVAILABLE",
        statusCode: error.statusCode,
      };
    }
    throw error;
  }
}

export function loadPosts(queryString: string, returnTo: string): Promise<BlogLoaded<PostListDto>> {
  return load(() =>
    authedRequest(`/posts${queryString}`, {
      schema: PostListDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

export function loadPost(id: string, returnTo: string): Promise<BlogLoaded<PostDetailDto>> {
  return load(() =>
    authedRequest(`/posts/${id}`, { schema: PostDetailDtoSchema, context: "render", returnTo }),
  );
}

/** Lecturas, interacciones y compartidos por nota de los ultimos 30 dias (sin feature de plan: el blog esta en todos). */
export function loadPostMetrics(returnTo: string): Promise<BlogLoaded<PostMetrics>> {
  return load(() =>
    authedRequest("/metrics/posts?preset=last_30_days", {
      schema: PostMetricsSchema,
      context: "render",
      returnTo,
    }),
  );
}
