import { describe, expect, it } from "vitest";
import { collectKeys, ID } from "../../collect-keys.fixtures.js";
import {
  OwnerPendingDtoSchema,
  OwnerPendingQuerySchema,
  SETTLEMENT_PDF_LEGEND,
  SettlementCreateSchema,
  SettlementDetailDtoSchema,
  SettlementExclusionsSchema,
  SettlementListQuerySchema,
  SettlementPaySchema,
  SettlementPdfLinkDtoSchema,
  SettlementReversePaymentSchema,
  canonicalSettlementPayRequest,
  checkSettlementPayment,
  checkSettlementPaymentReversal,
  checkSettlementTransition,
  computeSettlement,
  computeSettlementsByCurrency,
  groupSettlementLinesByProperty,
  settlementLabel,
  settlementPayKey,
  settlementPayReversalKey,
  settlementPaymentKind,
  settlementPdfFileName,
  settlementTotalsFromLines,
  type SettlementCarryoverItem,
  type SettlementExpenseItem,
  type SettlementPaymentItem,
} from "../../index.js";

const NOW = "2026-09-30T12:00:00.000Z";
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function payment(n: number, over: Partial<SettlementPaymentItem> = {}): SettlementPaymentItem {
  return {
    id: uuid(100 + n),
    kind: "collection",
    currency: "ARS",
    contractId: uuid(10),
    propertyId: uuid(20),
    periodMonth: "2026-09-01",
    occurredOn: "2026-09-08",
    grossAmount: 10_000_000n,
    lateFeeAmount: 0n,
    feeAmount: 600_000n,
    ...over,
  };
}
function expense(n: number, over: Partial<SettlementExpenseItem> = {}): SettlementExpenseItem {
  return {
    id: uuid(200 + n),
    currency: "ARS",
    contractId: uuid(10),
    propertyId: uuid(20),
    occurredOn: "2026-09-12",
    amount: 1_000_000n,
    ...over,
  };
}
function carry(
  n: number,
  netAmount: bigint,
  over: Partial<SettlementCarryoverItem> = {},
): SettlementCarryoverItem {
  return { settlementId: uuid(300 + n), currency: "ARS", netAmount, ...over };
}
const base = { currency: "ARS", cutoffDate: "2026-09-30" } as const;

describe("computeSettlement · líneas y neto", () => {
  it("un cobro con punitorios del propietario: línea late_fee positiva y sin honorarios sobre ella (L18-07)", () => {
    const result = computeSettlement({
      ...base,
      payments: [payment(1, { lateFeeAmount: 500_000n, feeAmount: 600_000n })],
      expenses: [],
    });
    expect(result.lines.map((l) => [l.kind, l.amount])).toEqual([
      ["collection", 10_000_000n],
      ["late_fee", 500_000n],
      ["fee", -600_000n],
    ]);
    expect(result.totals.netAmount).toBe(9_900_000n);
    // El honorario es el del cobro: no hay ningún honorario calculado sobre los punitorios.
    expect(result.totals.lateFeeAmount).toBe(500_000n);
  });

  it("una parte reversal negativa entra a la próxima liquidación y devuelve sus honorarios (L22-07)", () => {
    const result = computeSettlement({
      ...base,
      payments: [
        payment(1),
        payment(2, {
          kind: "reversal",
          grossAmount: -10_000_000n,
          lateFeeAmount: 0n,
          feeAmount: -600_000n,
          occurredOn: "2026-09-20",
        }),
      ],
      expenses: [],
    });
    expect(result.lines.map((l) => [l.kind, l.amount])).toEqual([
      ["collection", 10_000_000n],
      ["fee", -600_000n],
      ["reversal", -10_000_000n],
      ["fee", 600_000n],
    ]);
    expect(result.totals.netAmount).toBe(0n);
    expect(result.totals.feeAmount).toBe(0n);
    expect(result.totals.grossAmount).toBe(0n);
  });

  it("solo una reversa: neto negativo, la liquidación se cierra sin transferencia", () => {
    const result = computeSettlement({
      ...base,
      payments: [
        payment(1, {
          kind: "reversal",
          grossAmount: -9_400_000n,
          feeAmount: 0n,
          lateFeeAmount: 0n,
        }),
      ],
      expenses: [],
    });
    expect(result.totals.netAmount).toBe(-9_400_000n);
    expect(result.outcome).toBe("close");
    expect(result.hasItems).toBe(true);
  });

  it("solo gastos: neto negativo (el propietario le debe a la inmobiliaria) y cierra sin transferencia", () => {
    const result = computeSettlement({ ...base, payments: [], expenses: [expense(1), expense(2)] });
    expect(result.lines.map((l) => [l.kind, l.amount])).toEqual([
      ["expense", -1_000_000n],
      ["expense", -1_000_000n],
    ]);
    expect(result.totals).toMatchObject({ expenseAmount: 2_000_000n, netAmount: -2_000_000n });
    expect(result.outcome).toBe("close");
  });

  it("sin cobros ni gastos no hay nada que liquidar, ni siquiera con arrastre (L18-02)", () => {
    const empty = computeSettlement({ ...base, payments: [], expenses: [] });
    expect(empty.hasItems).toBe(false);
    expect(empty.lines).toEqual([]);
    expect(empty.totals.netAmount).toBe(0n);
    expect(empty.outcome).toBe("close");
    const onlyCarry = computeSettlement({
      ...base,
      payments: [],
      expenses: [],
      carryovers: [carry(1, -500_000n)],
    });
    expect(onlyCarry.hasItems).toBe(false);
    expect(onlyCarry.totals.netAmount).toBe(-500_000n);
  });

  it("un cobro sin importes (todo cero) no genera líneas pero cuenta como ítem a marcar", () => {
    const result = computeSettlement({
      ...base,
      payments: [payment(1, { grossAmount: 0n, feeAmount: 0n })],
      expenses: [],
    });
    expect(result.lines).toEqual([]);
    expect(result.hasItems).toBe(true);
    expect(result.included.paymentShareIds).toEqual([uuid(101)]);
  });

  it("un honorario mayor que el bruto (pocos centavos, O-56) da un neto negativo sin fallar", () => {
    const result = computeSettlement({
      ...base,
      payments: [payment(1, { grossAmount: 5n, feeAmount: 7n })],
      expenses: [],
    });
    expect(result.totals.netAmount).toBe(-2n);
  });
});

