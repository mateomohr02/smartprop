import { describe, expect, it } from "vitest";
import {
  canonicalEntries,
  invertEntries,
  sameContent,
  type ContentShape,
} from "./ledger.content.js";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const SOURCE = "33333333-3333-4333-8333-333333333333";

const base: ContentShape = {
  kind: "lease_payment",
  sourceType: "lease_payment",
  sourceId: SOURCE,
  reversesTransactionId: null,
  reasonCode: null,
  entries: [
    { accountId: A, direction: "debit", amount: 1000n, currency: "ARS" },
    { accountId: B, direction: "credit", amount: 1000n, currency: "ARS" },
  ],
};

describe("ledger.content · contenido de un asiento para la idempotencia", () => {
  it("el mismo contenido es igual, aunque las lineas lleguen en otro orden", () => {
    expect(sameContent(base, { ...base, entries: [...base.entries].reverse() })).toBe(true);
  });

  it.each([
    ["otro tipo", { kind: "expense_payment" as const }],
    ["otro tipo de origen", { sourceType: "expense" as const }],
    ["otro origen", { sourceId: A }],
    ["otra transaccion revertida", { reversesTransactionId: A }],
    ["otro motivo", { reasonCode: "duplicate" as const }],
  ])("%s es otro contenido", (_name, change) => {
    expect(sameContent(base, { ...base, ...change })).toBe(false);
  });

  it("otro monto, otra cuenta, otro lado o otra moneda es otro contenido", () => {
    const [debit, credit] = base.entries as [
      ContentShape["entries"][number],
      ContentShape["entries"][number],
    ];
    for (const changed of [
      { ...debit, amount: 1001n },
      { ...debit, accountId: SOURCE },
      { ...debit, direction: "credit" as const },
      { ...debit, currency: "USD" as const },
    ]) {
      expect(sameContent(base, { ...base, entries: [changed, credit] })).toBe(false);
    }
  });

  it("una linea de mas o de menos es otro contenido", () => {
    expect(sameContent(base, { ...base, entries: base.entries.slice(0, 1) })).toBe(false);
    expect(
      sameContent(base, {
        ...base,
        entries: [
          ...base.entries,
          { accountId: A, direction: "debit", amount: 1n, currency: "ARS" },
        ],
      }),
    ).toBe(false);
  });

  it("dos lineas iguales no se confunden con una sola repetida", () => {
    const twice: ContentShape = {
      ...base,
      entries: [
        { accountId: A, direction: "debit", amount: 5n, currency: "ARS" },
        { accountId: A, direction: "debit", amount: 5n, currency: "ARS" },
        { accountId: B, direction: "credit", amount: 10n, currency: "ARS" },
      ],
    };
    const mixed: ContentShape = {
      ...base,
      entries: [
        { accountId: A, direction: "debit", amount: 5n, currency: "ARS" },
        { accountId: B, direction: "credit", amount: 5n, currency: "ARS" },
        { accountId: B, direction: "credit", amount: 5n, currency: "ARS" },
      ],
    };
    expect(sameContent(twice, mixed)).toBe(false);
    expect(canonicalEntries(twice.entries)).toHaveLength(3);
  });

  it("invertEntries cambia el lado de cada movimiento y nada mas; invertir dos veces devuelve el original", () => {
    const inverted = invertEntries(base.entries);
    expect(inverted).toEqual([
      { accountId: A, direction: "credit", amount: 1000n, currency: "ARS" },
      { accountId: B, direction: "debit", amount: 1000n, currency: "ARS" },
    ]);
    expect(invertEntries(inverted)).toEqual(base.entries);
  });
});
