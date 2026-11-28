import { describe, expect, it } from "vitest";
import {
  PaymentRuleError,
  allocatePayment,
  computeFee,
  computeLateFee,
  computeOwnerShares,
  type AllocatableInstallment,
  type AllocatePaymentInput,
  type PaymentRuleErrorCode,
} from "../../index.js";

/**
 * Casos de oro CO-03, CO-05 y CO-06 (`docs/gestion-casos-de-oro.md`): las funciones de `packages/shared`
 * reproducen **cada importe al centavo** (FUN-30). Si el contador cambia un supuesto, se corrige primero el
 * documento y después estas pruebas; no se debilitan para que pasen.
 */

const GARCIA = "00000000-0000-4000-8000-0000000000a1";

function rentInstallment(
  over: Partial<AllocatableInstallment> & { rent: bigint; paid?: bigint },
): AllocatableInstallment {
  const { rent, paid, ...rest } = over;
  return {
    id: "inst-1",
    periodMonth: "2026-08-01",
    dueDate: "2026-08-10",
    interestFromDate: "2026-08-10",
    lateFeeUnpaid: 0n,
    lastPaymentOn: null,
    lines: [{ id: "line-rent", position: 1, kind: "rent", amount: rent, paidAmount: paid ?? 0n }],
    ...rest,
  };
}

function ruleCode(fn: () => unknown): PaymentRuleErrorCode | "other" {
  try {
    fn();
  } catch (error) {
    return error instanceof PaymentRuleError ? error.code : "other";
  }
  throw new Error("Se esperaba un error y no hubo");
}

function allocate(over: Partial<AllocatePaymentInput> & Pick<AllocatePaymentInput, "amount">) {
  const receivedOn = over.receivedOn ?? "2026-08-20";
  return allocatePayment({
    receivedOn,
    today: receivedOn,
    currency: "ARS",
    cashAccountCurrency: "ARS",
    lateFeeDailyBp: 10,
    installments: [rentInstallment({ rent: 50_000_000n })],
    ...over,
  });
}

/**
 * Σ débitos y Σ créditos del asiento B + G de un cobro, con lo que calculan las funciones. Debe: caja (monto), `1.4`
 * (punitorio) y `2.2` (capital). Haber: `1.4` (monto), `4.4` (punitorio de la inmobiliaria), `2.1` (neto, que ya
 * incluye el punitorio del propietario) y `2.7` (honorarios).
 */
function postingTotals(input: {
  amount: bigint;
  principal: bigint;
  lateFee: bigint;
  net: bigint;
  fee: bigint;
  agencyLateFee: bigint;
}) {
  return {
    debits: input.amount + input.lateFee + input.principal,
    credits: input.amount + input.agencyLateFee + input.net + input.fee,
  };
}