describe("computeSettlement · arrastre (L18-17, L18-18)", () => {
  it("un resultado negativo anterior entra como línea carryover y resta del neto", () => {
    const result = computeSettlement({
      ...base,
      payments: [payment(1)],
      expenses: [],
      carryovers: [carry(1, -2_000_000n)],
    });
    expect(result.lines.at(-1)).toMatchObject({
      kind: "carryover",
      referenceType: "owner_settlement",
      referenceId: uuid(301),
      amount: -2_000_000n,
      contractId: null,
      propertyId: null,
    });
    expect(result.totals.carryoverAmount).toBe(-2_000_000n);
    expect(result.totals.netAmount).toBe(10_000_000n - 600_000n - 2_000_000n);
    expect(result.carriedSettlementIds).toEqual([uuid(301)]);
  });

  it("si el arrastre es mayor que lo cobrado, el neto sigue negativo y se vuelve a arrastrar", () => {
    const result = computeSettlement({
      ...base,
      payments: [payment(1)],
      expenses: [],
      carryovers: [carry(1, -20_000_000n)],
    });
    expect(result.totals.netAmount).toBe(9_400_000n - 20_000_000n);
    expect(result.outcome).toBe("close");
  });

  it("varios arrastres se suman, ordenados por liquidación; un arrastre en cero no genera línea pero se marca", () => {
    const result = computeSettlement({
      ...base,
      payments: [payment(1)],
      expenses: [],
      carryovers: [carry(2, -300n), carry(1, -100n), carry(3, 0n)],
    });
    expect(result.lines.filter((l) => l.kind === "carryover").map((l) => l.referenceId)).toEqual([
      uuid(301),
      uuid(302),
    ]);
    expect(result.totals.carryoverAmount).toBe(-400n);
    expect(result.carriedSettlementIds).toEqual([uuid(301), uuid(302), uuid(303)]);
  });

  it("un arrastre positivo es un error de programación: un neto positivo se paga, no se arrastra", () => {
    expect(() =>
      computeSettlement({
        ...base,
        payments: [payment(1)],
        expenses: [],
        carryovers: [carry(1, 1n)],
      }),
    ).toThrow(RangeError);
  });

  it("el arrastre no se excluye: una exclusión que lo nombra no lo saca", () => {
    const result = computeSettlement({
      ...base,
      payments: [payment(1)],
      expenses: [],
      carryovers: [carry(1, -100n)],
      excluded: [{ referenceType: "payment_owner_share", referenceId: uuid(301) }],
    });
    expect(result.totals.carryoverAmount).toBe(-100n);
  });
});

