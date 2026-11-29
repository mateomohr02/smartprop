import { SETTLEMENT_PDF_LEGEND, SETTLEMENT_VOID_MARK } from "@smartprop/shared";
import { describe, expect, it } from "vitest";
import { extractPdfText as extractText } from "../../../test-utils/pdf-text.js";
import {
  buildSettlementDefinition,
  renderSettlement,
  type SettlementPdfData,
  type SettlementPdfLine,
} from "./settlement.js";

/** CO-04: liquidacion de García (cobro 30.000.000 − honorarios 1.800.000 − gasto 2.400.000 = 25.800.000). */
const BASE: SettlementPdfData = {
  agencyName: "Inmobiliaria Ñandú S. R. L.",
  agencyCuit: "30-12345678-9",
  number: 17,
  issuedOn: "2026-09-30",
  documentCreatedAt: "2026-09-30T15:30:00.000Z",
  voided: false,
  voidedOn: null,
  ownerName: "María José García",
  currency: "ARS",
  cutoffDate: "2026-09-30",
  groups: [
    {
      propertyAddress: "Av. Colón 1234, 5.º B, Córdoba",
      lines: [
        {
          kind: "collection",
          periodMonth: "2026-09-01",
          contractNumber: 4,
          detail: null,
          amount: 30_000_000,
        },
        {
          kind: "fee",
          periodMonth: "2026-09-01",
          contractNumber: 4,
          detail: null,
          amount: -1_800_000,
        },
        {
          kind: "expense",
          periodMonth: null,
          contractNumber: 4,
          detail: "Plomero · pérdida",
          amount: -2_400_000,
        },
      ],
      subtotal: 25_800_000,
    },
  ],
  totals: {
    grossAmount: 30_000_000,
    lateFeeAmount: 0,
    feeAmount: 1_800_000,
    expenseAmount: 2_400_000,
    carryoverAmount: 0,
    netAmount: 25_800_000,
  },
};

