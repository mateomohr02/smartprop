import { z } from "zod";
import { IndexSeriesSchema, type IndexSeries } from "../../enums/management/index-value.enums.js";
import { isLocalDay, LocalDaySchema } from "../common/local-day.js";

/**
 * Valores de los índices de ajuste (`IndexValue`, modelo-datos §8.3.4). Son **datos públicos y globales** (sin
 * `tenantId`) que escriben el job `system` `index-sync` y el superadmin (carga manual). Se guarda el **nivel** del
 * índice a 6 decimales (`valueE6`: `8,123456 → 8123456`) y no la variación, porque la razón de dos niveles es el
 * encadenamiento: tres meses de 2 % dan 6,1208 %, no 6 % (D47.4, FUN-17).
 */

/**
 * Tope de un nivel de índice (`valueE6`): 10^15, es decir un nivel de mil millones. Entra en un entero seguro de
 * JavaScript y deja de sobra para el producto `alquiler × nivel` en `bigint`. **Constante de implementación**: el
 * diseño solo pide `> 0` y «fuera de rango» (L16-05) sin dar el límite.
 */
export const INDEX_VALUE_E6_MAX = 1_000_000_000_000_000;
export const INDEX_VALUE_E6_MAX_BIGINT = 1_000_000_000_000_000n;

/** Escala de los niveles: 6 decimales. */
export const INDEX_VALUE_SCALE = 1_000_000;

/** Por qué un `valueE6` no es válido (422 `INDEX_VALUE_INVALID`), o `null` si lo es. */
export function checkIndexValueE6(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    return "El valor del índice debe ser un entero (nivel por un millón)";
  }
  if (value <= 0) return "El valor del índice debe ser mayor a cero";
  if (value > INDEX_VALUE_E6_MAX) return "El valor del índice es demasiado alto";
  return null;
}

/**
 * Nivel de un índice a 6 decimales como entero: `> 0` y no mayor que `INDEX_VALUE_E6_MAX`. Un valor inválido
 * produce un issue con `params.code = 'INDEX_VALUE_INVALID'` (la API responde 422 con ese código).
 */
export const IndexValueE6Schema = z
  .number("El valor del índice debe ser un número")
  .superRefine((value, ctx) => {
    const message = checkIndexValueE6(value);
    if (message !== null) {
      ctx.addIssue({ code: "custom", message, params: { code: "INDEX_VALUE_INVALID" } });
    }
  });

/** Problema de la fecha de un valor: IPC en un día que no es el 1, o una fecha posterior a hoy. */
export type IndexValueDateIssue = "ipc_not_first_day" | "in_future";

/**
 * Valida la fecha de un valor según la serie: el **IPC** es el nivel del **día 1** del mes (`CHECK` de la base);
 * el **ICL** es un valor diario (cualquier día). Con `today` también rechaza una fecha futura (el diseño dice
 * «fuera de rango» sin precisar; la API de la carga manual pasa su `today`).
 */
export function checkIndexValueDate(
  series: IndexSeries,
  valueDate: string,
  options: { today?: string } = {},
): IndexValueDateIssue | null {
  if (!isLocalDay(valueDate)) throw new RangeError("La fecha no es válida");
  if (series === "ipc" && !valueDate.endsWith("-01")) return "ipc_not_first_day";
  if (options.today !== undefined && valueDate > options.today) return "in_future";
  return null;
}

export function indexValueDateMessage(issue: IndexValueDateIssue): string {
  return issue === "ipc_not_first_day"
    ? "El valor del IPC corresponde al día 1 del mes"
    : "La fecha del valor no puede ser futura";
}

/** `:series` de las rutas de índices. Una serie inválida es 422. */
export const IndexSeriesParamSchema = z.object({ series: IndexSeriesSchema });
export type IndexSeriesParam = z.infer<typeof IndexSeriesParamSchema>;

/** `:series/:valueDate` de `PUT /admin/indexes/:series/:valueDate`. La fecha del IPC debe ser un día 1. */
export const IndexValueParamSchema = z
  .object({ series: IndexSeriesSchema, valueDate: LocalDaySchema })
  .superRefine((v, ctx) => {
    // Una fecha que no existe ya la rechaza `LocalDaySchema` en su propio campo: acá no se vuelve a juzgar.
    if (
      isLocalDay(v.valueDate) &&
      checkIndexValueDate(v.series, v.valueDate) === "ipc_not_first_day"
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["valueDate"],
        message: indexValueDateMessage("ipc_not_first_day"),
        params: { code: "INDEX_VALUE_INVALID" },
      });
    }
  });
export type IndexValueParam = z.infer<typeof IndexValueParamSchema>;

/**
 * `PUT /admin/indexes/:series/:valueDate`: alta o corrección manual del superadmin. Solo el nivel; la serie y la
 * fecha van en la ruta y el origen (`manual`) y quién lo cargó los fija la API. Deja `AuditLog` sin tenant con el
 * valor anterior y el nuevo.
 */
export const IndexValueUpsertSchema = z.object({ valueE6: IndexValueE6Schema });
export type IndexValueUpsert = z.infer<typeof IndexValueUpsertSchema>;

/**
 * `GET /indexes/:series?from&to` y `GET /admin/indexes/:series?from&to`: rango de fechas de los valores (ambos
 * opcionales; sin ellos la API aplica su ventana por defecto). `from` no puede ser posterior a `to`.
 */
export const IndexListQuerySchema = z
  .object({ from: LocalDaySchema.optional(), to: LocalDaySchema.optional() })
  .refine((v) => v.from === undefined || v.to === undefined || v.from <= v.to, {
    error: "La fecha inicial no puede ser posterior a la final",
    path: ["from"],
  });
export type IndexListQuery = z.infer<typeof IndexListQuerySchema>;