describe("computeSettlement · exclusiones y fecha de corte (L18-04)", () => {
  it("un ítem excluido queda libre y no suma; el resto sigue", () => {
    const result = computeSettlement({
      ...base,
      payments: [payment(1), payment(2)],
      expenses: [expense(1)],
      excluded: [
        { referenceType: "payment_owner_share", referenceId: uuid(101) },
        { referenceType: "expense_owner_share", referenceId: uuid(201) },
      ],
    });
    expect(result.included.paymentShareIds).toEqual([uuid(102)]);
    expect(result.included.expenseShareIds).toEqual([]);
    expect(result.excluded.paymentShareIds).toEqual([uuid(101)]);
    expect(result.excluded.expenseShareIds).toEqual([uuid(201)]);
    expect(result.totals.netAmount).toBe(9_400_000n);
  });

  it("excluir todo deja la liquidación sin ítems", () => {
    const result = computeSettlement({
      ...base,
      payments: [payment(1)],
      expenses: [],
      excluded: [{ referenceType: "payment_owner_share", referenceId: uuid(101) }],
    });
    expect(result.hasItems).toBe(false);
  });

  it("una exclusión del tipo equivocado no afecta a otro ítem con el mismo id", () => {
    const result = computeSettlement({
      ...base,
      payments: [payment(1)],
      expenses: [],
      excluded: [{ referenceType: "expense_owner_share", referenceId: uuid(101) }],
    });
    expect(result.included.paymentShareIds).toEqual([uuid(101)]);
  });

  it("lo posterior a la fecha de corte queda para otra liquidación; el día del corte entra", () => {
    const result = computeSettlement({
      ...base,
      payments: [
        payment(1, { occurredOn: "2026-09-30" }),
        payment(2, { occurredOn: "2026-10-01" }),
      ],
      expenses: [expense(1, { occurredOn: "2026-10-02" })],
    });
    expect(result.included.paymentShareIds).toEqual([uuid(101)]);
    expect(result.afterCutoff.paymentShareIds).toEqual([uuid(102)]);
    expect(result.afterCutoff.expenseShareIds).toEqual([uuid(201)]);
    expect(result.totals.expenseAmount).toBe(0n);
  });

  it("una fecha de corte que no existe falla", () => {
    expect(() =>
      computeSettlement({ ...base, cutoffDate: "2026-02-30", payments: [], expenses: [] }),
    ).toThrow(RangeError);
  });
});

describe("computeSettlement · varios contratos, orden y determinismo (L18-05)", () => {
  it("las líneas se ordenan por inmueble, contrato, día e id, y el orden de entrada no cambia nada", () => {
    const items = [
      payment(1, { propertyId: uuid(22), contractId: uuid(12), occurredOn: "2026-09-02" }),
      payment(2, { propertyId: uuid(21), contractId: uuid(11), occurredOn: "2026-09-09" }),
      payment(3, { propertyId: uuid(21), contractId: uuid(11), occurredOn: "2026-09-03" }),
    ];
    const forward = computeSettlement({ ...base, payments: items, expenses: [expense(1)] });
    const backward = computeSettlement({
      ...base,
      payments: [...items].reverse(),
      expenses: [expense(1)],
    });
    expect(backward).toEqual(forward);
    expect(forward.lines.filter((l) => l.kind === "collection").map((l) => l.referenceId)).toEqual([
      uuid(103),
      uuid(102),
      uuid(101),
    ]);
    expect(forward.lines.map((l) => l.position)).toEqual(
      forward.lines.map((_, index) => index + 1),
    );
  });

  it("agrupa las líneas por inmueble para el PDF, con subtotales y el arrastre al final", () => {
    const result = computeSettlement({
      ...base,
      payments: [
        payment(1, { propertyId: uuid(21), contractId: uuid(11) }),
        payment(2, { propertyId: uuid(22), contractId: uuid(12) }),
      ],
      expenses: [expense(1, { propertyId: uuid(21) })],
      carryovers: [carry(1, -50n)],
    });
    const groups = groupSettlementLinesByProperty(result.lines);
    expect(groups.map((g) => g.propertyId)).toEqual([uuid(21), uuid(22), null]);
    expect(groups[0]?.subtotal).toBe(10_000_000n - 600_000n - 1_000_000n);
    expect(groups[1]?.subtotal).toBe(9_400_000n);
    expect(groups[2]?.subtotal).toBe(-50n);
    expect(groups.reduce((s, g) => s + g.subtotal, 0n)).toBe(result.totals.netAmount);
  });
});

