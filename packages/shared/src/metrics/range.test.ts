import { describe, expect, it } from "vitest";
import { firstIssue } from "../collect-keys.fixtures.js";
import {
  MAX_METRICS_RANGE_DAYS,
  METRICS_PRESETS,
  MetricsRangeDtoSchema,
  MetricsRangeQuerySchema,
  MetricsRangeSchema,
  UnmetDemandQuerySchema,
  resolveMetricsPreset,
} from "./index.js";

describe("rango de métricas", () => {
  it("acepta un rango de un día, de 30 días y el máximo", () => {
    expect(MetricsRangeSchema.safeParse({ from: "2026-11-14", to: "2026-11-14" }).success).toBe(
      true,
    );
    expect(MetricsRangeSchema.safeParse({ from: "2026-10-16", to: "2026-11-14" }).success).toBe(
      true,
    );
    expect(MetricsRangeSchema.safeParse({ from: "2025-11-14", to: "2026-11-14" }).success).toBe(
      true,
    );
    expect(MAX_METRICS_RANGE_DAYS).toBe(366);
  });

  it("rechaza desde > hasta con el mensaje del campo", () => {
    const r = MetricsRangeSchema.safeParse({ from: "2026-11-14", to: "2026-11-01" });
    expect(r.success).toBe(false);
    expect(firstIssue(r)).toEqual({
      message: "La fecha inicial no puede ser posterior a la final",
      path: "from",
    });
  });

  it("rechaza un período de más de 366 días", () => {
    const r = MetricsRangeSchema.safeParse({ from: "2025-01-01", to: "2026-11-14" });
    expect(r.success).toBe(false);
    expect(firstIssue(r)?.message).toBe("El período no puede superar los 366 días");
  });

  it("rechaza fechas inválidas o ausentes", () => {
    expect(MetricsRangeSchema.safeParse({ from: "2026-11-14" }).success).toBe(false);
    expect(MetricsRangeSchema.safeParse({ from: "ayer", to: "hoy" }).success).toBe(false);
  });

  it("la query agrega la granularidad (diaria por defecto) y rechaza una desconocida", () => {
    const r = MetricsRangeQuerySchema.parse({ from: "2026-11-01", to: "2026-11-14" });
    expect(r.granularity).toBe("day");
    for (const granularity of ["day", "week", "month"]) {
      expect(
        MetricsRangeQuerySchema.safeParse({ from: "2026-11-01", to: "2026-11-14", granularity })
          .success,
      ).toBe(true);
    }
    expect(
      MetricsRangeQuerySchema.safeParse({
        from: "2026-11-01",
        to: "2026-11-14",
        granularity: "year",
      }).success,
    ).toBe(false);
  });

  it("los períodos predefinidos incluyen hoy y cuentan los días pedidos", () => {
    expect(resolveMetricsPreset("last_30_days", "2026-11-14")).toEqual({
      from: "2026-10-16",
      to: "2026-11-14",
    });
    expect(resolveMetricsPreset("last_7_days", "2026-11-14")).toEqual({
      from: "2026-11-08",
      to: "2026-11-14",
    });
    expect(METRICS_PRESETS.last_90_days).toBe(90);
    const range = resolveMetricsPreset("last_90_days", "2027-01-05");
    expect(MetricsRangeSchema.safeParse(range).success).toBe(true);
  });

  it("la demanda insatisfecha acepta rango y página, y rechaza un rango invertido", () => {
    expect(UnmetDemandQuerySchema.parse({ from: "2026-11-01", to: "2026-11-14" })).toEqual({
      from: "2026-11-01",
      to: "2026-11-14",
      page: 1,
      pageSize: 20,
      // D40 (expand): orden por defecto (el anterior: más búsquedas sin resultados primero) y filtros por columna
      sort: "zeroResults",
      order: "desc",
      sorts: [{ field: "zeroResults", dir: "desc" }],
      filters: {},
    });
    expect(UnmetDemandQuerySchema.safeParse({ from: "2026-11-14", to: "2026-11-01" }).success).toBe(
      false,
    );
    expect(
      UnmetDemandQuerySchema.safeParse({ from: "2026-11-01", to: "2026-11-14", pageSize: 101 })
        .success,
    ).toBe(false);
  });
});

describe("eco del rango: hasPendingDays (tiempo real, expand)", () => {
  const base = {
    from: "2026-11-01",
    to: "2026-11-14",
    granularity: "day",
    timezone: "America/Argentina/Cordoba",
  };

  it("es opcional (una API anterior sigue siendo valida) y booleano cuando viene", () => {
    expect(MetricsRangeDtoSchema.parse(base).hasPendingDays).toBeUndefined();
    expect(MetricsRangeDtoSchema.parse({ ...base, hasPendingDays: true }).hasPendingDays).toBe(
      true,
    );
    expect(MetricsRangeDtoSchema.parse({ ...base, hasPendingDays: false }).hasPendingDays).toBe(
      false,
    );
    expect(MetricsRangeDtoSchema.safeParse({ ...base, hasPendingDays: 1 }).success).toBe(false);
    expect(MetricsRangeDtoSchema.safeParse({ ...base, hasPendingDays: "true" }).success).toBe(
      false,
    );
  });
});
