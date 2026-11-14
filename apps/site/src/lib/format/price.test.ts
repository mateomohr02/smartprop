import { describe, expect, it } from "vitest";
import { formatExpenses, formatMinorAmount, formatPublicPrice } from "./price";

/** `Intl` separa moneda y numero con un espacio no cortable: se normaliza para comparar. */
const flat = (text: string | null) => text?.replace(/\s/g, " ") ?? null;

describe("formatMinorAmount (unidad minima -> texto, sin float)", () => {
  it("monto entero: sin decimales y con el codigo de moneda (como el prototipo)", () => {
    expect(flat(formatMinorAmount(14_500_000, "USD", "es"))).toBe("USD 145.000");
    expect(flat(formatMinorAmount(2_800_000, "USD", "es"))).toBe("USD 28.000");
  });

  it("con centavos muestra dos decimales", () => {
    expect(flat(formatMinorAmount(12_345_050, "ARS", "es"))).toBe("ARS 123.450,50");
  });

  it("respeta el formato numerico del idioma", () => {
    expect(flat(formatMinorAmount(14_500_000, "USD", "en"))).toBe("USD 145,000");
    expect(flat(formatMinorAmount(14_500_000, "BRL", "pt"))).toBe("BRL 145.000");
  });

  it("no pierde precision con montos grandes", () => {
    expect(flat(formatMinorAmount(999_999_999_901, "USD", "es"))).toBe("USD 9.999.999.999,01");
  });

  it.each([-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 2])("%s es invalido", (value) => {
    expect(() => formatMinorAmount(value, "USD", "es")).toThrow(RangeError);
  });
});

describe("formatPublicPrice", () => {
  it("precio oculto: null (el sitio muestra 'Consultar precio')", () => {
    expect(formatPublicPrice({ visible: false }, "es")).toBeNull();
  });

  it("precio visible: monto y moneda", () => {
    expect(
      flat(formatPublicPrice({ visible: true, amount: 14_500_000, currency: "USD" }, "es")),
    ).toBe("USD 145.000");
  });

  it("las expensas son siempre en ARS", () => {
    expect(flat(formatExpenses(5_000_000, "es"))).toBe("ARS 50.000");
  });
});
