import { describe, expect, it } from "vitest";
import { addDaysToLocalDay, lastDayOfMonth } from "../../index.js";

describe("addDaysToLocalDay", () => {
  it("suma y resta días con el calendario real, año bisiesto incluido", () => {
    expect(addDaysToLocalDay("2026-03-01", 1)).toBe("2026-03-02");
    expect(addDaysToLocalDay("2028-03-01", -1)).toBe("2028-02-29");
    expect(addDaysToLocalDay("2027-03-01", -1)).toBe("2027-02-28");
    expect(addDaysToLocalDay("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDaysToLocalDay("2027-01-01", -10)).toBe("2026-12-22");
    expect(addDaysToLocalDay("2026-04-01", 9)).toBe("2026-04-10");
    expect(addDaysToLocalDay("2026-04-01", 0)).toBe("2026-04-01");
  });

  it("rechaza un día inválido, días no enteros y un resultado fuera del calendario", () => {
    expect(() => addDaysToLocalDay("2026-02-30", 1)).toThrow(RangeError);
    expect(() => addDaysToLocalDay("2026-02-01", 1.5)).toThrow(RangeError);
    expect(() => addDaysToLocalDay("2999-12-31", 1)).toThrow(RangeError);
    expect(() => addDaysToLocalDay("1900-01-01", -1)).toThrow(RangeError);
  });
});

describe("lastDayOfMonth", () => {
  it("devuelve el último día del mes, con febrero bisiesto y no bisiesto", () => {
    expect(lastDayOfMonth("2026-01-10")).toBe("2026-01-31");
    expect(lastDayOfMonth("2026-04-01")).toBe("2026-04-30");
    expect(lastDayOfMonth("2027-02-01")).toBe("2027-02-28");
    expect(lastDayOfMonth("2028-02-10")).toBe("2028-02-29");
    expect(lastDayOfMonth("2026-12-31")).toBe("2026-12-31");
  });

  it("rechaza un día que no existe", () => {
    expect(() => lastDayOfMonth("2026-02-30")).toThrow(RangeError);
  });
});
