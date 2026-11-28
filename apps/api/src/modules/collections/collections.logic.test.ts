import {
  allocatePayment,
  splitInstallmentByOwners,
  type AllocatableInstallment,
  type AllocationItem,
} from "@smartprop/shared";
import { describe, expect, it } from "vitest";
import {
  buildPaymentPosting,
  closingAdjustments,
  ownerFeeBase,
  planPaymentShares,
  replayInstallment,
  type PostingLine,
} from "./collections.logic.js";

const GARCIA = "00000000-0000-4000-8000-0000000000a1";
const LOPEZ = "00000000-0000-4000-8000-0000000000a2";
const CASH = { code: "1.2", cashAccountId: "00000000-0000-4000-8000-0000000000c1" } as const;
const CONTRACT = "00000000-0000-4000-8000-0000000000d1";

const line = (amount: bigint, kind: "rent" | "expenses" = "rent") => ({ amount, lineKind: kind });

const sum = (lines: readonly PostingLine[], direction: "debit" | "credit"): bigint =>
  lines.filter((l) => l.direction === direction).reduce((total, l) => total + l.amount, 0n);

const at = (lines: readonly PostingLine[], code: string, direction: "debit" | "credit") =>
  lines.filter((l) => l.account.code === code && l.direction === direction).map((l) => l.amount);

describe("ownerFeeBase", () => {
  const owners = [
    { personId: GARCIA, shareBp: 7_000 },
    { personId: LOPEZ, shareBp: 3_000 },
  ];

  it("con base `rent` solo cuentan las lineas de alquiler y se reparten una por una", () => {
    const base = ownerFeeBase([line(1_001n), line(500n, "expenses")], owners, "rent");
    expect(base.get(GARCIA)).toBe(700n); // floor(1.001 * 7000 / 10000) = 700
    expect(base.get(LOPEZ)).toBe(301n);
  });

  it("con base `owner_collected` cuentan todas las lineas", () => {
    const base = ownerFeeBase([line(1_000n), line(500n, "expenses")], owners, "owner_collected");
    expect(base.get(GARCIA)).toBe(1_050n);
    expect(base.get(LOPEZ)).toBe(450n);
  });
});

describe("planPaymentShares: un solo propietario (CO-03)", () => {
  const owners = [{ personId: GARCIA, shareBp: 10_000 }];
  const common = {
    owners,
    lateFeeDestination: "agency" as const,
    feeBp: 600,
    feeBase: "rent" as const,
    cancelled: [],
  };
  const alloc = (lateFee: bigint, capital: bigint): AllocationItem[] => [
    {
      installmentId: "i1",
      periodMonth: "2026-08-01",
      installmentLineId: "l1",
      lineKind: "rent",
      kind: "line",
      amount: capital,
    },
    ...(lateFee > 0n
      ? [
          {
            installmentId: "i1",
            periodMonth: "2026-08-01",
            installmentLineId: null,
            lineKind: null,
            kind: "late_fee" as const,
            amount: lateFee,
          },
        ]
      : []),
  ];

  it("cobro 1: honorarios 1.170.000, neto 18.330.000 y el punitorio a la inmobiliaria", () => {
    const plan = planPaymentShares({
      ...common,
      allocations: alloc(500_000n, 19_500_000n),
      priorLineAllocations: [],
      feesWithheld: new Map(),
    });
    expect(plan.agencyLateFeeAmount).toBe(500_000n);
    expect(plan.owners).toEqual([
      expect.objectContaining({
        grossAmount: 19_500_000n,
        feeAmount: 1_170_000n,
        netAmount: 18_330_000n,
      }),
    ]);
  });

  it("cobro 2 acumula con lo anterior: honorarios 1.830.000 (3.000.000 en total) y neto 28.670.000", () => {
    const plan = planPaymentShares({
      ...common,
      allocations: alloc(305_000n, 30_500_000n),
      priorLineAllocations: [line(19_500_000n)],
      feesWithheld: new Map([[GARCIA, 1_170_000n]]),
    });
    expect(plan.owners[0]).toEqual(
      expect.objectContaining({ feeAmount: 1_830_000n, netAmount: 28_670_000n }),
    );
  });

  it("CO-03c: con el punitorio al propietario el neto del cobro 1 es 18.830.000, sin honorarios sobre el punitorio", () => {
    const plan = planPaymentShares({
      ...common,
      lateFeeDestination: "owner",
      allocations: alloc(500_000n, 19_500_000n),
      priorLineAllocations: [],
      feesWithheld: new Map(),
    });
    expect(plan.agencyLateFeeAmount).toBe(0n);
    expect(plan.owners[0]).toEqual(
      expect.objectContaining({
        lateFeeAmount: 500_000n,
        feeAmount: 1_170_000n,
        netAmount: 18_830_000n,
      }),
    );
  });

  it("honorarios ya retenidos de mas (cobro del medio revertido): se acotan y este cobro retiene 0", () => {
    // Base acumulada 2 al 25 % -> redondeo(0,5) = 1 (mitad hacia arriba); lo retenido (5) supera ese techo.
    const plan = planPaymentShares({
      ...common,
      feeBp: 2_500,
      allocations: alloc(0n, 2n),
      priorLineAllocations: [],
      feesWithheld: new Map([[GARCIA, 5n]]),
    });
    expect(plan.owners[0]?.feeAmount).toBe(0n);
  });
});

