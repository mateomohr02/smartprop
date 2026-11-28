import { describe, expect, it } from "vitest";
import { collectKeys, ID } from "../../collect-keys.fixtures.js";
import {
  CashTransferCreateSchema,
  CashTransferDtoSchema,
  CashTransferListDtoSchema,
  CashTransferListQuerySchema,
  CashTransferReverseSchema,
  COVERAGE_LIABILITY_CODES,
  CoverageDtoSchema,
  canCreateCashTransfer,
  canonicalCashTransferRequest,
  cashTransferReversalKey,
  checkCashTransferAccounts,
  checkCashTransferFunds,
  checkCashTransferReversal,
  checkLedgerEntries,
  computeCoverage,
  computeOwnerShares,
  planCashTransferEntries,
  type CoverageInput,
} from "../../index.js";

const NOW = "2026-09-01T12:00:00.000Z";

const withdrawal = {
  kind: "own_funds_withdrawal",
  fromCashAccountId: ID.a,
  toCashAccountId: ID.b,
  amount: 3_805_000,
  feesRecognizedAmount: 3_000_000,
  occurredOn: "2026-09-01",
};

describe("CashTransferCreateSchema (L18-22..24)", () => {
  it("acepta el retiro de CO-03: 3.805.000 con 3.000.000 de honorarios", () => {
    expect(CashTransferCreateSchema.parse(withdrawal)).toMatchObject({
      amount: 3_805_000,
      feesRecognizedAmount: 3_000_000,
    });
  });

  it("los honorarios son 0 por defecto (L18-24: retiro de punitorios ya reconocidos)", () => {
    const { feesRecognizedAmount, ...onlyOwnFunds } = withdrawal;
    void feesRecognizedAmount;
    expect(
      CashTransferCreateSchema.parse({ ...onlyOwnFunds, amount: 805_000 }).feesRecognizedAmount,
    ).toBe(0);
  });

  it("los honorarios no superan el monto", () => {
    const bad = CashTransferCreateSchema.safeParse({
      ...withdrawal,
      feesRecognizedAmount: 3_805_001,
    });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0]?.message).toBe(
      "Los honorarios no pueden superar el monto del traspaso",
    );
    expect(
      CashTransferCreateSchema.safeParse({ ...withdrawal, feesRecognizedAmount: 3_805_000 })
        .success,
    ).toBe(true);
  });

  it("solo el retiro de fondos propios reconoce honorarios", () => {
    for (const kind of ["deposit", "between_accounts"]) {
      expect(CashTransferCreateSchema.safeParse({ ...withdrawal, kind }).success).toBe(false);
      expect(
        CashTransferCreateSchema.safeParse({ ...withdrawal, kind, feesRecognizedAmount: 0 })
          .success,
      ).toBe(true);
    }
  });

  it("origen y destino deben ser distintos", () => {
    const bad = CashTransferCreateSchema.safeParse({ ...withdrawal, toCashAccountId: ID.a });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0]?.message).toBe(
      "La caja de origen y la de destino deben ser distintas",
    );
  });

  it("el monto es un entero positivo y la fecha existe", () => {
    for (const amount of [0, -1, 1.5, "10"]) {
      expect(
        CashTransferCreateSchema.safeParse({ ...withdrawal, amount, feesRecognizedAmount: 0 })
          .success,
      ).toBe(false);
    }
    expect(
      CashTransferCreateSchema.safeParse({ ...withdrawal, occurredOn: "2026-02-30" }).success,
    ).toBe(false);
    expect(CashTransferCreateSchema.safeParse({ ...withdrawal, kind: "retiro" }).success).toBe(
      false,
    );
  });

  it("la referencia es opcional, acotada a 60 y sin caracteres de control", () => {
    expect(
      CashTransferCreateSchema.safeParse({ ...withdrawal, reference: "a".repeat(61) }).success,
    ).toBe(false);
    expect(
      CashTransferCreateSchema.safeParse({ ...withdrawal, reference: "a\u0007" }).success,
    ).toBe(false);
    expect(
      CashTransferCreateSchema.parse({ ...withdrawal, reference: "   " }).reference,
    ).toBeUndefined();
  });

  it("descarta el tenant y el estado; la forma canónica es estable y distingue otro cuerpo", () => {
    const parsed = CashTransferCreateSchema.parse({
      ...withdrawal,
      tenantId: ID.c,
      status: "reversed",
    });
    expect(Object.keys(parsed)).not.toContain("tenantId");
    expect(Object.keys(parsed)).not.toContain("status");
    expect(canonicalCashTransferRequest(parsed)).toBe(
      canonicalCashTransferRequest(CashTransferCreateSchema.parse(withdrawal)),
    );
    expect(canonicalCashTransferRequest(parsed)).not.toBe(
      canonicalCashTransferRequest(
        CashTransferCreateSchema.parse({ ...withdrawal, amount: 3_805_001 }),
      ),
    );
  });

  it("el listado valida el rango y la reversa lleva el motivo codificado", () => {
    expect(
      CashTransferListQuerySchema.safeParse({ from: "2026-09-02", to: "2026-09-01" }).success,
    ).toBe(false);
    expect(CashTransferListQuerySchema.parse({ from: "2026-09-01" }).page).toBe(1);
    expect(CashTransferReverseSchema.safeParse({ reasonCode: "wrong_amount" }).success).toBe(true);
    expect(CashTransferReverseSchema.safeParse({}).success).toBe(false);
  });
});