describe("computeSettlement · monedas por separado", () => {
  it("una liquidación no mezcla monedas: un ítem de otra moneda es un error", () => {
    expect(() =>
      computeSettlement({ ...base, payments: [payment(1, { currency: "USD" })], expenses: [] }),
    ).toThrow(RangeError);
    expect(() =>
      computeSettlement({ ...base, payments: [], expenses: [expense(1, { currency: "USD" })] }),
    ).toThrow(RangeError);
    expect(() =>
      computeSettlement({
        ...base,
        payments: [],
        expenses: [],
        carryovers: [carry(1, -1n, { currency: "USD" })],
      }),
    ).toThrow(RangeError);
  });

  it("computeSettlementsByCurrency arma una liquidación por moneda con ítems, ARS primero", () => {
    const results = computeSettlementsByCurrency({
      cutoffDate: "2026-09-30",
      payments: [
        payment(1, { currency: "USD", grossAmount: 100_000n, feeAmount: 6_000n }),
        payment(2),
      ],
      expenses: [expense(1, { currency: "USD", amount: 4_000n })],
      carryovers: [carry(1, -1_000n, { currency: "USD" })],
    });
    expect(results.map((r) => r.currency)).toEqual(["ARS", "USD"]);
    expect(results[0]?.totals.netAmount).toBe(9_400_000n);
    expect(results[1]?.totals.netAmount).toBe(100_000n - 6_000n - 4_000n - 1_000n);
    expect(results[1]?.carriedSettlementIds).toEqual([uuid(301)]);
  });

  it("sin ítems no devuelve ninguna moneda", () => {
    expect(
      computeSettlementsByCurrency({ cutoffDate: "2026-09-30", payments: [], expenses: [] }),
    ).toEqual([]);
  });
});

describe("computeSettlement · entradas inválidas", () => {
  it("rechaza ids repetidos, signos que no corresponden al tipo y gastos no positivos", () => {
    expect(() =>
      computeSettlement({ ...base, payments: [payment(1), payment(1)], expenses: [] }),
    ).toThrow(RangeError);
    expect(() =>
      computeSettlement({ ...base, payments: [], expenses: [expense(1), expense(1)] }),
    ).toThrow(RangeError);
    expect(() =>
      computeSettlement({ ...base, payments: [payment(1, { grossAmount: -1n })], expenses: [] }),
    ).toThrow(RangeError);
    expect(() =>
      computeSettlement({
        ...base,
        payments: [payment(1, { kind: "reversal", grossAmount: 1n, feeAmount: 0n })],
        expenses: [],
      }),
    ).toThrow(RangeError);
    expect(() =>
      computeSettlement({ ...base, payments: [], expenses: [expense(1, { amount: 0n })] }),
    ).toThrow(RangeError);
    expect(() =>
      computeSettlement({ ...base, payments: [], expenses: [expense(1, { amount: -5n })] }),
    ).toThrow(RangeError);
  });

  it("rechaza un importe fuera del tope de la gestión", () => {
    expect(() =>
      computeSettlement({
        ...base,
        payments: [payment(1, { grossAmount: 9_000_000_000_000_001n })],
        expenses: [],
      }),
    ).toThrow(RangeError);
  });

  it("los totales de las columnas salen de las líneas con el signo de cada tipo", () => {
    expect(
      settlementTotalsFromLines([
        { kind: "collection", amount: 100n },
        { kind: "late_fee", amount: 10n },
        { kind: "fee", amount: -6n },
        { kind: "expense", amount: -20n },
        { kind: "carryover", amount: -4n },
        { kind: "reversal", amount: -30n },
      ]),
    ).toEqual({
      grossAmount: 70n,
      lateFeeAmount: 10n,
      feeAmount: 6n,
      expenseAmount: 20n,
      carryoverAmount: -4n,
      netAmount: 50n,
    });
  });
});

