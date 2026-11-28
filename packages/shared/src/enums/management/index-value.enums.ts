import { z } from "zod";

/**
 * Serie de un índice de ajuste (`IndexValue.series`, modelo-datos §8.3.4): `icl` (BCRA, valor diario) o `ipc`
 * (INDEC, nivel mensual). Es el subconjunto de `LEASE_INDEX_TYPES` que tiene valores (sin `none`).
 */
export const INDEX_SERIES = ["icl", "ipc"] as const;
export const IndexSeriesSchema = z.enum(INDEX_SERIES, "La serie del índice no es válida");
export type IndexSeries = z.infer<typeof IndexSeriesSchema>;

/**
 * Origen de un valor de índice (`IndexValue.source`): `provider` (job `index-sync`) o `manual` (superadmin).
 * Un valor `manual` no lo pisa el job: lo corrige otro `manual` (L16-03).
 */
export const INDEX_VALUE_SOURCES = ["provider", "manual"] as const;
export const IndexValueSourceSchema = z.enum(
  INDEX_VALUE_SOURCES,
  "El origen del valor del índice no es válido",
);
export type IndexValueSource = z.infer<typeof IndexValueSourceSchema>;
