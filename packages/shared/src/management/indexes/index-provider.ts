import { z } from "zod";
import { IndexSeriesSchema, type IndexSeries } from "../../enums/management/index-value.enums.js";
import { LocalDaySchema, type LocalDay } from "../common/local-day.js";
import { INDEX_VALUE_E6_MAX_BIGINT, checkIndexValueDate } from "./index-value.js";

/**
 * Tipos de la interfaz `IndexProvider` (arquitectura «Gestión»): **solo el contrato**. La implementación real
 * (`BcraIndexProvider`, `IndecIndexProvider`) y la falsa (`FakeIndexProvider`) viven en
 * `apps/api/src/integrations/index-provider`; los tests nunca llaman a un servicio real. El proveedor **nunca
 * inventa** un valor: si no llega, el ajuste queda `pending_index` (D47.4).
 */

/** Un valor observado: el nivel (`valueE6`, bigint) de una serie en un día. */
export interface IndexObservation {
  readonly series: IndexSeries;
  readonly valueDate: LocalDay;
  readonly valueE6: bigint;
}

/** Rango de fechas pedido al proveedor (ambos extremos incluidos). */
export interface IndexProviderRange {
  readonly from: LocalDay;
  readonly to: LocalDay;
}

/** Códigos de `IndexProviderError`: el proveedor no respondió o la respuesta no se pudo interpretar. */
export const INDEX_PROVIDER_ERROR_CODES = ["unavailable", "invalid_response"] as const;
export type IndexProviderErrorCode = (typeof INDEX_PROVIDER_ERROR_CODES)[number];

export interface IndexProvider {
  /**
   * Trae los valores de `series` dentro de `range`. Lanza `IndexProviderError` con `unavailable` o
   * `invalid_response`. Devuelve solo observaciones que cumplen `IndexObservationSchema`.
   */
  fetch(series: IndexSeries, range: IndexProviderRange): Promise<IndexObservation[]>;
}

/**
 * Valida una observación que sale de un parser (nivel > 0 y acotado; el IPC en el día 1 del mes). La usa el
 * job antes de hacer `UPSERT`: una observación inválida es `invalid_response`, no un valor guardado.
 */
export const IndexObservationSchema = z
  .object({
    series: IndexSeriesSchema,
    valueDate: LocalDaySchema,
    valueE6: z
      .bigint("El valor del índice debe ser un entero")
      .min(1n, "El valor del índice debe ser mayor a cero")
      .max(INDEX_VALUE_E6_MAX_BIGINT, "El valor del índice es demasiado alto"),
  })
  .superRefine((v, ctx) => {
    if (checkIndexValueDate(v.series, v.valueDate) === "ipc_not_first_day") {
      ctx.addIssue({
        code: "custom",
        path: ["valueDate"],
        message: "El valor del IPC corresponde al día 1 del mes",
      });
    }
  });