describe("estados, pago y claves", () => {
  it("transiciones permitidas (L18): emitir y excluir desde draft; pagar desde issued; anular desde draft o issued", () => {
    expect(checkSettlementTransition("exclude", "draft")).toBeNull();
    expect(checkSettlementTransition("exclude", "issued")).toBe("INVALID_TRANSITION");
    expect(checkSettlementTransition("issue", "draft")).toBeNull();
    expect(checkSettlementTransition("issue", "issued")).toBe("INVALID_TRANSITION");
    expect(checkSettlementTransition("pay", "issued")).toBeNull();
    expect(checkSettlementTransition("pay", "draft")).toBe("INVALID_TRANSITION");
    expect(checkSettlementTransition("pay", "paid")).toBe("INVALID_TRANSITION");
    expect(checkSettlementTransition("void", "draft")).toBeNull();
    expect(checkSettlementTransition("void", "issued")).toBeNull();
    // L18-20: una pagada se revierte primero.
    expect(checkSettlementTransition("void", "paid")).toBe("INVALID_TRANSITION");
    expect(checkSettlementTransition("void", "void")).toBe("INVALID_TRANSITION");
    expect(checkSettlementTransition("reverse_payment", "paid")).toBeNull();
    expect(checkSettlementTransition("reverse_payment", "issued")).toBe("INVALID_TRANSITION");
  });

  it("no se revierte el pago de una cerrada cuyo resultado ya se arrastró", () => {
    expect(
      checkSettlementPaymentReversal({ status: "paid", carriedIntoSettlementId: null }),
    ).toBeNull();
    expect(
      checkSettlementPaymentReversal({ status: "paid", carriedIntoSettlementId: uuid(1) }),
    ).toBe("INVALID_TRANSITION");
    expect(
      checkSettlementPaymentReversal({ status: "issued", carriedIntoSettlementId: null }),
    ).toBe("INVALID_TRANSITION");
  });

  it("neto positivo se transfiere; cero o negativo se cierra", () => {
    expect(settlementPaymentKind(1n)).toBe("transfer");
    expect(settlementPaymentKind(0n)).toBe("close");
    expect(settlementPaymentKind(-1n)).toBe("close");
  });

  const pay = {
    status: "issued",
    currency: "ARS",
    netAmount: 25_800_000n,
    cashAccount: { currency: "ARS", custody: "third_party" },
    cashBalance: 25_800_000n,
    ownerPayableBalance: 25_800_000n,
  } as const;

  it("el pago se valida en el orden del diagrama L18", () => {
    expect(checkSettlementPayment(pay)).toBeNull();
    expect(checkSettlementPayment({ ...pay, status: "draft" })).toBe("INVALID_TRANSITION");
    expect(
      checkSettlementPayment({ ...pay, cashAccount: { currency: "USD", custody: "own" } }),
    ).toBe("CURRENCY_MISMATCH");
    expect(
      checkSettlementPayment({ ...pay, cashAccount: { currency: "ARS", custody: "own" } }),
    ).toBe("CASH_ACCOUNT_CUSTODY_INVALID");
    expect(checkSettlementPayment({ ...pay, cashBalance: 25_799_999n })).toBe(
      "INSUFFICIENT_THIRD_PARTY_FUNDS",
    );
    expect(checkSettlementPayment({ ...pay, ownerPayableBalance: 25_799_999n })).toBe(
      "SETTLEMENT_NOT_PAYABLE",
    );
    // Sin saldo en la caja y sin saldo del propietario: manda la caja (L18-15 antes que L18-16).
    expect(checkSettlementPayment({ ...pay, cashBalance: 0n, ownerPayableBalance: 0n })).toBe(
      "INSUFFICIENT_THIRD_PARTY_FUNDS",
    );
  });

  it("la clave del pago: el primero usa la del diseño; un segundo pago tras la reversa, otra distinta", () => {
    expect(settlementPayKey(ID.a)).toBe(`settlement:${ID.a}:pay`);
    expect(settlementPayKey(ID.a, 2)).toBe(`settlement:${ID.a}:pay:2`);
    expect(settlementPayKey(ID.a, 2)).not.toBe(settlementPayKey(ID.a, 1));
    expect(settlementPayReversalKey(ID.a)).toBe(`settlement:${ID.a}:pay:reversal`);
    expect(settlementPayReversalKey(ID.a, 3)).toBe(`settlement:${ID.a}:pay:3:reversal`);
    expect(() => settlementPayKey(ID.a, 0)).toThrow(RangeError);
    expect(() => settlementPayKey("juan@example.com")).toThrow();
    for (const key of [settlementPayKey(ID.a, 99), settlementPayReversalKey(ID.a, 99)]) {
      expect(key.length).toBeLessThanOrEqual(200);
      expect(/^[\x21-\x7E]+$/.test(key)).toBe(true);
    }
  });

  it("rótulos y nombre del PDF; la leyenda no es un comprobante fiscal", () => {
    expect(settlementLabel(17)).toBe("Liquidación 17");
    expect(settlementLabel(null)).toBe("Borrador de liquidación");
    expect(() => settlementLabel(0)).toThrow(RangeError);
    expect(settlementPdfFileName(17)).toBe("liquidacion-17.pdf");
    expect(() => settlementPdfFileName(1.5)).toThrow(RangeError);
    expect(SETTLEMENT_PDF_LEGEND).toBe("Liquidación de uso interno, no es un comprobante fiscal");
  });
});