describe("pares de cajas de un traspaso", () => {
  const cashOwn = { kind: "cash", custody: "own", currency: "ARS" } as const;
  const bankOwn = { kind: "bank", custody: "own", currency: "ARS" } as const;
  const cashThird = { kind: "cash", custody: "third_party", currency: "ARS" } as const;
  const bankThird = { kind: "bank", custody: "third_party", currency: "ARS" } as const;

  it("un depósito va de efectivo a banco con la misma custodia", () => {
    expect(
      checkCashTransferAccounts({ kind: "deposit", from: cashThird, to: bankThird }),
    ).toBeNull();
    expect(checkCashTransferAccounts({ kind: "deposit", from: cashOwn, to: bankOwn })).toBeNull();
    expect(checkCashTransferAccounts({ kind: "deposit", from: bankThird, to: cashThird })).toBe(
      "ACCOUNT_KIND_INVALID",
    );
    expect(checkCashTransferAccounts({ kind: "deposit", from: cashThird, to: bankOwn })).toBe(
      "CASH_ACCOUNT_CUSTODY_INVALID",
    );
  });

  it("entre cajas exige la misma custodia y la misma moneda", () => {
    expect(
      checkCashTransferAccounts({ kind: "between_accounts", from: bankThird, to: cashThird }),
    ).toBeNull();
    expect(
      checkCashTransferAccounts({ kind: "between_accounts", from: bankThird, to: bankOwn }),
    ).toBe("CASH_ACCOUNT_CUSTODY_INVALID");
    expect(
      checkCashTransferAccounts({
        kind: "between_accounts",
        from: bankThird,
        to: { ...bankThird, currency: "USD" },
      }),
    ).toBe("CURRENCY_MISMATCH");
  });

  it("el retiro de fondos propios va de una caja de terceros a una propia, nunca al revés", () => {
    expect(
      checkCashTransferAccounts({ kind: "own_funds_withdrawal", from: bankThird, to: bankOwn }),
    ).toBeNull();
    expect(
      checkCashTransferAccounts({ kind: "own_funds_withdrawal", from: bankOwn, to: bankThird }),
    ).toBe("CASH_ACCOUNT_CUSTODY_INVALID");
    expect(
      checkCashTransferAccounts({ kind: "own_funds_withdrawal", from: bankThird, to: cashThird }),
    ).toBe("CASH_ACCOUNT_CUSTODY_INVALID");
    expect(
      checkCashTransferAccounts({
        kind: "own_funds_withdrawal",
        from: bankThird,
        to: { ...bankOwn, currency: "USD" },
      }),
    ).toBe("CURRENCY_MISMATCH");
  });

  it("solo el owner retira fondos propios; el admin hace el resto; el agent nada (L18-25, FUN-24)", () => {
    expect(canCreateCashTransfer("owner", "own_funds_withdrawal")).toBe(true);
    expect(canCreateCashTransfer("admin", "own_funds_withdrawal")).toBe(false);
    expect(canCreateCashTransfer("admin", "deposit")).toBe(true);
    expect(canCreateCashTransfer("admin", "between_accounts")).toBe(true);
    expect(canCreateCashTransfer("agent", "deposit")).toBe(false);
    expect(canCreateCashTransfer("agent", "own_funds_withdrawal")).toBe(false);
    expect(canCreateCashTransfer("superadmin", "deposit")).toBe(false);
  });
});

