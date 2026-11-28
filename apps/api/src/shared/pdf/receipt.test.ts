import { RECEIPT_LEGEND, RECEIPT_VOID_MARK } from "@smartprop/shared";
import { describe, expect, it } from "vitest";
import { extractPdfText as extractText } from "../../../test-utils/pdf-text.js";
import { formatAmount, formatDay, formatPeriod } from "./pdf-format.js";
import { buildReceiptDefinition, renderReceipt, type ReceiptPdfData } from "./receipt.js";

const BASE: ReceiptPdfData = {
  agencyName: "Inmobiliaria Ñandú S. R. L.",
  agencyCuit: "30-12345678-9",
  pointOfSale: 1,
  number: 123,
  issuedOn: "2026-11-09",
  documentCreatedAt: "2026-11-09T15:30:00.000Z",
  voided: false,
  voidedOn: null,
  contractNumber: 7,
  propertyAddress: "Av. Colón 1234, 5.º B, Córdoba",
  lesseeName: "María José Peña",
  currency: "ARS",
  amount: 101_010 + 2_575,
  principalAmount: 101_010,
  lateFeeAmount: 2_575,
  receivedOn: "2026-11-08",
  method: "bank_transfer",
  reference: "Transferencia 0099",
  allocations: [
    { periodMonth: "2026-10-01", lineKind: "rent", kind: "line", amount: 100_000 },
    { periodMonth: "2026-10-01", lineKind: "expenses", kind: "line", amount: 1_010 },
    { periodMonth: "2026-10-01", lineKind: null, kind: "late_fee", amount: 2_575 },
  ],
};

describe("renderReceipt · contenido (L17-23)", () => {
  it("lleva numero, fecha, inquilino, direccion, periodos, importes al centavo y el pie", async () => {
    const pdf = await renderReceipt(BASE);
    expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    const { pages } = await extractText(pdf);
    const text = pages.join(" ");
    expect(text).toContain("R 0001-00000123");
    expect(text).toContain("Fecha de emisión: 09/11/2026");
    expect(text).toContain("María José Peña");
    expect(text).toContain("Av. Colón 1234, 5.º B, Córdoba");
    expect(text).toContain("Inmobiliaria Ñandú S. R. L.");
    expect(text).toContain("CUIT 30-12345678-9");
    expect(text).toContain("Octubre 2026");
    expect(text).toContain("Alquiler");
    expect(text).toContain("Expensas");
    expect(text).toContain("Punitorios");
    expect(text).toContain("Fecha de cobro 08/11/2026");
    expect(text).toContain("Transferencia bancaria");
    expect(text).toContain("Transferencia 0099");
    // Importes al centavo.
    expect(text).toContain("$ 1.000,00");
    expect(text).toContain("$ 10,10");
    expect(text).toContain("$ 25,75");
    expect(text).toContain("Total recibido: $ 1.035,85");
    expect(text).toContain("Alquiler y cargos: $ 1.010,10");
    expect(text).toContain(RECEIPT_LEGEND);
    // Un recibo vigente no lleva la marca.
    expect(text).not.toContain(RECEIPT_VOID_MARK);
  });

  it("embebe tildes y «ñ» sin perder caracteres", async () => {
    const { pages } = await extractText(await renderReceipt(BASE));
    for (const word of ["Ñandú", "Colón", "María José Peña", "emisión", "Período"]) {
      expect(pages.join(" ")).toContain(word);
    }
  });

  it("fecha de creacion tomada de los datos (no del reloj del sistema)", async () => {
    const { info } = await extractText(await renderReceipt(BASE));
    expect(String(info.CreationDate)).toContain("20261109153000");
    expect(String(info.ModDate)).toContain("20261109153000");
  });

  it("sin referencia ni CUIT omite esas filas", async () => {
    const { pages } = await extractText(
      await renderReceipt({ ...BASE, reference: null, agencyCuit: null }),
    );
    const text = pages.join(" ");
    expect(text).not.toContain("Referencia");
    expect(text).not.toContain("CUIT");
  });

  it("USD con prefijo propio y centavos", async () => {
    const { pages } = await extractText(
      await renderReceipt({
        ...BASE,
        currency: "USD",
        amount: 50_000,
        principalAmount: 50_000,
        lateFeeAmount: 0,
        allocations: [
          { periodMonth: "2026-10-01", lineKind: "rent", kind: "line", amount: 50_000 },
        ],
      }),
    );
    expect(pages.join(" ")).toContain("Total recibido: US$ 500,00");
  });

  it("es el recibo del inquilino: sin honorarios ni partes de propietario", async () => {
    const text = (await extractText(await renderReceipt(BASE))).pages.join(" ").toLowerCase();
    for (const word of ["honorario", "propietario", "comisión", "neto"]) {
      expect(text).not.toContain(word);
    }
    // Y la definicion no tiene donde llevarlos.
    const keys = JSON.stringify(Object.keys(BASE));
    expect(keys).not.toMatch(/"(feeAmount|adminFee|owner|share|honorar)[A-Za-z]*"/i);
  });

  it("muchas imputaciones no pierden filas (salto de pagina)", async () => {
    const allocations = Array.from({ length: 80 }, (_, i) => ({
      periodMonth: `2026-${String((i % 12) + 1).padStart(2, "0")}-01`,
      lineKind: "rent" as const,
      kind: "line" as const,
      amount: 100,
    }));
    const { pages } = await extractText(
      await renderReceipt({
        ...BASE,
        allocations,
        amount: 8_000,
        principalAmount: 8_000,
        lateFeeAmount: 0,
      }),
    );
    expect(pages.length).toBeGreaterThan(1);
    // El pie de la leyenda aparece en cada pagina.
    for (const page of pages) expect(page).toContain(RECEIPT_LEGEND);
  });
});