describe("schemas de entrada de las liquidaciones", () => {
  it("crear: propietario, moneda y fecha de corte; descarta lo que no corresponde", () => {
    const body = { ownerPersonId: ID.a, currency: "ARS", cutoffDate: "2026-09-30" };
    expect(SettlementCreateSchema.parse({ ...body, tenantId: ID.b, netAmount: 5 })).toEqual(body);
    expect(SettlementCreateSchema.safeParse({ ...body, currency: "EUR" }).success).toBe(false);
    expect(SettlementCreateSchema.safeParse({ ...body, cutoffDate: "2026-13-01" }).success).toBe(
      false,
    );
    expect(SettlementCreateSchema.safeParse({ ...body, ownerPersonId: "x" }).success).toBe(false);
  });

  it("lo pendiente: moneda obligatoria y fecha de corte opcional", () => {
    expect(OwnerPendingQuerySchema.safeParse({ currency: "USD" }).success).toBe(true);
    expect(OwnerPendingQuerySchema.safeParse({}).success).toBe(false);
    expect(OwnerPendingQuerySchema.safeParse({ currency: "USD", cutoffDate: "ayer" }).success).toBe(
      false,
    );
  });

  it("el listado filtra por propietario y estado", () => {
    expect(SettlementListQuerySchema.parse({}).page).toBe(1);
    expect(
      SettlementListQuerySchema.safeParse({ status: "paid", ownerPersonId: ID.a }).success,
    ).toBe(true);
    expect(SettlementListQuerySchema.safeParse({ status: "cerrada" }).success).toBe(false);
  });

  it("exclusiones: lista completa, sin repetidos, sin el arrastre y con tope", () => {
    const item = { referenceType: "payment_owner_share", referenceId: ID.a };
    expect(SettlementExclusionsSchema.safeParse({ excluded: [] }).success).toBe(true);
    expect(SettlementExclusionsSchema.safeParse({ excluded: [item] }).success).toBe(true);
    const dup = SettlementExclusionsSchema.safeParse({ excluded: [item, item] });
    expect(dup.success).toBe(false);
    expect(dup.error?.issues[0]?.message).toBe("Hay ítems repetidos");
    expect(
      SettlementExclusionsSchema.safeParse({
        excluded: [{ referenceType: "owner_settlement", referenceId: ID.a }],
      }).success,
    ).toBe(false);
    const many = Array.from({ length: 501 }, (_, i) => ({
      referenceType: "expense_owner_share",
      referenceId: uuid(i + 1),
    }));
    expect(SettlementExclusionsSchema.safeParse({ excluded: many }).success).toBe(false);
    expect(SettlementExclusionsSchema.safeParse({}).success).toBe(false);
  });

  it("pagar: día obligatorio, caja opcional (la exige la API con neto positivo) y referencia acotada", () => {
    expect(
      SettlementPaySchema.safeParse({ cashAccountId: ID.a, paidOn: "2026-09-30" }).success,
    ).toBe(true);
    expect(SettlementPaySchema.safeParse({ paidOn: "2026-09-30" }).success).toBe(true);
    expect(SettlementPaySchema.safeParse({ cashAccountId: ID.a }).success).toBe(false);
    expect(
      SettlementPaySchema.safeParse({ cashAccountId: "x", paidOn: "2026-09-30" }).success,
    ).toBe(false);
    expect(
      SettlementPaySchema.safeParse({ paidOn: "2026-09-30", reference: "a".repeat(61) }).success,
    ).toBe(false);
    expect(
      SettlementPaySchema.safeParse({ paidOn: "2026-09-30", reference: "a\u0007" }).success,
    ).toBe(false);
    expect(
      SettlementPaySchema.parse({ paidOn: "2026-09-30", reference: "  " }).reference,
    ).toBeUndefined();
  });

  it("la forma canónica del pago distingue la caja, el día y la referencia", () => {
    const a = SettlementPaySchema.parse({ cashAccountId: ID.a, paidOn: "2026-09-30" });
    expect(canonicalSettlementPayRequest(a)).toBe(canonicalSettlementPayRequest({ ...a }));
    expect(canonicalSettlementPayRequest(a)).not.toBe(
      canonicalSettlementPayRequest({ ...a, paidOn: "2026-10-01" }),
    );
    expect(canonicalSettlementPayRequest(a)).not.toBe(
      canonicalSettlementPayRequest({ ...a, cashAccountId: ID.b }),
    );
    expect(canonicalSettlementPayRequest(a)).not.toBe(
      canonicalSettlementPayRequest({ ...a, reference: "T-1" }),
    );
  });

  it("revertir el pago lleva solo el motivo codificado", () => {
    expect(SettlementReversePaymentSchema.safeParse({ reasonCode: "wrong_amount" }).success).toBe(
      true,
    );
    expect(SettlementReversePaymentSchema.safeParse({ reasonCode: "libre" }).success).toBe(false);
    expect(SettlementReversePaymentSchema.safeParse({}).success).toBe(false);
  });

  it("el enlace del PDF es una URL https firmada con vencimiento", () => {
    expect(
      SettlementPdfLinkDtoSchema.safeParse({
        url: "https://fake-r2.test/a.pdf?sig=1",
        expiresAt: NOW,
      }).success,
    ).toBe(true);
    expect(
      SettlementPdfLinkDtoSchema.safeParse({ url: "http://fake-r2.test/a.pdf", expiresAt: NOW })
        .success,
    ).toBe(false);
  });
});

