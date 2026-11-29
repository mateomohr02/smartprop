import { describe, expect, it } from "vitest";
import {
  PaymentRuleError,
  allocatePayment,
  checkPaymentCashAccount,
  computeContractDebt,
  computeFee,
  computeInstallmentDebt,
  computeLateFee,
  computeOwnerShares,
  effectiveLineAmounts,
  sortInstallmentsOldestFirst,
  type AllocatableInstallment,
  type AllocatableLine,
  type AllocatePaymentInput,
  type PaymentRuleErrorCode,
} from "../../index.js";

const A = "00000000-0000-4000-8000-0000000000a1";
const B = "00000000-0000-4000-8000-0000000000b2";

const line = (
  id: string,
  position: number,
  kind: AllocatableLine["kind"],
  amount: bigint,
  paidAmount = 0n,
): AllocatableLine => ({ id, position, kind, amount, paidAmount });

function installment(over: Partial<AllocatableInstallment> = {}): AllocatableInstallment {
  return {
    id: "i-aug",
    periodMonth: "2026-08-01",
    dueDate: "2026-08-10",
    interestFromDate: "2026-08-10",
    lateFeeUnpaid: 0n,
    lastPaymentOn: null,
    lines: [line("rent", 1, "rent", 50_000_000n)],
    ...over,
  };
}

function allocate(over: Partial<AllocatePaymentInput> = {}) {
  return allocatePayment({
    amount: 1_000n,
    receivedOn: "2026-08-20",
    today: "2026-08-20",
    currency: "ARS",
    cashAccountCurrency: "ARS",
    lateFeeDailyBp: 10,
    installments: [installment()],
    ...over,
  });
}

function code(fn: () => unknown): PaymentRuleErrorCode | "other" {
  try {
    fn();
  } catch (error) {
    return error instanceof PaymentRuleError ? error.code : "other";
  }
  throw new Error("Se esperaba un error y no hubo");
}

describe("computeLateFee", () => {
  const base = {
    capitalBalance: 50_000_000n,
    dailyBp: 10,
    interestFromDate: "2026-08-10",
    asOf: "2026-08-20",
  };

  it("mora simple: saldo × tasa × días / 10.000", () => {
    expect(computeLateFee(base)).toBe(500_000n);
    expect(computeLateFee({ ...base, asOf: "2026-08-11" })).toBe(50_000n);
  });

  it("redondea mitad hacia arriba", () => {
    // 5.000 × 1 bp × 1 día / 10.000 = 0,5 → 1; 4.999 → 0,4999 → 0.
    expect(
      computeLateFee({ ...base, capitalBalance: 5_000n, dailyBp: 1, asOf: "2026-08-11" }),
    ).toBe(1n);
    expect(
      computeLateFee({ ...base, capitalBalance: 4_999n, dailyBp: 1, asOf: "2026-08-11" }),
    ).toBe(0n);
  });

  it("no devenga antes del vencimiento, el mismo día, sin saldo o con tasa cero", () => {
    expect(computeLateFee({ ...base, asOf: "2026-08-05" })).toBe(0n);
    expect(computeLateFee({ ...base, asOf: "2026-08-10" })).toBe(0n);
    expect(computeLateFee({ ...base, capitalBalance: 0n })).toBe(0n);
    expect(computeLateFee({ ...base, dailyBp: 0 })).toBe(0n);
  });

  it("es determinista: la misma entrada da el mismo resultado", () => {
    expect(computeLateFee(base)).toBe(computeLateFee({ ...base }));
  });

  it("no admite saldo negativo, tasa fuera de rango ni fechas inexistentes", () => {
    expect(() => computeLateFee({ ...base, capitalBalance: -1n })).toThrow(RangeError);
    expect(() => computeLateFee({ ...base, dailyBp: 101 })).toThrow(RangeError);
    expect(() => computeLateFee({ ...base, dailyBp: 1.5 })).toThrow(RangeError);
    expect(() => computeLateFee({ ...base, asOf: "2026-02-31" })).toThrow(RangeError);
  });
});

