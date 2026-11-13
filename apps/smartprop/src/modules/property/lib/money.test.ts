import { describe, expect, it } from "vitest";
import { formatMoney, minorToInput, parseMoneyInput } from "./money";

describe("parseMoneyInput", () => {
  it.each([
    ["145000", 14_500_000],
    ["145.000", 14_500_000],
    ["145.000,5", 14_500_050],
    ["145.000,50", 14_500_050],
    ["0,05", 5],
    ["1.234.567", 123_456_700],
    ["  99  ", 9_900],
  ])("%s -> %i (entero en la unidad minima)", (text, minor) => {
    expect(parseMoneyInput(text)).toEqual({ ok: true, minor });
  });

  it("vacio es null (sin precio todavia)", () => {
    expect(parseMoneyInput("")).toEqual({ ok: true, minor: null });
    expect(parseMoneyInput("   ")).toEqual({ ok: true, minor: null });
  });

  it.each(["145.5", "1.45", "12,345", "abc", "-5", "1,5,5", "10.00", "1e5", "$100"])(
    "rechaza %s en vez de adivinar el formato",
    (text) => {
      expect(parseMoneyInput(text).ok).toBe(false);
    },
  );

  it("rechaza lo que supera el tope del contrato", () => {
    expect(parseMoneyInput("99.999.999.999.999").ok).toBe(false);
  });

  it("nunca devuelve un numero con decimales", () => {
    for (const text of ["0,01", "19,99", "100,10", "7.777,77"]) {
      const result = parseMoneyInput(text);
      expect(result.ok && Number.isInteger(result.minor)).toBe(true);
    }
  });
});

describe("minorToInput y formatMoney", () => {
  it("ida y vuelta sin perdida", () => {
    for (const minor of [1, 99, 100, 14_500_000, 14_500_050, 123_456_789]) {
      expect(parseMoneyInput(minorToInput(minor))).toEqual({ ok: true, minor });
    }
  });

  it("sin decimales cuando son cero y con dos cuando no", () => {
    expect(minorToInput(14_500_000)).toBe("145.000");
    expect(minorToInput(14_500_005)).toBe("145.000,05");
    expect(minorToInput(null)).toBe("");
  });

  it("formatea como el prototipo y oculta el precio cuando corresponde", () => {
    expect(formatMoney(14_500_000, "USD")).toBe("USD 145.000");
    expect(formatMoney(14_500_000, "USD", false)).toBe("Consultar");
    expect(formatMoney(null, "ARS")).toBe("Consultar");
  });
});