describe("closingAdjustments y planPaymentShares: D48 O-43 (varios propietarios con descuento)", () => {
  const owners = [
    { personId: GARCIA, shareBp: 6_667 },
    { personId: LOPEZ, shareBp: 3_333 },
  ];
  // Alquiler 1.000.005 con un descuento de 100.003: total 1.000.002.
  const lines = [1_000_005n, 100_000n, -100_003n];
  const credited = new Map(
    splitInstallmentByOwners(
      lines.map((amount) => ({ amount })),
      owners,
    ).map((c) => [c.personId, c.amount]),
  );

  const installment = (paid: bigint[]): AllocatableInstallment => ({
    id: "i1",
    periodMonth: "2026-08-01",
    dueDate: "2026-08-10",
    interestFromDate: "2026-08-10",
    lateFeeUnpaid: 0n,
    lastPaymentOn: null,
    lines: [
      { id: "rent", position: 1, kind: "rent", amount: 1_000_005n, paidAmount: paid[0] ?? 0n },
      { id: "exp", position: 2, kind: "expenses", amount: 100_000n, paidAmount: paid[1] ?? 0n },
      { id: "disc", position: 3, kind: "discount", amount: -100_003n, paidAmount: 0n },
    ],
  });

  it("la suma de los brutos de todos los cobros de la cuota es exactamente lo acreditado por el asiento A", () => {
    const grossByOwner = new Map<string, bigint>();
    const prior: bigint[] = [];
    let paidRent = 0n;
    let paidExp = 0n;
    for (const amount of [123_457n, 300_001n, 576_544n]) {
      const result = allocatePayment({
        amount,
        receivedOn: "2026-08-10",
        today: "2026-08-10",
        currency: "ARS",
        cashAccountCurrency: "ARS",
        lateFeeDailyBp: 0,
        installments: [installment([paidRent, paidExp])],
      });
      const lineAllocs = result.allocations.filter((a) => a.kind === "line");
      const cancelsNow = result.installments[0]?.statusAfter === "paid";
      const plan = planPaymentShares({
        allocations: result.allocations,
        owners,
        lateFeeDestination: "agency",
        feeBp: 0,
        feeBase: "rent",
        priorLineAllocations: [],
        feesWithheld: new Map(),
        cancelled: cancelsNow
          ? [
              {
                lineAmounts: lines,
                priorAllocations: prior,
                thisAllocations: lineAllocs.map((a) => a.amount),
              },
            ]
          : [],
      });
      expect(plan.closingSkipped).toBe(false);
      for (const share of plan.owners) {
        grossByOwner.set(
          share.personId,
          (grossByOwner.get(share.personId) ?? 0n) + share.grossAmount,
        );
      }
      prior.push(...lineAllocs.map((a) => a.amount));
      for (const a of lineAllocs) {
        if (a.installmentLineId === "rent") paidRent += a.amount;
        else paidExp += a.amount;
      }
    }
    expect(grossByOwner.get(GARCIA)).toBe(credited.get(GARCIA));
    expect(grossByOwner.get(LOPEZ)).toBe(credited.get(LOPEZ));
    expect([...grossByOwner.values()].reduce((a, b) => a + b, 0n)).toBe(1_000_002n);
  });

  it("los ajustes de cierre suman cero", () => {
    const adjustments = closingAdjustments(owners, [
      { lineAmounts: lines, priorAllocations: [400_001n], thisAllocations: [600_001n] },
    ]);
    expect([...adjustments.values()].reduce((a, b) => a + b, 0n)).toBe(0n);
  });

  it("con un solo propietario no hay ajuste", () => {
    const adjustments = closingAdjustments(
      [{ personId: GARCIA, shareBp: 10_000 }],
      [{ lineAmounts: lines, priorAllocations: [400_001n], thisAllocations: [600_001n] }],
    );
    expect(adjustments.get(GARCIA)).toBe(0n);
  });
});

