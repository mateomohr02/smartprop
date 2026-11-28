import { describe, expect, it } from "vitest";
import { formatIndexInput, formatIndexValue, parseIndexDecimal } from "./decimal";

describe("parseIndexDecimal · conversion de texto a valueE6 sin float", () => {
  it.each([
    ["8,123456", 8_123_456],
    ["8.123456", 8_123_456],
    ["  8,123456  ", 8_123_456],
    ["8", 8_000_000],
    ["8,5", 8_500_000],
    ["0,000001", 1],
    [",5", 500_000],
    ["5,", 5_000_000],
    ["+8,1", 8_100_000],
    ["007,25", 7_250_000],
  ])("%s -> %d", (text, expected) => {
    expect(parseIndexDecimal(text)).toEqual({ ok: true, valueE6: expected });
  });

  it("no pierde precision donde un float la perderia", () => {
    // 0,1 + 0,2 y 1,005 * 1e6 fallan con float; con texto son exactos.
    expect(parseIndexDecimal("1,005")).toEqual({ ok: true, valueE6: 1_005_000 });
    expect(parseIndexDecimal("4503599,627370")).toEqual({ ok: true, valueE6: 4_503_599_627_370 });
    expect(parseIndexDecimal("999999999,999999")).toEqual({
      ok: true,
      valueE6: 999_999_999_999_999,
    });
  });

  it("acepta separador de miles cuando el otro signo es el decimal", () => {
    expect(parseIndexDecimal("1.234,567891")).toEqual({ ok: true, valueE6: 1_234_567_891 });
    expect(parseIndexDecimal("1,234.567891")).toEqual({ ok: true, valueE6: 1_234_567_891 });
    expect(parseIndexDecimal("1.234.567")).toEqual({ ok: true, valueE6: 1_234_567_000_000 });
    expect(parseIndexDecimal("1,234,567")).toEqual({ ok: true, valueE6: 1_234_567_000_000 });
  });

  it("un solo signo se toma como decimal", () => {
    expect(parseIndexDecimal("1.234")).toEqual({ ok: true, valueE6: 1_234_000 });
    expect(parseIndexDecimal("1,234")).toEqual({ ok: true, valueE6: 1_234_000 });
  });

  it("los ceros sobrantes a la derecha no cuentan como decimales", () => {
    expect(parseIndexDecimal("8,1234560")).toEqual({ ok: true, valueE6: 8_123_456 });
    expect(parseIndexDecimal("8,000000000")).toEqual({ ok: true, valueE6: 8_000_000 });
  });

  it("rechaza mas de 6 decimales significativos en vez de redondear", () => {
    expect(parseIndexDecimal("8,1234567")).toEqual({ ok: false, reason: "too_many_decimals" });
    expect(parseIndexDecimal("8.0000001")).toEqual({ ok: false, reason: "too_many_decimals" });
  });

  it.each([
    ["-8,5", "negative"],
    ["-0,000001", "negative"],
    ["0", "zero"],
    ["0,000000", "zero"],
    ["-0", "negative"],
    ["", "empty"],
    ["   ", "empty"],
    ["abc", "not_a_number"],
    ["8,1a", "not_a_number"],
    ["-", "not_a_number"],
    [",", "not_a_number"],
    ["1e5", "not_a_number"],
    ["8,5,3", "not_a_number"],
    ["1.23.456", "not_a_number"],
    ["1.234,5.6", "not_a_number"],
    ["1,234.5,6", "not_a_number"],
    ["$ 8,5", "not_a_number"],
  ] as const)("%j -> %s", (text, reason) => {
    expect(parseIndexDecimal(text)).toEqual({ ok: false, reason });
  });

  it("rechaza un valor por encima del tope de la API (10^15 en valueE6)", () => {
    expect(parseIndexDecimal("1000000000")).toEqual({ ok: true, valueE6: 1_000_000_000_000_000 });
    expect(parseIndexDecimal("1000000000,000001")).toEqual({ ok: false, reason: "too_high" });
    expect(parseIndexDecimal("99999999999999999999")).toEqual({ ok: false, reason: "too_high" });
  });
});

describe("formatIndexValue · numero legible", () => {
  it.each([
    [8_123_456, "8,123456"],
    [1, "0,000001"],
    [8_000_000, "8,000000"],
    [7_123_456_789, "7.123,456789"],
    [1_234_567_000_000, "1.234.567,000000"],
  ])("%d -> %s", (value, text) => {
    expect(formatIndexValue(value)).toBe(text);
  });

  it("formatIndexInput precarga sin separador de miles y vuelve al mismo valor", () => {
    expect(formatIndexInput(7_123_456_789)).toBe("7123,456789");
    for (const value of [1, 8_123_456, 7_123_456_789, 999_999_999_999_999]) {
      expect(parseIndexDecimal(formatIndexInput(value))).toEqual({ ok: true, valueE6: value });
      expect(parseIndexDecimal(formatIndexValue(value))).toEqual({ ok: true, valueE6: value });
    }
  });
});