describe("CO-03 · cobro parcial con punitorios a la inmobiliaria", () => {
  // Cuota de agosto de 2026: 50.000.000, vence 2026-08-10; punitorio 10 bp por día; honorarios 600 bp (rent).
  const owners = [{ personId: GARCIA, shareBp: 10_000 }];
  const sharesConfig = {
    owners,
    lateFeeDestination: "agency" as const,
    feeBp: 600,
    feeBase: "rent" as const,
  };

  it("cobro 1 (2026-08-20, 20.000.000): punitorio 500.000 primero y capital 19.500.000", () => {
    const result = allocate({ amount: 20_000_000n });
    expect(result.totalDebtBefore).toBe(50_500_000n);
    expect(result.lateFeeAmount).toBe(500_000n);
    expect(result.principalAmount).toBe(19_500_000n);
    expect(result.allocations).toEqual([
      expect.objectContaining({ kind: "late_fee", installmentLineId: null, amount: 500_000n }),
      expect.objectContaining({
        kind: "line",
        installmentLineId: "line-rent",
        lineKind: "rent",
        amount: 19_500_000n,
      }),
    ]);
    expect(result.installments).toEqual([
      expect.objectContaining({
        daysOverdue: 10,
        lateFeeAccrued: 500_000n,
        lateFeeUnpaidAfter: 0n,
        capitalPendingBefore: 50_000_000n,
        capitalPendingAfter: 30_500_000n,
        paidAmountAfter: 19_500_000n,
        statusAfter: "partial",
        interestFromDateAfter: "2026-08-20",
      }),
    ]);
  });

  it("cobro 1: honorarios 1.170.000, neto a García 18.330.000 y el punitorio a la inmobiliaria (4.4)", () => {
    const result = allocate({ amount: 20_000_000n });
    const shares = computeOwnerShares({ allocations: result.allocations, ...sharesConfig });
    expect(shares.agencyLateFeeAmount).toBe(500_000n);
    expect(shares.owners).toEqual([
      expect.objectContaining({
        personId: GARCIA,
        grossAmount: 19_500_000n,
        lateFeeAmount: 0n,
        feeAmount: 1_170_000n,
        netAmount: 18_330_000n,
      }),
    ]);
    // Asiento B + G: Debe 40.000.000 = Haber 40.000.000.
    const totals = postingTotals({
      amount: result.amount,
      principal: result.principalAmount,
      lateFee: result.lateFeeAmount,
      net: 18_330_000n,
      fee: 1_170_000n,
      agencyLateFee: shares.agencyLateFeeAmount,
    });
    expect(totals.debits).toBe(40_000_000n);
    expect(totals.credits).toBe(40_000_000n);
  });

  it("cobro 2 (2026-08-30, 30.805.000): punitorio 305.000 sobre el saldo, cuota paid, honorarios 1.830.000", () => {
    const afterFirst = rentInstallment({
      rent: 50_000_000n,
      paid: 19_500_000n,
      interestFromDate: "2026-08-20",
      lastPaymentOn: "2026-08-20",
    });
    const result = allocate({
      amount: 30_805_000n,
      receivedOn: "2026-08-30",
      installments: [afterFirst],
    });
    expect(result.totalDebtBefore).toBe(30_805_000n);
    expect(result.lateFeeAmount).toBe(305_000n);
    expect(result.principalAmount).toBe(30_500_000n);
    expect(result.installments[0]).toMatchObject({
      daysOverdue: 20,
      lateFeeAccrued: 305_000n,
      capitalPendingAfter: 0n,
      paidAmountAfter: 50_000_000n,
      statusAfter: "paid",
      interestFromDateAfter: "2026-08-30",
    });

    const shares = computeOwnerShares({
      allocations: result.allocations,
      ...sharesConfig,
      previous: [{ personId: GARCIA, baseCollected: 19_500_000n, feeWithheld: 1_170_000n }],
    });
    expect(shares.agencyLateFeeAmount).toBe(305_000n);
    expect(shares.owners[0]).toMatchObject({
      grossAmount: 30_500_000n,
      feeAmount: 1_830_000n,
      netAmount: 28_670_000n,
      baseCollectedAfter: 50_000_000n,
      feeWithheldAfter: 3_000_000n,
    });
  });

  it("resultado esperado: punitorios 805.000, honorarios 3.000.000 y 47.000.000 a García, igual que cobrar todo junto", () => {
    expect(500_000n + 305_000n).toBe(805_000n);
    expect(1_170_000n + 1_830_000n).toBe(3_000_000n);
    expect(18_330_000n + 28_670_000n).toBe(47_000_000n);
    // Cobrar todo el capital junto da los mismos honorarios (la mora simple sí difiere: se calcula por tramo).
    const together = computeOwnerShares({
      allocations: [{ kind: "line", lineKind: "rent", amount: 50_000_000n }],
      ...sharesConfig,
    });
    expect(together.owners[0]?.feeAmount).toBe(3_000_000n);
  });

  it("CO-03b: un cobro de 300.000 menor que los punitorios paga solo punitorios", () => {
    const result = allocate({ amount: 300_000n });
    expect(result.allocations).toEqual([
      expect.objectContaining({ kind: "late_fee", amount: 300_000n }),
    ]);
    expect(result.principalAmount).toBe(0n);
    expect(result.installments[0]).toMatchObject({
      lateFeeAccrued: 500_000n,
      lateFeeAllocated: 300_000n,
      lateFeeUnpaidAfter: 200_000n,
      principalAllocated: 0n,
      capitalPendingAfter: 50_000_000n,
      paidAmountAfter: 0n,
      statusAfter: "issued",
      interestFromDateAfter: "2026-08-20",
    });
    const shares = computeOwnerShares({ allocations: result.allocations, ...sharesConfig });
    expect(shares.owners[0]).toMatchObject({ grossAmount: 0n, feeAmount: 0n, netAmount: 0n });
    expect(shares.agencyLateFeeAmount).toBe(300_000n);
  });

  it("CO-03b: el resto impago se suma al punitorio del cobro siguiente", () => {
    const afterPartialLateFee = rentInstallment({
      rent: 50_000_000n,
      lateFeeUnpaid: 200_000n,
      interestFromDate: "2026-08-20",
      lastPaymentOn: "2026-08-20",
    });
    const result = allocate({
      amount: 50_200_000n + 500_000n,
      receivedOn: "2026-08-30",
      installments: [afterPartialLateFee],
    });
    // 200.000 impagos + 50.000.000 × 10 × 10 / 10.000 = 500.000 devengados; capital 50.000.000.
    expect(result.lateFeeAmount).toBe(700_000n);
    expect(result.principalAmount).toBe(50_000_000n);
    expect(result.installments[0]?.statusAfter).toBe("paid");
  });

  it("CO-03c: con el destino al propietario el punitorio va a García, sin honorarios sobre él (neto 18.830.000)", () => {
    const result = allocate({ amount: 20_000_000n });
    const shares = computeOwnerShares({
      allocations: result.allocations,
      ...sharesConfig,
      lateFeeDestination: "owner",
    });
    expect(shares.agencyLateFeeAmount).toBe(0n);
    expect(shares.owners[0]).toMatchObject({
      grossAmount: 19_500_000n,
      lateFeeAmount: 500_000n,
      feeAmount: 1_170_000n,
      netAmount: 18_830_000n,
    });
    // Sigue cuadrando: el punitorio del propietario está dentro del Haber 2.1.
    const totals = postingTotals({
      amount: 20_000_000n,
      principal: 19_500_000n,
      lateFee: 500_000n,
      net: 18_830_000n,
      fee: 1_170_000n,
      agencyLateFee: 0n,
    });
    expect(totals.debits).toBe(40_000_000n);
    expect(totals.credits).toBe(40_000_000n);
  });

  it("computeLateFee reproduce 500.000 y 305.000", () => {
    expect(
      computeLateFee({
        capitalBalance: 50_000_000n,
        dailyBp: 10,
        interestFromDate: "2026-08-10",
        asOf: "2026-08-20",
      }),
    ).toBe(500_000n);
    expect(
      computeLateFee({
        capitalBalance: 30_500_000n,
        dailyBp: 10,
        interestFromDate: "2026-08-20",
        asOf: "2026-08-30",
      }),
    ).toBe(305_000n);
  });

  it("computeFee acumulado: 1.170.000 y después 1.830.000 suman los 3.000.000 de cobrar todo junto", () => {
    const first = computeFee({ cumulativeBase: 19_500_000n, feeBp: 600, alreadyWithheld: 0n });
    const second = computeFee({
      cumulativeBase: 50_000_000n,
      feeBp: 600,
      alreadyWithheld: first,
    });
    expect(first).toBe(1_170_000n);
    expect(second).toBe(1_830_000n);
    expect(computeFee({ cumulativeBase: 50_000_000n, feeBp: 600, alreadyWithheld: 0n })).toBe(
      3_000_000n,
    );
  });
});