describe("cobertura de terceros (INV-07, O-18)", () => {
  /** CO-03 antes del retiro: banco de terceros 50.805.000; 2.1 García 47.000.000; 2.7 3.000.000. */
  const co03Before: CoverageInput = {
    thirdPartyCashBalances: [50_805_000n],
    liabilityBalances: { "2.1": [47_000_000n], "2.3": [], "2.4": [], "2.7": [3_000_000n] },
  };

  it("CO-03: excedente 805.000 de fondos propios y retirable 3.805.000", () => {
    const coverage = computeCoverage(co03Before);
    expect(coverage).toMatchObject({
      thirdPartyCash: 50_805_000n,
      liabilitiesTotal: 50_000_000n,
      surplus: 805_000n,
      covered: true,
      deficit: 0n,
      feesToWithdraw: 3_000_000n,
      ownFundsInCash: 805_000n,
      withdrawable: 3_805_000n,
    });
  });

  it("CO-03 después del retiro: la cobertura es exacta (banco de terceros = 2.1)", () => {
    const after = computeCoverage({
      thirdPartyCashBalances: [47_000_000n],
      liabilityBalances: { "2.1": [47_000_000n], "2.3": [], "2.4": [], "2.7": [] },
    });
    expect(after).toMatchObject({
      surplus: 0n,
      covered: true,
      withdrawable: 0n,
      feesToWithdraw: 0n,
    });
  });

  it("CO-04: con todo pagado, el banco de terceros solo respalda los 3.000.000 de honorarios", () => {
    const coverage = computeCoverage({
      thirdPartyCashBalances: [3_000_000n],
      liabilityBalances: { "2.1": [0n, 0n], "2.3": [], "2.4": [0n], "2.7": [3_000_000n] },
    });
    expect(coverage).toMatchObject({ surplus: 0n, ownFundsInCash: 0n, withdrawable: 3_000_000n });
  });

  it("el saldo negativo de un propietario no libera fondos de otro: solo cuentan las partes positivas", () => {
    const coverage = computeCoverage({
      thirdPartyCashBalances: [10_000n],
      liabilityBalances: { "2.1": [10_000n, -4_000n], "2.3": [], "2.4": [], "2.7": [] },
    });
    expect(coverage.liabilities["2.1"]).toBe(10_000n);
    expect(coverage.surplus).toBe(0n);
  });

  it("varias cajas de terceros suman y un saldo negativo de una resta", () => {
    const coverage = computeCoverage({
      thirdPartyCashBalances: [7_000n, 5_000n, -1_000n],
      liabilityBalances: { "2.1": [9_000n], "2.3": [1_000n], "2.4": [500n], "2.7": [] },
    });
    expect(coverage.thirdPartyCash).toBe(11_000n);
    expect(coverage.liabilitiesTotal).toBe(10_500n);
    expect(coverage.surplus).toBe(500n);
  });

  it("déficit: faltan fondos, no hay nada retirable y el déficit es lo que falta", () => {
    const coverage = computeCoverage({
      thirdPartyCashBalances: [40_000_000n],
      liabilityBalances: { "2.1": [47_000_000n], "2.3": [], "2.4": [], "2.7": [3_000_000n] },
    });
    expect(coverage).toMatchObject({
      surplus: -10_000_000n,
      covered: false,
      deficit: 10_000_000n,
      ownFundsInCash: 0n,
      withdrawable: 0n,
      feesToWithdraw: 3_000_000n,
    });
  });

  it("sin movimientos todo es cero y está cubierto", () => {
    const coverage = computeCoverage({
      thirdPartyCashBalances: [],
      liabilityBalances: { "2.1": [], "2.3": [], "2.4": [], "2.7": [] },
    });
    expect(coverage).toMatchObject({ surplus: 0n, covered: true, withdrawable: 0n });
  });

  const dtoCurrency = {
    currency: "ARS",
    cashAccounts: [
      {
        id: ID.a,
        name: "Banco de terceros",
        kind: "bank",
        custody: "third_party",
        balance: 50_805_000,
      },
    ],
    thirdPartyCash: 50_805_000,
    liabilities: [
      { code: "2.1", amount: 47_000_000 },
      { code: "2.3", amount: 0 },
      { code: "2.4", amount: 0 },
      { code: "2.7", amount: 3_000_000 },
    ],
    liabilitiesTotal: 50_000_000,
    surplus: 805_000,
    covered: true,
    deficit: 0,
    feesToWithdraw: 3_000_000,
    ownFundsInCash: 805_000,
    withdrawable: 3_805_000,
  };

  it("CoverageDto acepta CO-03 y rechaza totales que no salen de las cajas y los pasivos", () => {
    expect(CoverageDtoSchema.safeParse({ currencies: [dtoCurrency] }).success).toBe(true);
    expect(CoverageDtoSchema.safeParse({ currencies: [] }).success).toBe(true);
    for (const wrong of [
      { thirdPartyCash: 50_805_001 },
      { liabilitiesTotal: 1 },
      { surplus: 1 },
      { covered: false },
      { deficit: 5 },
      { feesToWithdraw: 1 },
      { ownFundsInCash: 0 },
      { withdrawable: 805_000 },
    ]) {
      expect(
        CoverageDtoSchema.safeParse({ currencies: [{ ...dtoCurrency, ...wrong }] }).success,
      ).toBe(false);
    }
  });

  it("los pasivos van siempre en el orden del plan y no son negativos", () => {
    expect([...COVERAGE_LIABILITY_CODES]).toEqual(["2.1", "2.3", "2.4", "2.7"]);
    const swapped = [...dtoCurrency.liabilities].reverse();
    expect(
      CoverageDtoSchema.safeParse({ currencies: [{ ...dtoCurrency, liabilities: swapped }] })
        .success,
    ).toBe(false);
    const negative = dtoCurrency.liabilities.map((l) =>
      l.code === "2.3" ? { ...l, amount: -1 } : l,
    );
    expect(
      CoverageDtoSchema.safeParse({ currencies: [{ ...dtoCurrency, liabilities: negative }] })
        .success,
    ).toBe(false);
  });

  it("en déficit el DTO exige withdrawable 0", () => {
    const deficit = {
      ...dtoCurrency,
      cashAccounts: [{ ...dtoCurrency.cashAccounts[0], balance: 40_000_000 }],
      thirdPartyCash: 40_000_000,
      surplus: -10_000_000,
      covered: false,
      deficit: 10_000_000,
      ownFundsInCash: 0,
      withdrawable: 0,
    };
    expect(CoverageDtoSchema.safeParse({ currencies: [deficit] }).success).toBe(true);
    expect(
      CoverageDtoSchema.safeParse({ currencies: [{ ...deficit, withdrawable: 3_000_000 }] })
        .success,
    ).toBe(false);
  });

  it("la cobertura solo lista cajas de terceros", () => {
    const bad = {
      ...dtoCurrency,
      cashAccounts: [{ ...dtoCurrency.cashAccounts[0], custody: "own" }],
    };
    expect(CoverageDtoSchema.safeParse({ currencies: [bad] }).success).toBe(false);
  });
});

