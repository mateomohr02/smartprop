import { MAX_MANAGEMENT_AMOUNT } from "@smartprop/shared";
import { describe, expect, it } from "vitest";
import { CodedError } from "../../shared/http/errors.js";
import {
  IdempotencyConflictError,
  LedgerInputError,
  LedgerUnbalancedError,
} from "../ledger/ledger.errors.js";
import { classifyApplyError } from "./management-imports.apply.js";
import {
  planOpeningEntries,
  verifyOpeningPlan,
  type OpeningLine,
  type OpeningPlanInput,
} from "./management-imports.apply-plan.js";
import { ImportApplyError } from "./management-imports.errors.js";

/**
 * Asientos de apertura de la importacion (L20-14, O-70, O-71) y clasificacion de fallas (L20-15). Funciones puras, con los numeros
 * escritos a mano (importes en centavos). Cada rama: moneda con mas activo que pasivo (3.1 al Haber), con mas pasivo que activo (3.1 al
 * Debe y aviso de cobertura), moneda solo con cuotas (sin movimientos), cajas en cero, importes fuera de rango y asiento que no coincide.
 */

const P1 = "00000000-0000-4000-8000-000000000001";
const P2 = "00000000-0000-4000-8000-000000000002";
const C1 = "00000000-0000-4000-8000-0000000000c1";
const K1 = "00000000-0000-4000-8000-0000000000a1";
const K2 = "00000000-0000-4000-8000-0000000000a2";
const K3 = "00000000-0000-4000-8000-0000000000a3";

const empty: OpeningPlanInput = { installments: [], owners: [], deposits: [], cash: [] };

const sumOf = (lines: readonly OpeningLine[], direction: "debit" | "credit"): bigint =>
  lines.filter((l) => l.direction === direction).reduce((acc, l) => acc + l.amount, 0n);