describe("CO-05 · contrato en USD", () => {
  const usdInstallment = rentInstallment({
    id: "inst-jun",
    periodMonth: "2026-06-01",
    dueDate: "2026-06-05",
    interestFromDate: "2026-06-05",
    rent: 80_000n,
  });

  it("un cobro con una caja en pesos se rechaza con CURRENCY_MISMATCH y no imputa nada", () => {
    expect(
      ruleCode(() =>
        allocatePayment({
          amount: 80_000n,
          receivedOn: "2026-06-04",
          today: "2026-06-04",
          currency: "USD",
          cashAccountCurrency: "ARS",
          lateFeeDailyBp: 0,
          installments: [usdInstallment],
        }),
      ),
    ).toBe("CURRENCY_MISMATCH");
  });

  it("cobro total en USD el 2026-06-04: cuota paid, honorarios 5.600 y neto 74.400", () => {
    const result = allocatePayment({
      amount: 80_000n,
      receivedOn: "2026-06-04",
      today: "2026-06-04",
      currency: "USD",
      cashAccountCurrency: "USD",
      lateFeeDailyBp: 0,
      installments: [usdInstallment],
    });
    expect(result.lateFeeAmount).toBe(0n);
    expect(result.principalAmount).toBe(80_000n);
    expect(result.installments[0]).toMatchObject({ daysOverdue: 0, statusAfter: "paid" });

    const shares = computeOwnerShares({
      allocations: result.allocations,
      owners: [{ personId: GARCIA, shareBp: 10_000 }],
      lateFeeDestination: "owner",
      feeBp: 700,
      feeBase: "rent",
    });
    expect(shares.owners[0]).toMatchObject({
      grossAmount: 80_000n,
      feeAmount: 5_600n,
      netAmount: 74_400n,
    });
    // Debe: banco 80.000 + 2.2 80.000 = 160.000. Haber: 1.4 80.000 + 2.1 74.400 + 2.7 5.600 = 160.000.
    expect(80_000n + 80_000n).toBe(80_000n + 74_400n + 5_600n);
  });

  it("pagar antes del vencimiento no devenga punitorios aunque el contrato tenga tasa", () => {
    const result = allocatePayment({
      amount: 80_000n,
      receivedOn: "2026-06-04",
      today: "2026-06-04",
      currency: "USD",
      cashAccountCurrency: "USD",
      lateFeeDailyBp: 50,
      installments: [usdInstallment],
    });
    expect(result.lateFeeAmount).toBe(0n);
  });
});

