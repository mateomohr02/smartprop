import { describe, expect, it } from "vitest";
import { DayKeySchema, addDays, daysInclusive, toDayKey, utcDayKey } from "./index.js";

describe("DayKeySchema", () => {
  it("acepta fechas reales del calendario", () => {
    for (const d of ["2026-11-14", "2028-02-29", "2026-01-01"]) {
      expect(DayKeySchema.safeParse(d).success, d).toBe(true);
    }
  });

  it("rechaza formatos y fechas imposibles", () => {
    for (const d of [
      "2026-13-01",
      "2026-02-30",
      "2027-02-29",
      "14/11/2026",
      "2026-11-14T10:00:00Z",
      "",
    ]) {
      expect(DayKeySchema.safeParse(d).success, d).toBe(false);
    }
  });
});

describe("corte del día por zona horaria (MET-05, L06, D18)", () => {
  it("un evento a las 23:30 locales cuenta en ese día y no en el siguiente (Córdoba y São Paulo)", () => {
    // 23:30 del 14/11 en UTC-3 = 02:30Z del 15/11
    const instant = new Date("2026-11-15T02:30:00Z");
    expect(toDayKey(instant, "America/Argentina/Cordoba")).toBe("2026-11-14");
    expect(toDayKey(instant, "America/Sao_Paulo")).toBe("2026-11-14");
    // el día UTC (partición cruda) ya es el siguiente
    expect(utcDayKey(instant)).toBe("2026-11-15");
  });

  it("el mismo instante cae en días distintos según la zona", () => {
    const instant = new Date("2026-11-14T16:00:00Z");
    expect(toDayKey(instant, "America/Argentina/Cordoba")).toBe("2026-11-14");
    expect(toDayKey(instant, "Asia/Tokyo")).toBe("2026-11-15");
  });

  it("respeta el cambio de horario de verano (New York, 1/11/2026)", () => {
    expect(toDayKey(new Date("2026-11-01T05:30:00Z"), "America/New_York")).toBe("2026-11-01");
    expect(toDayKey(new Date("2026-11-02T04:59:00Z"), "America/New_York")).toBe("2026-11-01");
    expect(toDayKey(new Date("2026-11-02T05:00:00Z"), "America/New_York")).toBe("2026-11-02");
  });

  it("el cambio de día es exacto en la medianoche local", () => {
    expect(toDayKey(new Date("2026-11-14T02:59:59Z"), "America/Argentina/Cordoba")).toBe(
      "2026-11-13",
    );
    expect(toDayKey(new Date("2026-11-14T03:00:00Z"), "America/Argentina/Cordoba")).toBe(
      "2026-11-14",
    );
  });

  it("una zona inválida lanza (la zona sale de `Tenant.timezone`, ya validada)", () => {
    expect(() => toDayKey(new Date(), "Mundo/Inexistente")).toThrow();
  });
});

describe("aritmética de días", () => {
  it("addDays cruza meses, años y el 29 de febrero", () => {
    expect(addDays("2026-11-14", 1)).toBe("2026-11-15");
    expect(addDays("2026-11-30", 1)).toBe("2026-12-01");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
    expect(addDays("2026-11-14", 0)).toBe("2026-11-14");
  });

  it("daysInclusive cuenta ambos extremos", () => {
    expect(daysInclusive("2026-11-14", "2026-11-14")).toBe(1);
    expect(daysInclusive("2026-11-01", "2026-11-30")).toBe(30);
    expect(daysInclusive("2026-12-30", "2027-01-02")).toBe(4);
  });
});
