import { z } from "zod";

/**
 * Estado de una nota del blog (`Post.status`, E03, D1.4/D5). Una sola definición: texto + `CHECK` en la base.
 *  - `draft`: borrador, solo lo ve el panel.
 *  - `published`: visible en el sitio (si el tenant tiene la feature `blog`) en cada idioma con traducción pública.
 *  - `archived`: retirada del sitio; se conserva con sus métricas. Se puede volver a `draft` para editarla.
 */
export const POST_STATUSES = ["draft", "published", "archived"] as const;
export const PostStatusSchema = z.enum(POST_STATUSES, "El estado de la nota no es válido");
export type PostStatus = z.infer<typeof PostStatusSchema>;

/**
 * Destinos válidos de `POST /posts/:id/transition { to }`. Los tres estados pueden ser destino (a diferencia
 * de una publicación, una nota archivada vuelve a `draft`); qué aristas existen lo dice `POST_TRANSITIONS`.
 */
export const POST_TRANSITION_TARGETS = POST_STATUSES;
export const PostTransitionTargetSchema = z.enum(
  POST_TRANSITION_TARGETS,
  "El destino de la transición no es válido",
);
export type PostTransitionTarget = z.infer<typeof PostTransitionTargetSchema>;