describe("renderReceipt · anulado (L17-24, L22)", () => {
  const VOIDED: ReceiptPdfData = {
    ...BASE,
    voided: true,
    voidedOn: "2026-11-12",
    documentCreatedAt: "2026-11-12T10:00:00.000Z",
  };

  it("lleva la marca ANULADO, el dia de la anulacion y conserva el numero", async () => {
    const text = (await extractText(await renderReceipt(VOIDED))).pages.join(" ");
    expect(text).toContain(RECEIPT_VOID_MARK);
    expect(text).toContain("Recibo anulado el 12/11/2026");
    expect(text).toContain("R 0001-00000123");
    expect(text).toContain(RECEIPT_LEGEND);
  });

  it("sin dia de anulacion igual lleva la marca", async () => {
    const text = (await extractText(await renderReceipt({ ...VOIDED, voidedOn: null }))).pages.join(
      " ",
    );
    expect(text).toContain(RECEIPT_VOID_MARK);
    expect(text).toContain("Recibo anulado.");
  });

  it("la marca va en el titulo del PDF", () => {
    const definition = buildReceiptDefinition(VOIDED);
    expect(definition.info?.title).toBe(`Recibo R 0001-00000123 (${RECEIPT_VOID_MARK})`);
    expect(buildReceiptDefinition(BASE).info?.title).toBe("Recibo R 0001-00000123");
  });
});

describe("renderReceipt · determinismo", () => {
  it("mismo dato, mismo contenido y mismos bytes", async () => {
    const [a, b] = [await renderReceipt(BASE), await renderReceipt({ ...BASE })];
    expect((await extractText(a)).pages).toEqual((await extractText(b)).pages);
    expect(a.equals(b)).toBe(true);
  });

  it("otro dato, otro contenido", async () => {
    const a = await renderReceipt(BASE);
    const b = await renderReceipt({ ...BASE, number: 124 });
    expect(a.equals(b)).toBe(false);
  });

  it("no depende del reloj del sistema", async () => {
    const a = await renderReceipt(BASE);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const b = await renderReceipt(BASE);
    expect(a.equals(b)).toBe(true);
  });
});

describe("renderReceipt · datos invalidos", () => {
  it("un numero de recibo fuera de rango no genera un PDF", async () => {
    await expect(renderReceipt({ ...BASE, number: 0 })).rejects.toThrow(RangeError);
    await expect(renderReceipt({ ...BASE, pointOfSale: 10_000 })).rejects.toThrow(RangeError);
  });

  it("un monto no entero no genera un PDF", async () => {
    await expect(renderReceipt({ ...BASE, amount: 1.5 })).rejects.toThrow(RangeError);
  });
});

describe("pdf-format", () => {
  it("formatAmount: miles, centavos, signo y moneda", () => {
    expect(formatAmount(0, "ARS")).toBe("$ 0,00");
    expect(formatAmount(5, "ARS")).toBe("$ 0,05");
    expect(formatAmount(100, "ARS")).toBe("$ 1,00");
    expect(formatAmount(101_010, "ARS")).toBe("$ 1.010,10");
    expect(formatAmount(123_456_789, "ARS")).toBe("$ 1.234.567,89");
    expect(formatAmount(-5, "ARS")).toBe("-$ 0,05");
    expect(formatAmount(9_000_000_000_000_000, "USD")).toBe("US$ 90.000.000.000.000,00");
    expect(() => formatAmount(0.5, "ARS")).toThrow(RangeError);
  });

  it("formatDay y formatPeriod", () => {
    expect(formatDay("2026-05-09")).toBe("09/05/2026");
    expect(formatPeriod("2026-05-01")).toBe("Mayo 2026");
    expect(formatPeriod("2026-12-01")).toBe("Diciembre 2026");
    expect(() => formatDay("9/5/2026")).toThrow(RangeError);
    expect(() => formatPeriod("2026-13-01")).toThrow(RangeError);
  });
});