describe("DTOs de las liquidaciones", () => {
  const person = { id: ID.a, name: "García" };
  const line = (over: Record<string, unknown>) => ({
    id: ID.b,
    position: 1,
    kind: "collection",
    referenceType: "payment_owner_share",
    referenceId: ID.c,
    contract: { id: ID.d, number: 4 },
    property: { id: ID.a, address: "Av. Siempreviva 742" },
    periodMonth: "2026-09-01",
    amount: 30_000_000,
    label: "Cobro 09/2026",
    ...over,
  });
  const detail = {
    id: ID.a,
    number: 17,
    status: "issued",
    owner: person,
    currency: "ARS",
    cutoffDate: "2026-09-30",
    netAmount: 25_800_000,
    issuedOn: "2026-09-30",
    paidOn: null,
    emailedAt: null,
    createdAt: NOW,
    totals: {
      grossAmount: 30_000_000,
      lateFeeAmount: 0,
      feeAmount: 1_800_000,
      expenseAmount: 2_400_000,
      carryoverAmount: 0,
      netAmount: 25_800_000,
    },
    lines: [
      line({}),
      line({ id: ID.c, position: 2, kind: "fee", amount: -1_800_000, label: "Honorarios" }),
      line({
        id: ID.d,
        position: 3,
        kind: "expense",
        referenceType: "expense_owner_share",
        amount: -2_400_000,
        periodMonth: null,
        label: "Gasto: plomero",
      }),
    ],
    excludedItems: [],
    warnings: ["owner_without_email"],
    paidCashAccount: null,
    paymentReference: null,
    hasPdf: true,
    carriedInto: null,
    voidedAt: null,
  };

  it("acepta la liquidación de García de CO-04", () => {
    expect(SettlementDetailDtoSchema.safeParse(detail).success).toBe(true);
  });

  it("el neto de los totales debe respetar la fórmula y los totales deben salir de las líneas", () => {
    const wrongNet = SettlementDetailDtoSchema.safeParse({
      ...detail,
      netAmount: 25_800_001,
      totals: { ...detail.totals, netAmount: 25_800_001 },
    });
    expect(wrongNet.success).toBe(false);
    const wrongLines = SettlementDetailDtoSchema.safeParse({ ...detail, lines: [detail.lines[0]] });
    expect(wrongLines.success).toBe(false);
    expect(
      wrongLines.error?.issues.some((i) => i.message === "Los totales deben salir de las líneas"),
    ).toBe(true);
  });

  it("el resumen debe coincidir con el neto de los totales", () => {
    expect(SettlementDetailDtoSchema.safeParse({ ...detail, netAmount: 1 }).success).toBe(false);
  });

  it("emitida y pagada tienen número; el borrador no", () => {
    expect(SettlementDetailDtoSchema.safeParse({ ...detail, number: null }).success).toBe(false);
    expect(
      SettlementDetailDtoSchema.safeParse({ ...detail, status: "draft", hasPdf: false }).success,
    ).toBe(false);
    expect(
      SettlementDetailDtoSchema.safeParse({
        ...detail,
        status: "draft",
        number: null,
        issuedOn: null,
        hasPdf: false,
      }).success,
    ).toBe(true);
    // Un borrador no tiene PDF.
    expect(
      SettlementDetailDtoSchema.safeParse({
        ...detail,
        status: "draft",
        number: null,
        issuedOn: null,
      }).success,
    ).toBe(false);
  });

  it("el pago existe solo en una liquidación pagada", () => {
    expect(SettlementDetailDtoSchema.safeParse({ ...detail, paidOn: "2026-10-01" }).success).toBe(
      false,
    );
    expect(
      SettlementDetailDtoSchema.safeParse({
        ...detail,
        status: "paid",
        paidOn: "2026-10-01",
        paidCashAccount: { id: ID.b, name: "Banco de terceros" },
        paymentReference: "T-123",
      }).success,
    ).toBe(true);
    expect(SettlementDetailDtoSchema.safeParse({ ...detail, status: "paid" }).success).toBe(false);
    expect(
      SettlementDetailDtoSchema.safeParse({
        ...detail,
        paidCashAccount: { id: ID.b, name: "Banco" },
      }).success,
    ).toBe(false);
  });

  it("una línea no puede ser cero, ni tener el signo o el origen equivocados", () => {
    expect(
      SettlementDetailDtoSchema.safeParse({ ...detail, lines: [line({ amount: 0 })] }).success,
    ).toBe(false);
    for (const bad of [
      line({ kind: "expense", referenceType: "expense_owner_share", amount: 5 }),
      line({ kind: "collection", amount: -5 }),
      line({ kind: "carryover", referenceType: "owner_settlement", amount: 5 }),
      line({ kind: "reversal", amount: 5 }),
      line({ kind: "expense", amount: -5 }),
      line({ kind: "carryover", amount: -5 }),
    ]) {
      const parsed = SettlementDetailDtoSchema.safeParse({
        ...detail,
        lines: [bad],
        totals: { ...detail.totals },
      });
      expect(parsed.success).toBe(false);
    }
  });

  it("lo pendiente: el neto de una parte de cobro es bruto + punitorios − honorarios", () => {
    const pending = {
      owner: person,
      currency: "ARS",
      cutoffDate: "2026-09-30",
      payments: [
        {
          id: ID.b,
          kind: "collection",
          contract: { id: ID.c, number: 4 },
          property: { id: ID.d, address: "Av. Siempreviva 742" },
          receivedOn: "2026-09-08",
          grossAmount: 30_000_000,
          lateFeeAmount: 0,
          feeAmount: 1_800_000,
          netAmount: 28_200_000,
          withinCutoff: true,
        },
      ],
      expenses: [
        {
          id: ID.c,
          expenseId: ID.d,
          description: "Plomero",
          incurredOn: "2026-09-12",
          property: null,
          amount: 2_400_000,
          withinCutoff: true,
        },
      ],
      carryovers: [{ settlementId: ID.d, number: 3, amount: -100 }],
      estimatedNet: 25_700_000,
      payableBalance: 28_200_000,
      feesToWithdraw: 3_000_000,
      draftSettlementId: null,
    };
    expect(OwnerPendingDtoSchema.safeParse(pending).success).toBe(true);
    const wrong = OwnerPendingDtoSchema.safeParse({
      ...pending,
      payments: [{ ...pending.payments[0], netAmount: 30_000_000 }],
    });
    expect(wrong.success).toBe(false);
    expect(
      OwnerPendingDtoSchema.safeParse({
        ...pending,
        carryovers: [{ settlementId: ID.d, number: 3, amount: 100 }],
      }).success,
    ).toBe(false);
  });

  it("ningún DTO expone el tenant, asientos, la clave de idempotencia ni la clave del objeto del PDF", () => {
    const keys = [...collectKeys(SettlementDetailDtoSchema), ...collectKeys(OwnerPendingDtoSchema)];
    for (const forbidden of [
      "tenantId",
      "idempotencyKey",
      "payTransactionId",
      "transactionId",
      "storageKey",
      "documentId",
      "email",
      "cbu",
    ]) {
      expect(keys).not.toContain(forbidden);
    }
  });
});