describe("fondos de un traspaso (FUN-24, SEC-40)", () => {
  const coverage = computeCoverage({
    thirdPartyCashBalances: [50_805_000n],
    liabilityBalances: { "2.1": [47_000_000n], "2.3": [], "2.4": [], "2.7": [3_000_000n] },
  });
  const co03 = {
    kind: "own_funds_withdrawal",
    amount: 3_805_000n,
    feesRecognizedAmount: 3_000_000n,
    fromBalance: 50_805_000n,
    coverage,
  } as const;

  it("CO-03: retirar justo lo retirable (honorarios + fondos propios) es válido (L18-22)", () => {
    expect(checkCashTransferFunds(co03)).toBeNull();
    expect(checkCashTransferFunds({ ...co03, amount: coverage.withdrawable })).toBeNull();
  });

  it("CO-04: retirar los 3.000.000 de honorarios con la cobertura exacta es válido", () => {
    const exact = computeCoverage({
      thirdPartyCashBalances: [3_000_000n],
      liabilityBalances: { "2.1": [], "2.3": [], "2.4": [], "2.7": [3_000_000n] },
    });
    expect(
      checkCashTransferFunds({
        kind: "own_funds_withdrawal",
        amount: 3_000_000n,
        feesRecognizedAmount: 3_000_000n,
        fromBalance: 3_000_000n,
        coverage: exact,
      }),
    ).toBeNull();
  });

  it("retirar un centavo más que lo retirable deja sin cobertura a los terceros (L18-23)", () => {
    expect(checkCashTransferFunds({ ...co03, amount: 3_805_001n })).toEqual({
      code: "INSUFFICIENT_THIRD_PARTY_FUNDS",
      reason: "coverage",
    });
  });

  it("retirar fondos propios que no son honorarios más que el excedente falla; hasta el excedente, no (L18-24)", () => {
    const base = { ...co03, feesRecognizedAmount: 0n };
    expect(checkCashTransferFunds({ ...base, amount: 805_000n })).toBeNull();
    expect(checkCashTransferFunds({ ...base, amount: 805_001n })).toMatchObject({
      reason: "coverage",
    });
  });

  it("los honorarios reconocidos no superan los honorarios por retirar (2.7)", () => {
    expect(
      checkCashTransferFunds({ ...co03, amount: 3_805_000n, feesRecognizedAmount: 3_000_001n }),
    ).toEqual({ code: "INSUFFICIENT_THIRD_PARTY_FUNDS", reason: "fees_exceed_payable" });
  });

  it("la caja de origen debe tener el monto", () => {
    expect(checkCashTransferFunds({ ...co03, fromBalance: 3_804_999n })).toEqual({
      code: "INSUFFICIENT_THIRD_PARTY_FUNDS",
      reason: "source_balance",
    });
  });

  it("con déficit previo no se retira nada, ni siquiera honorarios", () => {
    const deficit = computeCoverage({
      thirdPartyCashBalances: [40_000_000n],
      liabilityBalances: { "2.1": [47_000_000n], "2.3": [], "2.4": [], "2.7": [3_000_000n] },
    });
    expect(
      checkCashTransferFunds({
        kind: "own_funds_withdrawal",
        amount: 1n,
        feesRecognizedAmount: 1n,
        fromBalance: 40_000_000n,
        coverage: deficit,
      }),
    ).toMatchObject({ reason: "coverage" });
  });

  it("un traspaso entre cajas de la misma custodia no cambia la cobertura: solo exige el saldo de origen", () => {
    const base = { kind: "between_accounts", feesRecognizedAmount: 0n, coverage } as const;
    expect(checkCashTransferFunds({ ...base, amount: 100n, fromBalance: 100n })).toBeNull();
    expect(checkCashTransferFunds({ ...base, amount: 101n, fromBalance: 100n })).toMatchObject({
      reason: "source_balance",
    });
    expect(
      checkCashTransferFunds({
        kind: "deposit",
        amount: 1n,
        feesRecognizedAmount: 0n,
        fromBalance: 1n,
        coverage,
      }),
    ).toBeNull();
  });

  it("montos inválidos o honorarios en un traspaso que no los reconoce son errores de programación", () => {
    expect(() => checkCashTransferFunds({ ...co03, amount: 0n })).toThrow(RangeError);
    expect(() => checkCashTransferFunds({ ...co03, feesRecognizedAmount: 4_000_000n })).toThrow(
      RangeError,
    );
    expect(() =>
      checkCashTransferFunds({ ...co03, kind: "between_accounts", feesRecognizedAmount: 1n }),
    ).toThrow(RangeError);
  });

  it("reversa: ya revertido y destino sin el monto (L22-13)", () => {
    expect(
      checkCashTransferReversal({ status: "posted", amount: 100n, toBalance: 100n }),
    ).toBeNull();
    expect(checkCashTransferReversal({ status: "reversed", amount: 100n, toBalance: 100n })).toBe(
      "ALREADY_REVERSED",
    );
    expect(checkCashTransferReversal({ status: "posted", amount: 100n, toBalance: 99n })).toBe(
      "INSUFFICIENT_THIRD_PARTY_FUNDS",
    );
  });

  it("la clave de la reversa deriva de la del traspaso", () => {
    expect(cashTransferReversalKey(ID.a)).toBe(`cash_transfer:${ID.a}:reversal`);
    expect(() => cashTransferReversalKey("juan@example.com")).toThrow();
  });
});

