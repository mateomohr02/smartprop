import { z } from "zod";
import { TenantTimezoneSchema } from "../tenants/tenant-timezone.schema.js";
import { DayKeySchema, addDays, daysInclusive, type DayKey } from "./day-key.js";

/** "Diario · Semanal · Mensual" (P1). La semana y el mes son del calendario de `Tenant.timezone`. */
export const METRICS_GRANULARITIES = ["day", "week", "month"] as const;
export const MetricsGranularitySchema = z.enum(
  METRICS_GRANULARITIES,
  "La granularidad no es válida",
);
export type MetricsGranularity = z.infer<typeof MetricsGranularitySchema>;

/** Tope de un rango consultable (el resumen es permanente, pero una consulta no debe abarcar años). */
export const MAX_METRICS_RANGE_DAYS = 366;

/** Parámetros de URL del panel (`/panel/metricas?desde=…&hasta=…`, P6). */
export const METRICS_URL_PARAMS = { from: "desde", to: "hasta" } as const;

const rangeShape = {
  from: DayKeySchema,
  to: DayKeySchema,
};

/** Regla del rango (de ≤ hasta y hasta `MAX_METRICS_RANGE_DAYS` días): para `superRefine` de las queries de métricas. */
export function checkMetricsRange(value: { from: DayKey; to: DayKey }, ctx: z.RefinementCtx): void {
  if (value.from > value.to) {
    ctx.addIssue({
      code: "custom",
      path: ["from"],
      message: "La fecha inicial no puede ser posterior a la final",
    });
    return;
  }
  if (daysInclusive(value.from, value.to) > MAX_METRICS_RANGE_DAYS) {
    ctx.addIssue({
      code: "custom",
      path: ["to"],
      message: `El período no puede superar los ${MAX_METRICS_RANGE_DAYS} días`,
    });
  }
}

/** Rango de días (ambos inclusive) en el calendario del tenant. */
export const MetricsRangeSchema = z.object(rangeShape).superRefine(checkMetricsRange);
export type MetricsRange = z.infer<typeof MetricsRangeSchema>;

/** `GET /metrics/overview` y `GET /metrics/leads`: rango + granularidad de la serie. */
export const MetricsRangeQuerySchema = z
  .object({ ...rangeShape, granularity: MetricsGranularitySchema.default("day") })
  .superRefine(checkMetricsRange);
export type MetricsRangeQuery = z.infer<typeof MetricsRangeQuerySchema>;

/** Períodos predefinidos del selector de P6 ("Últimos 30 días"). Incluyen el día de hoy. */
export const METRICS_PRESETS = {
  last_7_days: 7,
  last_30_days: 30,
  last_90_days: 90,
} as const;
export const MetricsPresetSchema = z.enum(
  ["last_7_days", "last_30_days", "last_90_days"],
  "El período no es válido",
);
export type MetricsPreset = z.infer<typeof MetricsPresetSchema>;

/** Rango de un período predefinido. `today` es el día de hoy en `Tenant.timezone` (`toDayKey(clock.now(), tz)`). */
export function resolveMetricsPreset(preset: MetricsPreset, today: DayKey): MetricsRange {
  return { from: addDays(today, 1 - METRICS_PRESETS[preset]), to: today };
}

/** Eco del rango en las respuestas: lo que la API efectivamente calculó, con la zona que cortó los días. */
export const MetricsRangeDtoSchema = z.object({
  from: DayKeySchema,
  to: DayKeySchema,
  granularity: MetricsGranularitySchema,
  timezone: TenantTimezoneSchema,
  /**
   * Tiempo real (expand, D4): `true` si el rango tiene días sin resumir MÁS VIEJOS que el tope que la API calcula en vivo
   * (el cron lleva atraso): los números de esas fechas pueden estar incompletos y el panel lo avisa. Opcional: una API que
   * todavía no lo manda sigue siendo válida durante un canary; ausente = sin días pendientes.
   */
  hasPendingDays: z.boolean().optional(),
});
export type MetricsRangeDto = z.infer<typeof MetricsRangeDtoSchema>;
