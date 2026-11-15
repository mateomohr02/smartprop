import { MetricsRangeDtoSchema, PostStatusSchema } from "@smartprop/shared";
import { z } from "zod";

/**
 * Respuesta de `GET /metrics/posts`. PEDIDO DE CONTRATO: hoy el schema vive en `apps/api` (M7-02) y todavia no esta en
 * `packages/shared`; este espejo es de solo lectura y se reemplaza por el compartido cuando exista. Son agregados sin
 * datos personales.
 */
const count = z.number().int().min(0);

export const PostMetricsRowSchema = z.object({
  postId: z.uuid(),
  title: z.string().nullable(),
  status: PostStatusSchema,
  views: count,
  interactions: count,
  shares: count,
});
export type PostMetricsRow = z.infer<typeof PostMetricsRowSchema>;

export const PostMetricsSchema = z.object({
  range: MetricsRangeDtoSchema,
  totals: z.object({ views: count, interactions: count, shares: count }),
  items: z.array(PostMetricsRowSchema),
  hasMore: z.boolean(),
});
export type PostMetrics = z.infer<typeof PostMetricsSchema>;