describe("asiento E del retiro de fondos propios (CO-03, CO-04)", () => {
  const sum = (plan: ReturnType<typeof planCashTransferEntries>, direction: "debit" | "credit") =>
    plan.filter((l) => l.direction === direction).reduce((s, l) => s + l.amount, 0n);

  it("CO-03: Debe 1.3 3.805.000, Haber 1.2 3.805.000, Debe 2.7 y Haber 4.1 por 3.000.000", () => {
    const plan = planCashTransferEntries({
      kind: "own_funds_withdrawal",
      amount: 3_805_000n,
      feesRecognizedAmount: 3_000_000n,
    });
    expect(plan).toEqual([
      { role: "destination_cash", ledgerCode: null, direction: "debit", amount: 3_805_000n },
      { role: "source_cash", ledgerCode: null, direction: "credit", amount: 3_805_000n },
      { role: "fees_payable", ledgerCode: "2.7", direction: "debit", amount: 3_000_000n },
      { role: "fee_income", ledgerCode: "4.1", direction: "credit", amount: 3_000_000n },
    ]);
    expect(sum(plan, "debit")).toBe(6_805_000n);
    expect(sum(plan, "credit")).toBe(6_805_000n);
  });

  it("CO-04: el retiro de 3.000.000 de honorarios suma 6.000.000 a cada lado", () => {
    const plan = planCashTransferEntries({
      kind: "own_funds_withdrawal",
      amount: 3_000_000n,
      feesRecognizedAmount: 3_000_000n,
    });
    expect(sum(plan, "debit")).toBe(6_000_000n);
    expect(sum(plan, "credit")).toBe(6_000_000n);
  });

  it("L18-24: retirar solo punitorios ya reconocidos es un traspaso de caja, sin tocar 2.7 ni 4.1", () => {
    const plan = planCashTransferEntries({
      kind: "own_funds_withdrawal",
      amount: 805_000n,
      feesRecognizedAmount: 0n,
    });
    expect(plan.map((l) => l.role)).toEqual(["destination_cash", "source_cash"]);
  });

  it("un depósito o un traspaso entre cajas son dos movimientos balanceados", () => {
    for (const kind of ["deposit", "between_accounts"] as const) {
      const plan = planCashTransferEntries({ kind, amount: 500n, feesRecognizedAmount: 0n });
      expect(plan).toHaveLength(2);
      expect(sum(plan, "debit")).toBe(sum(plan, "credit"));
    }
  });

  it("el plan, convertido a movimientos del libro, pasa la verificación de INV-01", () => {
    const plan = planCashTransferEntries({
      kind: "own_funds_withdrawal",
      amount: 3_805_000n,
      feesRecognizedAmount: 3_000_000n,
    });
    expect(
      checkLedgerEntries(
        plan.map((l) => ({ direction: l.direction, amount: l.amount, currency: "ARS" })),
      ),
    ).toEqual([]);
  });

  it("rechaza un monto no positivo, honorarios de más o en un traspaso que no los reconoce", () => {
    expect(() =>
      planCashTransferEntries({ kind: "deposit", amount: 0n, feesRecognizedAmount: 0n }),
    ).toThrow(RangeError);
    expect(() =>
      planCashTransferEntries({
        kind: "own_funds_withdrawal",
        amount: 10n,
        feesRecognizedAmount: 11n,
      }),
    ).toThrow(RangeError);
    expect(() =>
      planCashTransferEntries({ kind: "deposit", amount: 10n, feesRecognizedAmount: 1n }),
    ).toThrow(RangeError);
  });
});