describe("planOpeningEntries · asiento de apertura por moneda contra 3.1", () => {
  it("mas activo que pasivo: 3.1 al Haber por la diferencia y el asiento balancea", () => {
    const [plan] = planOpeningEntries({
      installments: [{ currency: "ARS", amount: 99_999_999 }], // no entra al asiento: nace con el asiento A de cada cuota
      owners: [
        { currency: "ARS", personId: P1, amount: 7_000_000 }, // 70.000,00
        { currency: "ARS", personId: P2, amount: 3_000_000 }, // 30.000,00
      ],
      deposits: [{ currency: "ARS", contractId: C1, amount: 5_000_000 }], // 50.000,00
      cash: [
        {
          currency: "ARS",
          custody: "third_party",
          ledgerCode: "1.2",
          cashAccountId: K1,
          amount: 20_000_000,
        }, // 200.000,00
        { currency: "ARS", custody: "own", ledgerCode: "1.1", cashAccountId: K2, amount: 800_000 }, // 8.000,00
      ],
    });
    // equity = 20.000.000 + 800.000 - 10.000.000 - 5.000.000 = 5.800.000 al Haber de 3.1
    expect(plan!.balance).toMatchObject({
      currency: "ARS",
      thirdPartyCash: 20_000_000,
      ownCash: 800_000,
      lesseeReceivable: 99_999_999,
      ownerPayable: 10_000_000,
      deposits: 5_000_000,
      equity: 5_800_000,
      coverageSurplus: 5_000_000, // 20.000.000 - (10.000.000 + 5.000.000)
      warnings: [],
    });
    expect(plan!.lines).toEqual([
      { account: { code: "2.1", personId: P1 }, direction: "credit", amount: 7_000_000n },
      { account: { code: "2.1", personId: P2 }, direction: "credit", amount: 3_000_000n },
      { account: { code: "2.3", contractId: C1 }, direction: "credit", amount: 5_000_000n },
      { account: { code: "1.2", cashAccountId: K1 }, direction: "debit", amount: 20_000_000n },
      { account: { code: "1.1", cashAccountId: K2 }, direction: "debit", amount: 800_000n },
      { account: { code: "3.1" }, direction: "credit", amount: 5_800_000n },
    ]);
    // Debe 20.800.000 = Haber 7.000.000 + 3.000.000 + 5.000.000 + 5.800.000
    expect(sumOf(plan!.lines, "debit")).toBe(20_800_000n);
    expect(sumOf(plan!.lines, "credit")).toBe(20_800_000n);
  });

  it("mas pasivo que activo: 3.1 al Debe, con los avisos de patrimonio negativo y de cobertura", () => {
    const [plan] = planOpeningEntries({
      ...empty,
      owners: [{ currency: "ARS", personId: P1, amount: 1_500_000 }], // 15.000,00
      deposits: [{ currency: "ARS", contractId: C1, amount: 500_000 }], // 5.000,00
      cash: [
        {
          currency: "ARS",
          custody: "third_party",
          ledgerCode: "1.2",
          cashAccountId: K1,
          amount: 1_000_000,
        }, // 10.000,00
      ],
    });
    // equity = 1.000.000 - 1.500.000 - 500.000 = -1.000.000 al Debe; cobertura: 1.000.000 - 2.000.000 = -1.000.000
    expect(plan!.balance).toMatchObject({
      equity: -1_000_000,
      coverageSurplus: -1_000_000,
      warnings: ["OPENING_COVERAGE_DEFICIT", "OPENING_EQUITY_NEGATIVE"],
    });
    expect(plan!.lines.at(-1)).toEqual({
      account: { code: "3.1" },
      direction: "debit",
      amount: 1_000_000n,
    });
    expect(sumOf(plan!.lines, "debit")).toBe(2_000_000n); // 1.000.000 de la caja + 1.000.000 de 3.1
    expect(sumOf(plan!.lines, "credit")).toBe(2_000_000n);
  });

  it("una moneda por plan, en el orden ARS y USD, cada una balanceada por si sola", () => {
    const plans = planOpeningEntries({
      ...empty,
      owners: [{ currency: "USD", personId: P1, amount: 30_000 }],
      cash: [
        {
          currency: "USD",
          custody: "third_party",
          ledgerCode: "1.2",
          cashAccountId: K3,
          amount: 150_000,
        },
        {
          currency: "ARS",
          custody: "own",
          ledgerCode: "1.3",
          cashAccountId: K1,
          amount: 10_000_000,
        },
      ],
    });
    expect(plans.map((p) => p.currency)).toEqual(["ARS", "USD"]);
    expect(plans[0]!.lines).toEqual([
      { account: { code: "1.3", cashAccountId: K1 }, direction: "debit", amount: 10_000_000n },
      { account: { code: "3.1" }, direction: "credit", amount: 10_000_000n },
    ]);
    // USD: 150.000 de caja - 30.000 del propietario = 120.000 al Haber de 3.1
    expect(plans[1]!.lines.at(-1)).toEqual({
      account: { code: "3.1" },
      direction: "credit",
      amount: 120_000n,
    });
  });

  it("una moneda solo con cuotas adeudadas: sin movimientos de apertura (cada cuota lleva su asiento A)", () => {
    const [plan] = planOpeningEntries({
      ...empty,
      installments: [{ currency: "USD", amount: 80_000 }],
    });
    expect(plan!.currency).toBe("USD");
    expect(plan!.balance).toMatchObject({ lesseeReceivable: 80_000, equity: 0 });
    expect(plan!.lines).toEqual([]);
  });

  it("una caja en cero no lleva movimiento y 3.1 en cero tampoco", () => {
    const [plan] = planOpeningEntries({
      ...empty,
      cash: [{ currency: "ARS", custody: "own", ledgerCode: "1.1", cashAccountId: K1, amount: 0 }],
    });
    expect(plan!.lines).toEqual([]);
  });

  it("sin saldos no hay planes", () => {
    expect(planOpeningEntries(empty)).toEqual([]);
  });

  it("un importe que no es un entero seguro es AMOUNT_LIMIT_EXCEEDED", () => {
    expect(() =>
      planOpeningEntries({
        ...empty,
        owners: [{ currency: "ARS", personId: P1, amount: MAX_MANAGEMENT_AMOUNT * 2 }],
      }),
    ).toThrowError(expect.objectContaining({ failureCode: "AMOUNT_LIMIT_EXCEEDED" }));
  });
});