describe("computeFee", () => {
  it("honorarios acumulados: redondeo(base × bp / 10.000) − ya retenidos", () => {
    expect(computeFee({ cumulativeBase: 19_999_999n, feeBp: 600, alreadyWithheld: 0n })).toBe(
      1_200_000n,
    );
    expect(computeFee({ cumulativeBase: 13_333_334n, feeBp: 600, alreadyWithheld: 0n })).toBe(
      800_000n,
    );
    expect(computeFee({ cumulativeBase: 0n, feeBp: 600, alreadyWithheld: 0n })).toBe(0n);
    expect(computeFee({ cumulativeBase: 50_000_000n, feeBp: 0, alreadyWithheld: 0n })).toBe(0n);
  });

  it("pagos parciales de cualquier tamaño suman lo mismo que un pago total", () => {
    const total = 33_333_333n;
    const parts = [1n, 7n, 12_345n, 999_999n, 10_000_000n];
    parts.push(total - parts.reduce((s, p) => s + p, 0n));
    let base = 0n;
    let withheld = 0n;
    for (const part of parts) {
      base += part;
      withheld += computeFee({ cumulativeBase: base, feeBp: 533, alreadyWithheld: withheld });
    }
    expect(withheld).toBe(computeFee({ cumulativeBase: total, feeBp: 533, alreadyWithheld: 0n }));
  });

  it("rechaza retenidos inconsistentes, bp fuera de rango y negativos", () => {
    expect(() =>
      computeFee({ cumulativeBase: 1_000n, feeBp: 600, alreadyWithheld: 1_000n }),
    ).toThrow(RangeError);
    expect(() => computeFee({ cumulativeBase: 1n, feeBp: 2_501, alreadyWithheld: 0n })).toThrow(
      RangeError,
    );
    expect(() => computeFee({ cumulativeBase: -1n, feeBp: 1, alreadyWithheld: 0n })).toThrow(
      RangeError,
    );
  });
});

describe("deuda de la cuota y del contrato", () => {
  it("capital pendiente, punitorio devengado y total a la fecha", () => {
    const debt = computeInstallmentDebt(installment(), 10, "2026-08-20");
    expect(debt).toMatchObject({
      daysOverdue: 10,
      capitalPending: 50_000_000n,
      lateFeeUnpaid: 0n,
      lateFeeAccrued: 500_000n,
      lateFeeDue: 500_000n,
      totalDue: 50_500_000n,
    });
  });

  it("suma los punitorios impagos de días anteriores", () => {
    const debt = computeInstallmentDebt(
      installment({ lateFeeUnpaid: 200_000n, interestFromDate: "2026-08-20" }),
      10,
      "2026-08-30",
    );
    expect(debt.lateFeeAccrued).toBe(500_000n);
    expect(debt.lateFeeDue).toBe(700_000n);
    expect(debt.totalDue).toBe(50_700_000n);
  });

  it("el contrato lista solo las cuotas con deuda, más viejas primero, y sus totales", () => {
    const sep = installment({
      id: "i-sep",
      periodMonth: "2026-09-01",
      dueDate: "2026-09-10",
      interestFromDate: "2026-09-10",
      lines: [line("rent-sep", 1, "rent", 50_000_000n)],
    });
    const paidJul = installment({
      id: "i-jul",
      periodMonth: "2026-07-01",
      dueDate: "2026-07-10",
      interestFromDate: "2026-07-10",
      lines: [line("rent-jul", 1, "rent", 50_000_000n, 50_000_000n)],
    });
    const debt = computeContractDebt([sep, installment(), paidJul], 10, "2026-09-15");
    expect(debt.installments.map((i) => i.installmentId)).toEqual(["i-aug", "i-sep"]);
    expect(debt.capitalPending).toBe(100_000_000n);
    expect(debt.lateFeeDue).toBe(
      (50_000_000n * 10n * 36n) / 10_000n + (50_000_000n * 10n * 5n) / 10_000n,
    );
    expect(debt.totalDue).toBe(debt.capitalPending + debt.lateFeeDue);
  });

  it("más viejas primero se ordena por período y, a igual período, por id", () => {
    const sorted = sortInstallmentsOldestFirst([
      { id: "b", periodMonth: "2026-09-01" },
      { id: "z", periodMonth: "2026-08-01" },
      { id: "a", periodMonth: "2026-08-01" },
    ]);
    expect(sorted.map((i) => i.id)).toEqual(["a", "z", "b"]);
  });

  it("lo cobrado de una línea no puede superar su monto", () => {
    expect(() =>
      computeInstallmentDebt(
        installment({ lines: [line("rent", 1, "rent", 100n, 101n)] }),
        10,
        "2026-08-20",
      ),
    ).toThrow(RangeError);
  });
});

