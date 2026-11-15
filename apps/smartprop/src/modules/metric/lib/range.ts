import {
  METRICS_PRESETS,
  METRICS_URL_PARAMS,
  MetricsRangeSchema,
  type MetricsPreset,
} from "@smartprop/shared";

/** Periodos predefinidos de P6 en la URL (`?periodo=30`) y el preset de la API al que corresponden. */
export const PERIOD_PRESETS = {
  "7": "last_7_days",
  "30": "last_30_days",
  "90": "last_90_days",
} as const satisfies Record<string, MetricsPreset>;
export type PeriodKey = keyof typeof PERIOD_PRESETS;
export const PERIOD_KEYS = Object.keys(PERIOD_PRESETS) as PeriodKey[];
export const DEFAULT_PERIOD: PeriodKey = "30";

// Los presets de la API y los de la URL tienen que coincidir en dias.
for (const key of PERIOD_KEYS) {
  if (METRICS_PRESETS[PERIOD_PRESETS[key]] !== Number(key)) {
    throw new Error(`El periodo ${key} no coincide con ${PERIOD_PRESETS[key]}`);
  }
}

type RawSearch = Record<string, string | string[] | undefined>;

function first(value: string | string[] | undefined): string {
  const one = Array.isArray(value) ? value[0] : value;
  return typeof one === "string" ? one.trim() : "";
}

export interface ParsedMetricsSearch {
  /** Periodo predefinido elegido (o el de por defecto si el rango es personalizado). */
  period: PeriodKey;
  /** Rango personalizado valido (`desde` y `hasta`), si lo hay. */
  custom: { from: string; to: string } | null;
  /** `desde`/`hasta` mal formados o invertidos: se ignoran y la pantalla lo avisa. */
  invalidRange: boolean;
  /** Query de la API: `preset=...` o `from=...&to=...` (sin el `?`). */
  apiQuery: string;
}

/**
 * `searchParams` -> rango de la consulta. La URL es entrada no confiable: un valor invalido se ignora (no rompe la
 * pantalla). Un rango personalizado completo y valido (el mismo schema que valida la API) gana al periodo.
 */
export function parseMetricsSearch(raw: RawSearch): ParsedMetricsSearch {
  const periodRaw = first(raw.periodo);
  const period: PeriodKey = (PERIOD_KEYS as string[]).includes(periodRaw)
    ? (periodRaw as PeriodKey)
    : DEFAULT_PERIOD;
  const presetQuery = `preset=${PERIOD_PRESETS[period]}`;

  const from = first(raw[METRICS_URL_PARAMS.from]);
  const to = first(raw[METRICS_URL_PARAMS.to]);
  if (from === "" && to === "") {
    return { period, custom: null, invalidRange: false, apiQuery: presetQuery };
  }
  const parsed = MetricsRangeSchema.safeParse({ from, to });
  if (!parsed.success) {
    return { period, custom: null, invalidRange: true, apiQuery: presetQuery };
  }
  return {
    period,
    custom: parsed.data,
    invalidRange: false,
    apiQuery: `from=${parsed.data.from}&to=${parsed.data.to}`,
  };
}

/** Query de P6 para volver a ella con el mismo rango (sin el `?`). */
export function rangeHref(search: ParsedMetricsSearch): string {
  if (search.custom) {
    return `${METRICS_URL_PARAMS.from}=${search.custom.from}&${METRICS_URL_PARAMS.to}=${search.custom.to}`;
  }
  return `periodo=${search.period}`;
}
