import { describe, expect, it } from "vitest";
import type {
  PendingItems,
  SettlementLineRow,
} from "../../db/repositories/management/settlements.repository.js";
import { computeFor, sameLines, toNewLines } from "./settlements.logic.js";
import { lineLabel, settlementFileName } from "./settlements.mapper.js";

const ID = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const ITEMS: PendingItems = {
  payments: [
    {
      id: ID(1),
      paymentId: ID(101),
      kind: "collection",
      currency: "ARS",
      contractId: ID(201),
      contractNumber: 4,
      propertyId: ID(301),
      propertyAddress: "Av. Colón 1234",
      periodMonth: "2026-09-01",
      receivedOn: "2026-09-08",
      grossAmount: 30_000_000n,
      lateFeeAmount: 0n,
      feeAmount: 1_800_000n,
    },
  ],
  expenses: [
    {
      id: ID(2),
      expenseId: ID(102),
      currency: "ARS",
      contractId: ID(201),
      propertyId: ID(301),
      propertyAddress: "Av. Colón 1234",
      description: "Plomero",
      incurredOn: "2026-09-12",
      amount: 2_400_000n,
    },
  ],
  carryovers: [],
};

describe("settlements.logic · puente con computeSettlement", () => {
  it("CO-04: cobro 30.000.000, honorarios 1.800.000 y gasto 2.400.000 dan 25.800.000", () => {
    const computation = computeFor("ARS", "2026-09-30", ITEMS, []);
    expect(computation.lines.map((l) => [l.kind, l.amount])).toEqual([
      ["collection", 30_000_000n],
      ["fee", -1_800_000n],
      ["expense", -2_400_000n],
    ]);
    expect(computation.totals.netAmount).toBe(25_800_000n);
    expect(computation.outcome).toBe("pay");
    expect(toNewLines(computation.lines).map((l) => l.position)).toEqual([1, 2, 3]);
  });

  it("una exclusion saca el item del calculo y lo deja fuera de `included`", () => {
    const computation = computeFor("ARS", "2026-09-30", ITEMS, [
      { referenceType: "expense_owner_share", referenceId: ID(2) },
    ]);
    expect(computation.totals.netAmount).toBe(28_200_000n);
    expect(computation.excluded.expenseShareIds).toEqual([ID(2)]);
    expect(computation.included.expenseShareIds).toEqual([]);
  });

  it("lo posterior a la fecha de corte no entra", () => {
    const computation = computeFor("ARS", "2026-09-10", ITEMS, []);
    expect(computation.afterCutoff.expenseShareIds).toEqual([ID(2)]);
    expect(computation.totals.netAmount).toBe(28_200_000n);
  });
});

describe("settlements.logic · sameLines (la vista previa es lo que se emite)", () => {
  const computed = computeFor("ARS", "2026-09-30", ITEMS, []).lines;
  const stored = (
    lines: typeof computed,
  ): Pick<SettlementLineRow, "kind" | "referenceType" | "referenceId" | "amount">[] =>
    lines.map((l) => ({
      kind: l.kind,
      referenceType: l.referenceType,
      referenceId: l.referenceId,
      amount: l.amount,
    }));

  it("lo mismo en otro orden es lo mismo", () => {
    expect(sameLines([...stored(computed)].reverse(), computed)).toBe(true);
  });

  it("una linea de mas, de menos o con otro importe es distinta", () => {
    expect(sameLines(stored(computed).slice(1), computed)).toBe(false);
    expect(sameLines(stored(computed), computed.slice(1))).toBe(false);
    const other = stored(computed).map((l, i) => (i === 0 ? { ...l, amount: l.amount + 1n } : l));
    expect(sameLines(other, computed)).toBe(false);
  });
});

describe("settlements.mapper · rotulos", () => {
  const base: SettlementLineRow = {
    id: ID(9),
    position: 1,
    kind: "collection",
    referenceType: "payment_owner_share",
    referenceId: ID(1),
    contractId: ID(201),
    contractNumber: 4,
    propertyId: ID(301),
    propertyAddress: "Av. Siempreviva 742",
    periodMonth: "2026-09-01",
    amount: 1n,
    expenseDescription: null,
    carriedNumber: null,
  };

  it("cobro, honorarios, reversa, gasto y arrastre", () => {
    expect(lineLabel(base)).toBe("Cobro 09/2026 · Av. Siempreviva 742");
    expect(lineLabel({ ...base, kind: "fee" })).toBe("Honorarios 09/2026 · Av. Siempreviva 742");
    expect(lineLabel({ ...base, kind: "reversal", periodMonth: null })).toBe(
      "Reversa de cobro · Av. Siempreviva 742",
    );
    expect(
      lineLabel({
        ...base,
        kind: "expense",
        referenceType: "expense_owner_share",
        expenseDescription: "Plomero",
      }),
    ).toBe("Gasto: Plomero · Av. Siempreviva 742");
    expect(
      lineLabel({
        ...base,
        kind: "carryover",
        referenceType: "owner_settlement",
        carriedNumber: 12,
        propertyAddress: null,
      }),
    ).toBe("Arrastre de la liquidación 12");
  });

  it("un rotulo largo se recorta a 160 caracteres", () => {
    expect(lineLabel({ ...base, propertyAddress: "x".repeat(400) })).toHaveLength(160);
  });

  it("el nombre del archivo distingue la version anulada", () => {
    expect(settlementFileName(17, false)).toBe("liquidacion-17.pdf");
    expect(settlementFileName(17, true)).toBe("liquidacion-17-anulada.pdf");
  });
});