describe("descuentos: reducen el alquiler", () => {
  it("el descuento se resta del alquiler y los montos efectivos suman el total de la cuota", () => {
    const lines = [
      line("rent", 1, "rent", 50_000_000n),
      line("exp", 2, "expenses", 1_000_000n),
      line("disc", 3, "discount", -2_000_000n),
    ];
    const effective = effectiveLineAmounts(lines);
    expect(effective.get("rent")).toBe(48_000_000n);
    expect(effective.get("exp")).toBe(1_000_000n);
    expect(effective.get("disc")).toBe(0n);
    expect([...effective.values()].reduce((s, v) => s + v, 0n)).toBe(49_000_000n);
  });

  it("un descuento mayor que el alquiler sigue por las líneas siguientes", () => {
    const effective = effectiveLineAmounts([
      line("rent", 1, "rent", 1_000n),
      line("exp", 2, "expenses", 3_000n),
      line("disc", 3, "discount", -1_500n),
    ]);
    expect(effective.get("rent")).toBe(0n);
    expect(effective.get("exp")).toBe(2_500n);
  });

  it("un descuento que deja el total negativo o con signo equivocado es un error", () => {
    expect(() =>
      effectiveLineAmounts([line("rent", 1, "rent", 100n), line("disc", 2, "discount", -101n)]),
    ).toThrow(RangeError);
    expect(() => effectiveLineAmounts([line("disc", 1, "discount", 100n)])).toThrow(RangeError);
    expect(() => effectiveLineAmounts([line("rent", 1, "rent", -100n)])).toThrow(RangeError);
  });

  it("cobrar el neto cancela la cuota y la imputación al alquiler es la neta", () => {
    const result = allocate({
      amount: 49_000_000n,
      lateFeeDailyBp: 0,
      installments: [
        installment({
          lines: [
            line("rent", 1, "rent", 50_000_000n),
            line("exp", 2, "expenses", 1_000_000n),
            line("disc", 3, "discount", -2_000_000n),
          ],
        }),
      ],
    });
    expect(result.allocations.map((a) => [a.installmentLineId, a.amount])).toEqual([
      ["rent", 48_000_000n],
      ["exp", 1_000_000n],
    ]);
    expect(result.installments[0]).toMatchObject({
      paidAmountAfter: 49_000_000n,
      statusAfter: "paid",
    });
  });
});

