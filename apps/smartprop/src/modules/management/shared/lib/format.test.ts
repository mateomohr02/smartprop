import { describe, expect, it } from "vitest";
import { formatInstant, formatInstantDay, formatLocalDay, formatPeriod, todayIn } from "./dates";
import { formatBytes } from "./files";
import {
  bpToInput,
  equalSharesBp,
  formatBp,
  formatMoney,
  minorToInput,
  parseBpInput,
  parseMoneyInput,
} from "./money";

const NBSP = " ";

describe("formatMoney · enteros en centavos, sin float", () => {
  it.each([
    [0, "ARS", `$${NBSP}0,00`],
    [5, "ARS", `$${NBSP}0,05`],
    [150_000, "ARS", `$${NBSP}1.500,00`],
    [123_456_789, "ARS", `$${NBSP}1.234.567,89`],
    [1_000, "USD", `US$${NBSP}10,00`],
    [-2_550, "ARS", `-$${NBSP}25,50`],
  ])("%s %s -> %s", (amount, currency, expected) => {
    expect(formatMoney(amount, currency)).toBe(expected);
  });

  it("no pierde precision con importes grandes (usa bigint)", () => {
    expect(formatMoney(9_000_000_000_000_000, "ARS")).toBe(`$${NBSP}90.000.000.000.000,00`);
    expect(formatMoney(9_007_199_254_740_991n, "ARS")).toBe(`$${NBSP}90.071.992.547.409,91`);
  });

  it("rechaza un importe que no es entero", () => {
    expect(() => formatMoney(10.5, "ARS")).toThrow(RangeError);
  });
});

describe("parseMoneyInput · lo que escribe la persona -> centavos", () => {
  it.each([
    ["1500", 150_000],
    ["1.500", 150_000],
    ["1.500,50", 150_050],
    ["1500,5", 150_050],
    ["1500.50", 150_050],
    ["0,05", 5],
    ["1.234.567", 123_456_700],
    [" 20 ", 2_000],
  ])("%s -> %s", (raw, expected) => {
    expect(parseMoneyInput(raw)).toBe(expected);
  });

  it.each(["", "abc", "1,234,5", "10,999", "-5", "1,2,3", "9999999999999999999"])(
    "%s no es un importe valido",
    (raw) => {
      expect(parseMoneyInput(raw)).toBeNull();
    },
  );

  it("ida y vuelta con minorToInput", () => {
    expect(minorToInput(150_050)).toBe("1500,50");
    expect(parseMoneyInput(minorToInput(150_050))).toBe(150_050);
  });
});

describe("porcentajes en basis points", () => {
  it.each([
    [10_000, `100${NBSP}%`],
    [5_000, `50${NBSP}%`],
    [3_333, `33,33${NBSP}%`],
    [2_550, `25,5${NBSP}%`],
    [1, `0,01${NBSP}%`],
  ])("formatBp(%s)", (bp, expected) => {
    expect(formatBp(bp)).toBe(expected);
  });

  it.each([
    ["50", 5_000],
    ["33,33", 3_333],
    ["33.33", 3_333],
    ["12,5", 1_250],
    ["100 %", 10_000],
    ["0,01", 1],
  ])("parseBpInput(%s) = %s", (raw, expected) => {
    expect(parseBpInput(raw)).toBe(expected);
  });

  it.each(["", "0", "100,01", "101", "33,333", "abc", "-5"])(
    "%s no es un porcentaje valido",
    (raw) => {
      expect(parseBpInput(raw)).toBeNull();
    },
  );

  it("bpToInput es el texto editable", () => {
    expect(bpToInput(3_333)).toBe("33,33");
    expect(bpToInput(5_000)).toBe("50");
  });

  it.each([1, 2, 3, 4, 6, 7, 13])("equalSharesBp(%s) suma exactamente 100 %", (count) => {
    const parts = equalSharesBp(count);
    expect(parts).toHaveLength(count);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(10_000);
    expect(Math.max(...parts) - Math.min(...parts)).toBeLessThanOrEqual(1);
  });
});

describe("fechas", () => {
  it("un dia de negocio se muestra tal cual, sin pasar por Date ni por la zona", () => {
    expect(formatLocalDay("2026-11-01")).toBe("01/11/2026");
    expect(formatLocalDay("2026-02-31")).toBe("2026-02-31");
  });

  it("un instante UTC se muestra en la zona de la inmobiliaria (corte de dia)", () => {
    // 01:30 UTC del 2 de noviembre es todavia el 1 en Buenos Aires (UTC-3).
    expect(formatInstantDay("2026-11-02T01:30:00.000Z", "America/Argentina/Buenos_Aires")).toBe(
      "01/11/2026",
    );
    expect(formatInstantDay("2026-11-02T01:30:00.000Z", "UTC")).toBe("02/11/2026");
  });

  it("una zona invalida cae en la de Argentina", () => {
    expect(formatInstantDay("2026-11-02T01:30:00.000Z", "No/Existe")).toBe("01/11/2026");
  });
});

describe("periodos, instantes y dias de hoy", () => {
  it("formatPeriod: mes abreviado y año; lo invalido queda igual", () => {
    expect(formatPeriod("2026-12-01")).toBe("dic 2026");
    expect(formatPeriod("2026-01")).toBe("ene 2026");
    expect(formatPeriod("xx")).toBe("xx");
  });

  it("formatInstant: fecha y hora en la zona de la inmobiliaria", () => {
    expect(formatInstant("2026-11-13T13:42:00.000Z", "America/Argentina/Cordoba")).toBe(
      "13/11/2026 10:42",
    );
  });

  it("todayIn: el dia depende de la zona horaria", () => {
    const now = new Date("2026-11-27T01:30:00.000Z");
    expect(todayIn("America/Argentina/Cordoba", now)).toBe("2026-11-26");
    expect(todayIn("UTC", now)).toBe("2026-11-27");
  });

  it("formatBytes: KB o MB legibles", () => {
    expect(formatBytes(250_000)).toBe("244 KB");
    expect(formatBytes(2_621_440)).toBe("2,5 MB");
    expect(formatBytes(1)).toBe("1 KB");
  });
});