describe("CO-03 · de los cobros al retiro, con las mismas funciones que usa la API", () => {
  const GARCIA = "00000000-0000-4000-8000-0000000000a1";

  it("los dos cobros dejan 47.000.000 para García y 3.000.000 de honorarios; la cobertura da 3.805.000 retirables", () => {
    const first = computeOwnerShares({
      allocations: [
        { kind: "late_fee", lineKind: null, amount: 500_000n },
        { kind: "line", lineKind: "rent", amount: 19_500_000n },
      ],
      owners: [{ personId: GARCIA, shareBp: 10_000 }],
      lateFeeDestination: "agency",
      feeBp: 600,
      feeBase: "rent",
    });
    expect(first.owners[0]).toMatchObject({ netAmount: 18_330_000n, feeAmount: 1_170_000n });
    expect(first.agencyLateFeeAmount).toBe(500_000n);

    const second = computeOwnerShares({
      allocations: [
        { kind: "late_fee", lineKind: null, amount: 305_000n },
        { kind: "line", lineKind: "rent", amount: 30_500_000n },
      ],
      owners: [{ personId: GARCIA, shareBp: 10_000 }],
      lateFeeDestination: "agency",
      feeBp: 600,
      feeBase: "rent",
      previous: [{ personId: GARCIA, baseCollected: 19_500_000n, feeWithheld: 1_170_000n }],
    });
    expect(second.owners[0]).toMatchObject({ netAmount: 28_670_000n, feeAmount: 1_830_000n });

    const payable = first.owners[0]!.netAmount + second.owners[0]!.netAmount;
    const fees = first.owners[0]!.feeAmount + second.owners[0]!.feeAmount;
    const agencyLateFees = first.agencyLateFeeAmount + second.agencyLateFeeAmount;
    expect(payable).toBe(47_000_000n);
    expect(fees).toBe(3_000_000n);
    expect(agencyLateFees).toBe(805_000n);

    // Banco de terceros: 20.000.000 + 30.805.000.
    const bank = 20_000_000n + 30_805_000n;
    const coverage = computeCoverage({
      thirdPartyCashBalances: [bank],
      liabilityBalances: { "2.1": [payable], "2.3": [], "2.4": [], "2.7": [fees] },
    });
    expect(coverage.surplus).toBe(agencyLateFees);
    expect(coverage.withdrawable).toBe(fees + agencyLateFees);
    expect(coverage.withdrawable).toBe(3_805_000n);
  });
});