describe("allocatePayment", () => {
  it("pago exacto de una cuota en término: cuota paid, sin punitorios", () => {
    const result = allocate({
      amount: 50_000_000n,
      receivedOn: "2026-08-10",
      today: "2026-08-10",
    });
    expect(result.lateFeeAmount).toBe(0n);
    expect(result.principalAmount).toBe(50_000_000n);
    expect(result.installments[0]?.statusAfter).toBe("paid");
  });

  it("pago parcial en término imputa por posición: alquiler antes que expensas, servicios y cargos", () => {
    const lines = [
      line("charge", 4, "charge", 300n),
      line("util", 3, "utilities", 200n),
      line("exp", 2, "expenses", 100n),
      line("rent", 1, "rent", 1_000n),
    ];
    const first = allocate({
      amount: 1_050n,
      receivedOn: "2026-08-10",
      today: "2026-08-10",
      installments: [installment({ lines })],
    });
    expect(first.allocations.map((a) => [a.installmentLineId, a.amount])).toEqual([
      ["rent", 1_000n],
      ["exp", 50n],
    ]);
    expect(first.installments[0]?.statusAfter).toBe("partial");
  });

  it("varias cuotas: las más viejas primero aunque lleguen en otro orden, una imputación por cuota y línea", () => {
    const jul = installment({
      id: "i-jul",
      periodMonth: "2026-07-01",
      dueDate: "2026-07-10",
      interestFromDate: "2026-07-10",
      lines: [line("rent-jul", 1, "rent", 1_000n)],
    });
    const aug = installment({
      id: "i-aug",
      lines: [line("rent-aug", 1, "rent", 1_000n), line("exp-aug", 2, "expenses", 500n)],
    });
    const result = allocate({
      amount: 1_700n,
      lateFeeDailyBp: 0,
      receivedOn: "2026-08-12",
      today: "2026-08-12",
      installments: [aug, jul],
    });
    expect(result.allocations.map((a) => [a.installmentId, a.installmentLineId, a.amount])).toEqual(
      [
        ["i-jul", "rent-jul", 1_000n],
        ["i-aug", "rent-aug", 700n],
      ],
    );
    expect(result.installments.map((i) => [i.installmentId, i.statusAfter])).toEqual([
      ["i-jul", "paid"],
      ["i-aug", "partial"],
    ]);
  });

  it("el punitorio de cada cuota va antes que su capital, y la cuota vieja antes que la nueva", () => {
    const jul = installment({
      id: "i-jul",
      periodMonth: "2026-07-01",
      dueDate: "2026-07-10",
      interestFromDate: "2026-07-10",
      lines: [line("rent-jul", 1, "rent", 10_000_000n)],
    });
    const result = allocate({
      amount: 10_500_000n,
      receivedOn: "2026-07-20",
      today: "2026-07-20",
      installments: [jul, installment()],
    });
    // Julio: 10.000.000 × 10 bp × 10 días = 100.000 de punitorio. Agosto no venció.
    expect(result.allocations.map((a) => [a.installmentId, a.kind, a.amount])).toEqual([
      ["i-jul", "late_fee", 100_000n],
      ["i-jul", "line", 10_000_000n],
      ["i-aug", "line", 400_000n],
    ]);
  });

  it("Σ de las imputaciones = monto del cobro, y capital + punitorios = monto", () => {
    const result = allocate({
      amount: 12_345_678n,
      installments: [
        installment(),
        installment({
          id: "i-jul",
          periodMonth: "2026-07-01",
          dueDate: "2026-07-10",
          interestFromDate: "2026-07-10",
        }),
      ],
    });
    expect(result.allocations.reduce((s, a) => s + a.amount, 0n)).toBe(12_345_678n);
    expect(result.principalAmount + result.lateFeeAmount).toBe(12_345_678n);
    expect(result.allocations.every((a) => a.amount > 0n)).toBe(true);
  });

  it("cobro mayor que la deuda → PAYMENT_EXCEEDS_DEBT; exactamente la deuda se acepta", () => {
    // Deuda a 2026-08-20: 50.000.000 + 500.000 de punitorio.
    expect(code(() => allocate({ amount: 50_500_001n }))).toBe("PAYMENT_EXCEEDS_DEBT");
    const exact = allocate({ amount: 50_500_000n });
    expect(exact.installments[0]?.statusAfter).toBe("paid");
    expect(exact.totalDebtBefore).toBe(50_500_000n);
  });

  it("contrato sin deuda → NOTHING_TO_ALLOCATE", () => {
    expect(
      code(() =>
        allocate({
          installments: [installment({ lines: [line("rent", 1, "rent", 100n, 100n)] })],
        }),
      ),
    ).toBe("NOTHING_TO_ALLOCATE");
    expect(code(() => allocate({ installments: [] }))).toBe("NOTHING_TO_ALLOCATE");
  });

  it("caja de otra moneda → CURRENCY_MISMATCH", () => {
    expect(code(() => allocate({ currency: "USD", cashAccountCurrency: "ARS" }))).toBe(
      "CURRENCY_MISMATCH",
    );
    expect(code(() => allocate({ currency: "ARS", cashAccountCurrency: "USD" }))).toBe(
      "CURRENCY_MISMATCH",
    );
  });

  it("fecha futura, a más de 62 días sin permiso o anterior al último cobro → BACKDATE_NOT_ALLOWED", () => {
    expect(code(() => allocate({ receivedOn: "2026-08-21" }))).toBe("BACKDATE_NOT_ALLOWED");
    // 62 días atrás se acepta; 63, solo con permiso.
    const old = (receivedOn: string, extra: Partial<AllocatePaymentInput> = {}) =>
      allocate({ receivedOn, today: "2026-10-31", lateFeeDailyBp: 0, ...extra });
    expect(old("2026-08-30").principalAmount).toBe(1_000n);
    expect(code(() => old("2026-08-29"))).toBe("BACKDATE_NOT_ALLOWED");
    expect(old("2026-08-29", { canBackdateBeyondLimit: true }).principalAmount).toBe(1_000n);
    expect(
      code(() =>
        allocate({
          receivedOn: "2026-08-19",
          installments: [
            installment({
              lines: [line("rent", 1, "rent", 50_000_000n, 1_000n)],
              lastPaymentOn: "2026-08-20",
            }),
          ],
        }),
      ),
    ).toBe("BACKDATE_NOT_ALLOWED");
  });

  it("el último cobro de una cuota ya saldada no frena un cobro de otra cuota", () => {
    const paid = installment({
      id: "i-jul",
      periodMonth: "2026-07-01",
      lines: [line("rent-jul", 1, "rent", 100n, 100n)],
      lastPaymentOn: "2026-08-25",
    });
    const result = allocate({ installments: [paid, installment()], lateFeeDailyBp: 0 });
    expect(result.allocations).toHaveLength(1);
  });

  it("un monto no positivo o fuera del tope es un error de programación (RangeError)", () => {
    expect(() => allocate({ amount: 0n })).toThrow(RangeError);
    expect(() => allocate({ amount: -5n })).toThrow(RangeError);
    expect(() => allocate({ amount: 9_000_000_000_000_001n })).toThrow(RangeError);
  });

  it("es determinista y no modifica sus entradas", () => {
    const installments = [installment()];
    const snapshot = JSON.stringify(installments, (_k, v: unknown) =>
      typeof v === "bigint" ? v.toString() : v,
    );
    const first = allocate({ amount: 20_000_000n, installments });
    const second = allocate({ amount: 20_000_000n, installments });
    expect(first).toEqual(second);
    expect(
      JSON.stringify(installments, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v)),
    ).toBe(snapshot);
  });

  it("un pago adelantado antes del vencimiento no mueve interestFromDate hacia atrás", () => {
    const result = allocate({
      amount: 1_000n,
      receivedOn: "2026-08-05",
      today: "2026-08-05",
    });
    expect(result.installments[0]?.interestFromDateAfter).toBe("2026-08-10");
  });
});

