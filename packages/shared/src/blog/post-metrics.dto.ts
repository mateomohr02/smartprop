import { z } from "zod";
import { PostStatusSchema } from "../enums/post-status.enum.js";
import { apiSuccessSchema } from "../http/api-response.schema.js";
import { MetricsRangeDtoSchema } from "../metrics/range.schema.js";

const count = z.number().int().min(0);

/**
 * `GET /metrics/posts` (P6, D3: "visualizaciones, interacciones y compartidos por nota"). Antes era un DTO local
 * de `apps/api/src/modules/blog/blog.metrics.ts`; la forma es IDÉNTICA (la API puede reemplazar su copia por esta).
 * AGREGADOS sin datos personales ni hash del visitante. Los conteos salen del resumen diario (`MetricSummary`),
 * por eso el día en curso todavía no aparece.
 */
export const PostMetricsRowDtoSchema = z.object({
  postId: z.uuid(),
  /** Título del idioma principal (o el primero que exista); `null` si la nota ya no tiene traducciones. */
  title: z.string().nullable(),
  status: PostStatusSchema,
  views: count,
  /** Clicks en tarjetas de publicaciones y CTAs de la nota (`post_interaction`). */
  interactions: count,
  shares: count,
});
export type PostMetricsRowDto = z.infer<typeof PostMetricsRowDtoSchema>;

export const PostMetricsDtoSchema = z.object({
  range: MetricsRangeDtoSchema,
  /** Total de TODAS las notas del rango (no solo de las filas listadas). */
  totals: z.object({ views: count, interactions: count, shares: count }),
  /** Notas publicadas (o con eventos en el rango), de más a menos vistas. */
  items: z.array(PostMetricsRowDtoSchema),
  /** Hay más notas que las listadas (se muestran las de más vistas). */
  hasMore: z.boolean(),
});
export type PostMetricsDto = z.infer<typeof PostMetricsDtoSchema>;
export const PostMetricsResponseSchema = apiSuccessSchema(PostMetricsDtoSchema);
export type PostMetricsResponse = z.infer<typeof PostMetricsResponseSchema>;