describe("verifyOpeningPlan · lo que se asienta tiene que ser lo que se mostro", () => {
  const input: OpeningPlanInput = {
    ...empty,
    owners: [{ currency: "ARS", personId: P1, amount: 400_000 }],
    cash: [
      {
        currency: "ARS",
        custody: "third_party",
        ledgerCode: "1.2",
        cashAccountId: K1,
        amount: 1_000_000,
      },
    ],
  };
  const [good] = planOpeningEntries(input);

  it("un asiento al que le falta 3.1 no balancea: OPENING_UNBALANCED", () => {
    const lines = good!.lines.filter((l) => l.account.code !== "3.1");
    expect(() => verifyOpeningPlan(good!.balance, lines)).toThrowError(
      expect.objectContaining({ failureCode: "OPENING_UNBALANCED" }),
    );
  });

  it("un asiento que balancea pero con otro importe que la vista previa: OPENING_UNBALANCED", () => {
    const lines = good!.lines.map((l) =>
      l.account.code === "1.2"
        ? { ...l, amount: l.amount + 1n }
        : l.account.code === "3.1"
          ? { ...l, amount: l.amount + 1n }
          : l,
    );
    expect(() => verifyOpeningPlan(good!.balance, lines)).toThrowError(ImportApplyError);
  });

  it("el asiento bien armado pasa", () => {
    expect(() => verifyOpeningPlan(good!.balance, good!.lines)).not.toThrow();
  });
});

describe("classifyApplyError · que falla se reintenta y cual deja la importacion `failed`", () => {
  it("las fallas propias llevan su codigo", () => {
    expect(classifyApplyError(new ImportApplyError("STATE_CHANGED"))).toBe("STATE_CHANGED");
    expect(classifyApplyError(new LedgerUnbalancedError(["unbalanced:ARS"]))).toBe(
      "OPENING_UNBALANCED",
    );
    expect(classifyApplyError(new LedgerInputError("x"))).toBe("ROW_NOT_APPLICABLE");
  });

  it("un recurso que ya no esta, un duplicado o un solapamiento son STATE_CHANGED", () => {
    expect(classifyApplyError(new CodedError("x", 404, "NOT_FOUND"))).toBe("STATE_CHANGED");
    expect(classifyApplyError(new CodedError("x", 409, "PERSON_DUPLICATE"))).toBe("STATE_CHANGED");
    expect(classifyApplyError(new CodedError("x", 409, "CONTRACT_OVERLAP"))).toBe("STATE_CHANGED");
    expect(classifyApplyError(new CodedError("x", 409, "CONFLICT"))).toBe("STATE_CHANGED");
    expect(classifyApplyError(new IdempotencyConflictError())).toBe("STATE_CHANGED");
  });

  it("el tope de importes es AMOUNT_LIMIT_EXCEEDED y otro 4xx del dominio, ROW_NOT_APPLICABLE", () => {
    expect(classifyApplyError(new CodedError("x", 422, "AMOUNT_LIMIT_EXCEEDED"))).toBe(
      "AMOUNT_LIMIT_EXCEEDED",
    );
    expect(classifyApplyError(new CodedError("x", 422, "VALIDATION_ERROR"))).toBe(
      "ROW_NOT_APPLICABLE",
    );
  });

  it("una violacion de integridad de la base es deterministica; un deadlock o un error cualquiera, no", () => {
    expect(classifyApplyError({ parent: { code: "23514", constraint: "x" } })).toBe(
      "ROW_NOT_APPLICABLE",
    );
    expect(classifyApplyError({ parent: { code: "40P01" } })).toBeNull();
    expect(classifyApplyError(new Error("se cayo la conexion"))).toBeNull();
    expect(classifyApplyError(new CodedError("x", 500, "INTERNAL_ERROR"))).toBeNull();
  });
});