describe("computeOwnerShares", () => {
  it("varios propietarios: reparto con splitByShares por línea y honorarios por propietario (CO-04b)", () => {
    // Alquiler 33.333.333; A 60 % y B 40 %, honorarios 600 bp.
    const shares = computeOwnerShares({
      allocations: [{ kind: "line", lineKind: "rent", amount: 33_333_333n }],
      owners: [
        { personId: B, shareBp: 4_000 },
        { personId: A, shareBp: 6_000 },
      ],
      lateFeeDestination: "agency",
      feeBp: 600,
      feeBase: "rent",
    });
    expect(shares.owners.map((o) => [o.personId, o.grossAmount, o.feeAmount, o.netAmount])).toEqual(
      [
        [A, 19_999_999n, 1_200_000n, 18_799_999n],
        [B, 13_333_334n, 800_000n, 12_533_334n],
      ],
    );
    expect(shares.owners.reduce((s, o) => s + o.grossAmount, 0n)).toBe(33_333_333n);
  });

  it("el reparto es línea por línea, no sobre el total", () => {
    const owners = [
      { personId: A, shareBp: 3_333 },
      { personId: B, shareBp: 6_667 },
    ];
    const common = {
      owners,
      lateFeeDestination: "agency" as const,
      feeBp: 0,
      feeBase: "rent" as const,
    };
    const perLine = computeOwnerShares({
      allocations: [
        { kind: "line", lineKind: "rent", amount: 1n },
        { kind: "line", lineKind: "expenses", amount: 1n },
      ],
      ...common,
    });
    const asTotal = computeOwnerShares({
      allocations: [{ kind: "line", lineKind: "rent", amount: 2n }],
      ...common,
    });
    expect(perLine.owners.map((o) => o.grossAmount)).toEqual([0n, 2n]);
    expect(asTotal.owners.map((o) => o.grossAmount)).toEqual([0n, 2n]);
    expect(perLine.owners.reduce((s, o) => s + o.grossAmount, 0n)).toBe(2n);
  });

  it("base de honorarios: rent solo cuenta el alquiler; owner_collected cuenta todas las líneas; nunca punitorios", () => {
    const allocations = [
      { kind: "late_fee" as const, lineKind: null, amount: 100_000n },
      { kind: "line" as const, lineKind: "rent" as const, amount: 1_000_000n },
      { kind: "line" as const, lineKind: "expenses" as const, amount: 500_000n },
      { kind: "line" as const, lineKind: "utilities" as const, amount: 200_000n },
    ];
    const common = {
      allocations,
      owners: [{ personId: A, shareBp: 10_000 }],
      lateFeeDestination: "owner" as const,
      feeBp: 1_000,
    };
    const rentOnly = computeOwnerShares({ ...common, feeBase: "rent" });
    const all = computeOwnerShares({ ...common, feeBase: "owner_collected" });
    expect(rentOnly.owners[0]).toMatchObject({ baseAmount: 1_000_000n, feeAmount: 100_000n });
    expect(all.owners[0]).toMatchObject({ baseAmount: 1_700_000n, feeAmount: 170_000n });
    // Con destino al propietario, el punitorio suma al neto pero no a la base.
    expect(all.owners[0]?.lateFeeAmount).toBe(100_000n);
    expect(all.owners[0]?.netAmount).toBe(1_700_000n + 100_000n - 170_000n);
  });

  it("el punitorio del propietario se reparte una sola vez sobre el total", () => {
    const shares = computeOwnerShares({
      allocations: [
        { kind: "late_fee", lineKind: null, amount: 1n },
        { kind: "late_fee", lineKind: null, amount: 1n },
      ],
      owners: [
        { personId: A, shareBp: 5_000 },
        { personId: B, shareBp: 5_000 },
      ],
      lateFeeDestination: "owner",
      feeBp: 0,
      feeBase: "rent",
    });
    expect(shares.owners.map((o) => o.lateFeeAmount)).toEqual([1n, 1n]);
    expect(shares.agencyLateFeeAmount).toBe(0n);
  });

  it("rechaza porcentajes que no suman 10.000, acumulados ajenos y líneas sin tipo", () => {
    const base = {
      allocations: [{ kind: "line" as const, lineKind: "rent" as const, amount: 100n }],
      lateFeeDestination: "agency" as const,
      feeBp: 0,
      feeBase: "rent" as const,
    };
    expect(() =>
      computeOwnerShares({ ...base, owners: [{ personId: A, shareBp: 9_999 }] }),
    ).toThrow(RangeError);
    expect(() =>
      computeOwnerShares({
        ...base,
        owners: [{ personId: A, shareBp: 10_000 }],
        previous: [{ personId: B, baseCollected: 0n, feeWithheld: 0n }],
      }),
    ).toThrow(RangeError);
    expect(() =>
      computeOwnerShares({
        ...base,
        owners: [{ personId: A, shareBp: 10_000 }],
        allocations: [{ kind: "line", lineKind: null, amount: 100n }],
      }),
    ).toThrow(RangeError);
  });
});