describe("renderSettlement · contenido (L18-09)", () => {
  it("lleva numero, propietario, inmueble, lineas, totales al centavo y el pie", async () => {
    const pdf = await renderSettlement(BASE);
    expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    const text = (await extractText(pdf)).pages.join(" ");
    expect(text).toContain("Liquidación 17");
    expect(text).toContain("Fecha de emisión: 30/09/2026");
    expect(text).toContain("María José García");
    expect(text).toContain("Av. Colón 1234, 5.º B, Córdoba");
    expect(text).toContain("Inmobiliaria Ñandú S. R. L.");
    expect(text).toContain("CUIT 30-12345678-9");
    expect(text).toContain("Septiembre 2026");
    expect(text).toContain("$ 300.000,00");
    expect(text).toContain("-$ 18.000,00");
    expect(text).toContain("-$ 24.000,00");
    expect(text).toContain("Gasto: Plomero · pérdida");
    expect(text).toContain("Subtotal: $ 258.000,00");
    expect(text).toContain("Cobrado: $ 300.000,00");
    expect(text).toContain("Honorarios de administración: -$ 18.000,00");
    expect(text).toContain("Gastos: -$ 24.000,00");
    expect(text).toContain("Neto a transferir: $ 258.000,00");
    expect(text).toContain(SETTLEMENT_PDF_LEGEND);
    expect(text).not.toContain(SETTLEMENT_VOID_MARK);
  });

  it("agrupa por inmueble con su subtotal y manda el arrastre al final", async () => {
    const lines = (kind: SettlementPdfLine["kind"], amount: number): SettlementPdfLine => ({
      kind,
      periodMonth: "2026-10-01",
      contractNumber: 9,
      detail: null,
      amount,
    });
    const data: SettlementPdfData = {
      ...BASE,
      groups: [
        {
          propertyAddress: "Calle Uno 1",
          lines: [lines("collection", 1_000_00)],
          subtotal: 1_000_00,
        },
        {
          propertyAddress: "Calle Dos 2",
          lines: [lines("collection", 2_000_00)],
          subtotal: 2_000_00,
        },
        {
          propertyAddress: null,
          lines: [
            {
              kind: "carryover",
              periodMonth: null,
              contractNumber: null,
              detail: "la liquidación 12",
              amount: -500_00,
            },
          ],
          subtotal: -500_00,
        },
      ],
      totals: {
        ...BASE.totals,
        grossAmount: 3_000_00,
        feeAmount: 0,
        expenseAmount: 0,
        carryoverAmount: -500_00,
        netAmount: 2_500_00,
      },
    };
    const text = (await extractText(await renderSettlement(data))).pages.join(" ");
    expect(text.indexOf("Calle Uno 1")).toBeLessThan(text.indexOf("Calle Dos 2"));
    expect(text.indexOf("Calle Dos 2")).toBeLessThan(text.indexOf("Otros conceptos"));
    expect(text).toContain("Arrastre de la liquidación 12");
    expect(text).toContain("Subtotal: -$ 500,00");
    expect(text).toContain("Neto a transferir: $ 2.500,00");
  });

  it("con neto negativo no dice «a transferir» y avisa que se arrastra", async () => {
    const data: SettlementPdfData = {
      ...BASE,
      totals: { ...BASE.totals, netAmount: -150_00 },
    };
    const text = (await extractText(await renderSettlement(data))).pages.join(" ");
    expect(text).not.toContain("Neto a transferir");
    expect(text).toContain("Neto: -$ 150,00");
    expect(text).toContain("se arrastra a la próxima liquidación");
  });

  it("USD con prefijo propio", async () => {
    const text = (
      await extractText(await renderSettlement({ ...BASE, currency: "USD" }))
    ).pages.join(" ");
    expect(text).toContain("Neto a transferir: US$ 258.000,00");
  });

  it("muchas lineas no pierden filas (salto de pagina) y el pie va en cada pagina", async () => {
    const lines: SettlementPdfLine[] = Array.from({ length: 90 }, (_, i) => ({
      kind: "collection",
      periodMonth: `2026-${String((i % 12) + 1).padStart(2, "0")}-01`,
      contractNumber: 4,
      detail: null,
      amount: 100,
    }));
    const { pages } = await extractText(
      await renderSettlement({
        ...BASE,
        groups: [{ propertyAddress: "Calle Larga 1", lines, subtotal: 9_000 }],
        totals: {
          ...BASE.totals,
          grossAmount: 9_000,
          feeAmount: 0,
          expenseAmount: 0,
          netAmount: 9_000,
        },
      }),
    );
    expect(pages.length).toBeGreaterThan(1);
    for (const page of pages) expect(page).toContain(SETTLEMENT_PDF_LEGEND);
    expect(pages.join(" ").match(/Cobro · contrato 4/g)?.length).toBe(90);
  });

  it("fecha de creacion tomada de los datos (no del reloj del sistema)", async () => {
    const { info } = await extractText(await renderSettlement(BASE));
    expect(String(info.CreationDate)).toContain("20260930153000");
  });
});

describe("renderSettlement · anulada", () => {
  const VOIDED: SettlementPdfData = {
    ...BASE,
    voided: true,
    voidedOn: "2026-10-02",
    documentCreatedAt: "2026-10-02T10:00:00.000Z",
  };

  it("lleva la marca ANULADA, el dia y conserva el numero", async () => {
    const text = (await extractText(await renderSettlement(VOIDED))).pages.join(" ");
    expect(text).toContain(SETTLEMENT_VOID_MARK);
    expect(text).toContain("Liquidación anulada el 02/10/2026");
    expect(text).toContain("Liquidación 17");
    expect(text).toContain(SETTLEMENT_PDF_LEGEND);
    expect(buildSettlementDefinition(VOIDED).info?.title).toBe(
      `Liquidación 17 (${SETTLEMENT_VOID_MARK})`,
    );
  });

  it("sin dia de anulacion igual lleva la marca", async () => {
    const text = (
      await extractText(await renderSettlement({ ...VOIDED, voidedOn: null }))
    ).pages.join(" ");
    expect(text).toContain("Liquidación anulada. El número");
  });
});

describe("renderSettlement · determinismo y datos invalidos", () => {
  it("mismo dato, mismos bytes; otro dato, otros bytes", async () => {
    const [a, b] = [await renderSettlement(BASE), await renderSettlement({ ...BASE })];
    expect(a.equals(b)).toBe(true);
    expect((await renderSettlement({ ...BASE, number: 18 })).equals(a)).toBe(false);
  });

  it("un numero fuera de rango no genera un PDF", async () => {
    await expect(renderSettlement({ ...BASE, number: 0 })).rejects.toThrow(RangeError);
  });

  it("un monto no entero no genera un PDF", async () => {
    await expect(
      renderSettlement({ ...BASE, totals: { ...BASE.totals, netAmount: 1.5 } }),
    ).rejects.toThrow(RangeError);
  });
});