describe("buildPaymentPosting: asiento B + G (CO-03, CO-05, CO-06)", () => {
  it("CO-03 cobro 1: las siete partidas de la tabla y balanceado", () => {
    const lines = buildPaymentPosting({
      cash: CASH,
      contractId: CONTRACT,
      amount: 20_000_000n,
      lateFeeAmount: 500_000n,
      agencyLateFeeAmount: 500_000n,
      owners: [
        {
          personId: GARCIA,
          grossAmount: 19_500_000n,
          netAmount: 18_330_000n,
          feeAmount: 1_170_000n,
        },
      ],
    });
    expect(lines.map((l) => [l.account.code, l.direction, l.amount])).toEqual([
      ["1.2", "debit", 20_000_000n],
      ["1.4", "debit", 500_000n],
      ["4.4", "credit", 500_000n],
      ["1.4", "credit", 20_000_000n],
      ["2.2", "debit", 19_500_000n],
      ["2.1", "credit", 18_330_000n],
      ["2.7", "credit", 1_170_000n],
    ]);
    expect(sum(lines, "debit")).toBe(40_000_000n);
    expect(sum(lines, "credit")).toBe(40_000_000n);
  });

  it("CO-03b: un cobro menor que los punitorios solo mueve caja, 1.4 y 4.4", () => {
    const lines = buildPaymentPosting({
      cash: CASH,
      contractId: CONTRACT,
      amount: 300_000n,
      lateFeeAmount: 300_000n,
      agencyLateFeeAmount: 300_000n,
      owners: [{ personId: GARCIA, grossAmount: 0n, netAmount: 0n, feeAmount: 0n }],
    });
    expect(lines.map((l) => [l.account.code, l.direction, l.amount])).toEqual([
      ["1.2", "debit", 300_000n],
      ["1.4", "debit", 300_000n],
      ["4.4", "credit", 300_000n],
      ["1.4", "credit", 300_000n],
    ]);
  });

  it("CO-03c: el punitorio del propietario va dentro de una sola partida 2.1 por propietario (O-44)", () => {
    const lines = buildPaymentPosting({
      cash: CASH,
      contractId: CONTRACT,
      amount: 20_000_000n,
      lateFeeAmount: 500_000n,
      agencyLateFeeAmount: 0n,
      owners: [
        {
          personId: GARCIA,
          grossAmount: 19_500_000n,
          netAmount: 18_830_000n,
          feeAmount: 1_170_000n,
        },
      ],
    });
    expect(at(lines, "4.4", "credit")).toEqual([]);
    expect(at(lines, "2.1", "credit")).toEqual([18_830_000n]);
    expect(sum(lines, "debit")).toBe(sum(lines, "credit"));
  });

  it("varios propietarios: un Debe 2.2 y un Haber 2.1 por cada uno y un solo Haber 2.7 con los honorarios sumados", () => {
    const lines = buildPaymentPosting({
      cash: CASH,
      contractId: CONTRACT,
      amount: 100_000n,
      lateFeeAmount: 0n,
      agencyLateFeeAmount: 0n,
      owners: [
        { personId: GARCIA, grossAmount: 70_000n, netAmount: 65_800n, feeAmount: 4_200n },
        { personId: LOPEZ, grossAmount: 30_000n, netAmount: 28_200n, feeAmount: 1_800n },
      ],
    });
    expect(at(lines, "2.2", "debit")).toEqual([70_000n, 30_000n]);
    expect(at(lines, "2.1", "credit")).toEqual([65_800n, 28_200n]);
    expect(at(lines, "2.7", "credit")).toEqual([6_000n]);
    expect(sum(lines, "debit")).toBe(sum(lines, "credit"));
  });
});