describe("checkPaymentCashAccount", () => {
  const box = { currency: "ARS", kind: "bank", custody: "third_party" } as const;

  it("caja válida: misma moneda, custodia de terceros", () => {
    expect(
      checkPaymentCashAccount({
        contractCurrency: "ARS",
        cashAccount: box,
        method: "bank_transfer",
      }),
    ).toBeNull();
  });

  it("otra moneda → CURRENCY_MISMATCH (antes que la custodia, como L17)", () => {
    expect(
      checkPaymentCashAccount({
        contractCurrency: "USD",
        cashAccount: { ...box, custody: "own" },
        method: "bank_transfer",
      }),
    ).toBe("CURRENCY_MISMATCH");
  });

  it("caja de custodia propia → CASH_ACCOUNT_CUSTODY_INVALID", () => {
    expect(
      checkPaymentCashAccount({
        contractCurrency: "ARS",
        cashAccount: { ...box, custody: "own" },
        method: "bank_transfer",
      }),
    ).toBe("CASH_ACCOUNT_CUSTODY_INVALID");
  });

  it("un cobro en efectivo exige una caja de efectivo (L17-22)", () => {
    expect(
      checkPaymentCashAccount({ contractCurrency: "ARS", cashAccount: box, method: "cash" }),
    ).toBe("CASH_METHOD_REQUIRES_CASH_BOX");
    expect(
      checkPaymentCashAccount({
        contractCurrency: "ARS",
        cashAccount: { ...box, kind: "cash" },
        method: "cash",
      }),
    ).toBeNull();
  });
});