describe("CashTransferDtoSchema", () => {
  const ref = (id: string, custody: "third_party" | "own", kind: "bank" | "cash" = "bank") => ({
    id,
    name: custody === "own" ? "Banco operativo" : "Banco de terceros",
    kind,
    custody,
  });
  const dto = {
    id: ID.c,
    kind: "own_funds_withdrawal",
    from: ref(ID.a, "third_party"),
    to: ref(ID.b, "own"),
    currency: "ARS",
    amount: 3_805_000,
    feesRecognizedAmount: 3_000_000,
    ownFundsAmount: 805_000,
    occurredOn: "2026-09-01",
    reference: null,
    status: "posted",
    reversedAt: null,
    createdAt: NOW,
  };

  it("acepta el retiro de CO-03", () => {
    expect(CashTransferDtoSchema.safeParse(dto).success).toBe(true);
    expect(
      CashTransferListDtoSchema.safeParse({
        items: [dto],
        page: 1,
        pageSize: 20,
        total: 1,
        totalPages: 1,
      }).success,
    ).toBe(true);
  });

  it("los honorarios y los fondos propios deben sumar el monto", () => {
    expect(CashTransferDtoSchema.safeParse({ ...dto, ownFundsAmount: 805_001 }).success).toBe(
      false,
    );
  });

  it("solo el retiro reconoce honorarios y va de terceros a propia", () => {
    expect(CashTransferDtoSchema.safeParse({ ...dto, kind: "between_accounts" }).success).toBe(
      false,
    );
    expect(
      CashTransferDtoSchema.safeParse({
        ...dto,
        kind: "between_accounts",
        feesRecognizedAmount: 0,
        ownFundsAmount: 3_805_000,
      }).success,
    ).toBe(true);
    expect(
      CashTransferDtoSchema.safeParse({ ...dto, from: ref(ID.a, "own"), to: ref(ID.b, "own") })
        .success,
    ).toBe(false);
  });

  it("la fecha de reversa existe solo si fue revertido", () => {
    expect(CashTransferDtoSchema.safeParse({ ...dto, status: "reversed" }).success).toBe(false);
    expect(
      CashTransferDtoSchema.safeParse({ ...dto, status: "reversed", reversedAt: NOW }).success,
    ).toBe(true);
    expect(CashTransferDtoSchema.safeParse({ ...dto, reversedAt: NOW }).success).toBe(false);
  });

  it("no expone el tenant, asientos ni la clave de idempotencia", () => {
    const keys = [...collectKeys(CashTransferDtoSchema), ...collectKeys(CoverageDtoSchema)];
    for (const forbidden of ["tenantId", "idempotencyKey", "transactionId", "ledgerAccountId"]) {
      expect(keys).not.toContain(forbidden);
    }
  });
});