describe("replayInstallment: estado de la cuota con los cobros que quedan", () => {
  const base = {
    dueDate: "2026-08-10",
    totalAmount: 50_000_000n,
    lateFeeDailyBp: 10,
  };

  it("sin cobros vuelve a emitida, sin punitorio impago y con el interes corriendo desde el vencimiento", () => {
    expect(replayInstallment({ ...base, payments: [] })).toEqual({
      status: "issued",
      paidAmount: 0n,
      lateFeeUnpaid: 0n,
      interestFromDate: "2026-08-10",
    });
  });

  it("CO-03: revertido el cobro 2, queda el estado que dejo el cobro 1 (partial, interes desde el 2026-08-20)", () => {
    expect(
      replayInstallment({
        ...base,
        payments: [{ receivedOn: "2026-08-20", capital: 19_500_000n, lateFee: 500_000n }],
      }),
    ).toEqual({
      status: "partial",
      paidAmount: 19_500_000n,
      lateFeeUnpaid: 0n,
      interestFromDate: "2026-08-20",
    });
  });

  it("CO-03b: un cobro menor que los punitorios deja el resto impago", () => {
    expect(
      replayInstallment({
        ...base,
        payments: [{ receivedOn: "2026-08-20", capital: 0n, lateFee: 300_000n }],
      }),
    ).toEqual({
      status: "issued",
      paidAmount: 0n,
      lateFeeUnpaid: 200_000n,
      interestFromDate: "2026-08-20",
    });
  });

  it("los dos cobros del CO-03 dejan la cuota pagada", () => {
    expect(
      replayInstallment({
        ...base,
        payments: [
          { receivedOn: "2026-08-20", capital: 19_500_000n, lateFee: 500_000n },
          { receivedOn: "2026-08-30", capital: 30_500_000n, lateFee: 305_000n },
        ],
      }),
    ).toEqual({
      status: "paid",
      paidAmount: 50_000_000n,
      lateFeeUnpaid: 0n,
      interestFromDate: "2026-08-30",
    });
  });

  it("revertir un cobro del medio: el punitorio que dejo de pagarse queda impago y nunca es negativo", () => {
    const state = replayInstallment({
      ...base,
      payments: [{ receivedOn: "2026-08-30", capital: 30_500_000n, lateFee: 305_000n }],
    });
    // Saldo 50.000.000 durante 20 dias a 10 bp = 1.000.000; se pagaron 305.000.
    expect(state.lateFeeUnpaid).toBe(695_000n);
    expect(state.status).toBe("partial");
  });
});