describe("CO-06 · corrección de un cobro por reversa", () => {
  // Alquiler 50.000.000, honorarios 600 bp, un propietario. Cuota de octubre de 2026 (vence el 10).
  const config = {
    owners: [{ personId: GARCIA, shareBp: 10_000 }],
    lateFeeDestination: "agency" as const,
    feeBp: 600,
    feeBase: "rent" as const,
  };
  const october = (paid: bigint, lastPaymentOn: string | null = null) =>
    rentInstallment({
      id: "inst-oct",
      periodMonth: "2026-10-01",
      dueDate: "2026-10-10",
      interestFromDate: "2026-10-10",
      lastPaymentOn,
      rent: 50_000_000n,
      paid,
    });

  it("el cobro por error de 5.000.000 deja la cuota partial; honorarios 300.000 y neto 4.700.000", () => {
    const result = allocatePayment({
      amount: 5_000_000n,
      receivedOn: "2026-10-06",
      today: "2026-10-06",
      currency: "ARS",
      cashAccountCurrency: "ARS",
      lateFeeDailyBp: 0,
      installments: [october(0n)],
    });
    expect(result.installments[0]).toMatchObject({
      capitalPendingAfter: 45_000_000n,
      statusAfter: "partial",
    });
    const shares = computeOwnerShares({ allocations: result.allocations, ...config });
    expect(shares.owners[0]).toMatchObject({ feeAmount: 300_000n, netAmount: 4_700_000n });
  });

  it("sin revertir, el cobro correcto de 50.000.000 supera la deuda: por eso se revierte primero", () => {
    expect(
      ruleCode(() =>
        allocatePayment({
          amount: 50_000_000n,
          receivedOn: "2026-10-07",
          today: "2026-10-07",
          currency: "ARS",
          cashAccountCurrency: "ARS",
          lateFeeDailyBp: 0,
          installments: [october(5_000_000n, "2026-10-06")],
        }),
      ),
    ).toBe("PAYMENT_EXCEEDS_DEBT");
  });

  it("tras la reversa la cuota vuelve a 50.000.000 y el cobro correcto da honorarios 3.000.000 y neto 47.000.000", () => {
    // La reversa deja los acumulados en cero (neto de reversas): la cuota vuelve a `issued` con saldo completo.
    const result = allocatePayment({
      amount: 50_000_000n,
      receivedOn: "2026-10-07",
      today: "2026-10-07",
      currency: "ARS",
      cashAccountCurrency: "ARS",
      lateFeeDailyBp: 0,
      installments: [october(0n)],
    });
    expect(result.installments[0]).toMatchObject({
      capitalPendingBefore: 50_000_000n,
      statusAfter: "paid",
    });
    const shares = computeOwnerShares({
      allocations: result.allocations,
      ...config,
      previous: [{ personId: GARCIA, baseCollected: 0n, feeWithheld: 0n }],
    });
    expect(shares.owners[0]).toMatchObject({
      grossAmount: 50_000_000n,
      feeAmount: 3_000_000n,
      netAmount: 47_000_000n,
    });
    // Saldos finales del libro: 2.1 García 47.000.000 y 2.7 3.000.000 suman el banco de terceros (50.000.000).
    expect(47_000_000n + 3_000_000n).toBe(50_000_000n);
  });

  it("la parte reversal es el opuesto de la parte original: la suma de ambas es cero", () => {
    const original = computeOwnerShares({
      allocations: [{ kind: "line", lineKind: "rent", amount: 5_000_000n }],
      ...config,
    }).owners[0];
    expect(original).toBeDefined();
    const reversal = {
      grossAmount: -(original?.grossAmount ?? 0n),
      feeAmount: -(original?.feeAmount ?? 0n),
      netAmount: -(original?.netAmount ?? 0n),
    };
    expect((original?.netAmount ?? 0n) + reversal.netAmount).toBe(0n);
    expect(reversal.netAmount).toBe(-4_700_000n);
  });
});
