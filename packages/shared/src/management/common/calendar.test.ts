import { describe, expect, it } from "vitest";
import {
  PeriodMonthSchema,
  addMonthsToLocalDay,
  isPeriodMonth,
  periodMonthOf,
} from "../../index.js";

describe("addMonthsToLocalDay", () => {
  it("suma meses y recorta al último día del mes de llegada", () => {
    expect(addMonthsToLocalDay("2026-06-01", 12)).toBe("2027-06-01");
    expect(addMonthsToLocalDay("2026-06-01", 120)).toBe("2036-06-01");
    expect(addMonthsToLocalDay("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonthsToLocalDay("2024-01-31", 1)).toBe("2024-02-29");
    expect(addMonthsToLocalDay("2026-03-31", 1)).toBe("2026-04-30");
    expect(addMonthsToLocalDay("2024-02-29", 12)).toBe("2025-02-28");
  });

  it("cruza años en ambos sentidos y con cero no cambia nada", () => {
    expect(addMonthsToLocalDay("2026-11-15", 3)).toBe("2027-02-15");
    expect(addMonthsToLocalDay("2026-02-15", -3)).toBe("2025-11-15");
    expect(addMonthsToLocalDay("2026-12-31", 0)).toBe("2026-12-31");
  });

  it("lanza con un día que no existe, meses decimales o un resultado fuera del calendario", () => {
    expect(() => addMonthsToLocalDay("2026-02-31", 1)).toThrow(RangeError);
    expect(() => addMonthsToLocalDay("hoy", 1)).toThrow(RangeError);
    expect(() => addMonthsToLocalDay("2026-06-01", 1.5)).toThrow(RangeError);
    expect(() => addMonthsToLocalDay("2999-12-01", 1)).toThrow(RangeError);
    expect(() => addMonthsToLocalDay("1900-01-01", -1)).toThrow(RangeError);
  });
});

describe("períodos (día 1 del mes)", () => {
  it("periodMonthOf devuelve el primer día del mes", () => {
    expect(periodMonthOf("2026-06-17")).toBe("2026-06-01");
    expect(periodMonthOf("2026-06-01")).toBe("2026-06-01");
    expect(periodMonthOf("2028-02-29")).toBe("2028-02-01");
    expect(() => periodMonthOf("2026-02-30")).toThrow(RangeError);
  });

  it("isPeriodMonth y PeriodMonthSchema aceptan solo el día 1 de una fecha real", () => {
    expect(isPeriodMonth("2026-06-01")).toBe(true);
    expect(isPeriodMonth("2026-06-02")).toBe(false);
    expect(isPeriodMonth("2026-13-01")).toBe(false);
    expect(isPeriodMonth(20260601)).toBe(false);
    expect(PeriodMonthSchema.safeParse("2026-06-01").success).toBe(true);
    const bad = PeriodMonthSchema.safeParse("2026-06-15");
    expect(bad.success).toBe(false);
    if (!bad.success)
      expect(bad.error.issues[0]?.message).toBe("El período debe ser el día 1 del mes");
    expect(PeriodMonthSchema.safeParse("2026-02-01").success).toBe(true);
  });
});
