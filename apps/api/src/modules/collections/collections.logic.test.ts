import {
  allocatePayment,
  type AllocatableInstallment,
  type AllocationItem,
} from "@smartprop/shared";
import { describe, expect, it } from "vitest";
import {
  buildPaymentPosting,
  creditedByOwner,
  ownerFeeBase,
  planInstallmentGross,
  planPaymentShares,
  reconstructInstallmentPaid,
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

describe("planInstallmentGross y planPaymentShares: D48 O-43 (varios propietarios)", () => {
  const A = "00000000-0000-4000-8000-0000000000b1";
  const B = "00000000-0000-4000-8000-0000000000b2";
  const C = "00000000-0000-4000-8000-0000000000b3";
  const vec = (m: ReadonlyMap<string, bigint>, ids: readonly string[]) =>
    ids.map((id) => m.get(id) ?? 0n);

  /** Una cuota de una sola linea: paga `payments` en orden y devuelve los brutos de cada cobro. */
  function run(
    shares: readonly number[],
    total: bigint,
    payments: readonly bigint[],
  ): { ids: string[]; credited: bigint[]; grosses: bigint[][] } {
    const ids = [A, B, C].slice(0, shares.length);
    const owners = ids.map((personId, i) => ({ personId, shareBp: shares[i] as number }));
    const credited = creditedByOwner([total], owners);
    const paid = new Map<string, bigint>(ids.map((id) => [id, 0n]));
    let capital = 0n;
    const grosses: bigint[][] = [];
    for (const amount of payments) {
      const gross = planInstallmentGross(
        owners,
        { installmentId: "i1", credited, paid, capitalBefore: capital },
        amount,
      );
      for (const [id, g] of gross) paid.set(id, (paid.get(id) ?? 0n) + g);
      capital += amount;
      grosses.push(vec(gross, ids));
    }
    return { ids, credited: vec(credited, ids), grosses };
  }

  it("H1: cuota de 3 al 91,52 % / 8,48 % con tres cobros de 1 centavo: brutos vigentes [2, 1], sin cierre omitido", () => {
    const { credited, grosses } = run([9_152, 848], 3n, [1n, 1n, 1n]);
    expect(credited).toEqual([2n, 1n]);
    const total = [0, 1].map((k) => grosses.reduce((s, g) => s + (g[k] as bigint), 0n));
    expect(total).toEqual([2n, 1n]);
    expect(grosses.every((g) => g.every((v) => v >= 0n))).toBe(true);
  });

  it("H2: cobrar 5, cobrar 5, revertir el primero y cobrar 5 de una cuota de 10 al 33,33 % / 66,67 %: brutos vigentes [3, 7]", () => {
    const owners = [
      { personId: A, shareBp: 3_333 },
      { personId: B, shareBp: 6_667 },
    ];
    const credited = creditedByOwner([10n], owners);
    const first = run([3_333, 6_667], 10n, [5n, 5n]);
    // El segundo cobro quedo guardado con su ajuste de cierre.
    const second = first.grosses[1] as bigint[];
    expect(second).toEqual([2n, 3n]);
    const states = reconstructInstallmentPaid(owners, new Map([["i1", credited]]), [
      {
        paymentId: "p2",
        gross: new Map([
          [A, second[0] as bigint],
          [B, second[1] as bigint],
        ]),
        installments: [{ installmentId: "i1", periodMonth: "2026-06-01", capital: 5n }],
      },
    ]);
    const state = states.get("i1");
    expect(state?.capital).toBe(5n);
    const third = planInstallmentGross(
      owners,
      { installmentId: "i1", credited, paid: state?.paid ?? new Map(), capitalBefore: 5n },
      5n,
    );
    expect(vec(third, [A, B])).toEqual([1n, 4n]);
    expect((second[0] as bigint) + (third.get(A) ?? 0n)).toBe(3n);
    expect((second[1] as bigint) + (third.get(B) ?? 0n)).toBe(7n);
  });

  it("propiedad: en secuencias aleatorias de cobros parciales cada bruto es >= 0, nunca supera lo acreditado y al cancelar cierra exacto", () => {
    let seed = 12_345;
    const next = (max: number): number => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed % max;
    };
    for (let round = 0; round < 400; round += 1) {
      const two = next(2) === 0;
      const shares = two ? [1 + next(9_998), 0] : [1 + next(4_000), 1 + next(4_000), 0];
      shares[shares.length - 1] = 10_000 - shares.slice(0, -1).reduce((a, b) => a + b, 0);
      if (shares.some((s) => s < 1)) continue;
      const total = BigInt(1 + next(40));
      const payments: bigint[] = [];
      let left = total;
      while (left > 0n) {
        const part = BigInt(1 + next(Number(left)));
        payments.push(part);
        left -= part;
      }
      const { credited, grosses } = run(shares, total, payments);
      const sums = credited.map(() => 0n);
      for (const g of grosses) {
        g.forEach((v, k) => {
          expect(v).toBeGreaterThanOrEqual(0n);
          sums[k] = (sums[k] as bigint) + v;
          expect(sums[k] as bigint).toBeLessThanOrEqual(credited[k] as bigint);
        });
      }
      expect(sums).toEqual(credited);
      grosses.forEach((g, index) =>
        expect(g.reduce((a, b) => a + b, 0n)).toBe(payments[index] as bigint),
      );
    }
  });

  it("cuota con descuento y tres cobros por la API de reparto: lo repartido es exactamente lo acreditado por el asiento A", () => {
    const owners = [
      { personId: GARCIA, shareBp: 6_667 },
      { personId: LOPEZ, shareBp: 3_333 },
    ];
    // Alquiler 1.000.005 con un descuento de 100.003: total 1.000.002.
    const lines = [1_000_005n, 100_000n, -100_003n];
    const credited = creditedByOwner(lines, owners);
    const installment = (paidRent: bigint, paidExp: bigint): AllocatableInstallment => ({
      id: "i1",
      periodMonth: "2026-08-01",
      dueDate: "2026-08-10",
      interestFromDate: "2026-08-10",
      lateFeeUnpaid: 0n,
      lastPaymentOn: null,
      lines: [
        { id: "rent", position: 1, kind: "rent", amount: 1_000_005n, paidAmount: paidRent },
        { id: "exp", position: 2, kind: "expenses", amount: 100_000n, paidAmount: paidExp },
        { id: "disc", position: 3, kind: "discount", amount: -100_003n, paidAmount: 0n },
      ],
    });
    const gross = new Map<string, bigint>();
    const paid = new Map<string, bigint>([
      [GARCIA, 0n],
      [LOPEZ, 0n],
    ]);
    let paidRent = 0n;
    let paidExp = 0n;
    let capital = 0n;
    for (const amount of [123_457n, 300_001n, 576_544n]) {
      const result = allocatePayment({
        amount,
        receivedOn: "2026-08-10",
        today: "2026-08-10",
        currency: "ARS",
        cashAccountCurrency: "ARS",
        lateFeeDailyBp: 0,
        installments: [installment(paidRent, paidExp)],
      });
      const plan = planPaymentShares({
        allocations: result.allocations,
        owners,
        lateFeeDestination: "agency",
        feeBp: 0,
        feeBase: "rent",
        priorLineAllocations: [],
        feesWithheld: new Map(),
        installments: [{ installmentId: "i1", credited, paid, capitalBefore: capital }],
      });
      for (const share of plan.owners) {
        gross.set(share.personId, (gross.get(share.personId) ?? 0n) + share.grossAmount);
        paid.set(share.personId, (paid.get(share.personId) ?? 0n) + share.grossAmount);
      }
      for (const a of result.allocations.filter((x) => x.kind === "line")) {
        capital += a.amount;
        if (a.installmentLineId === "rent") paidRent += a.amount;
        else paidExp += a.amount;
      }
    }
    expect(gross.get(GARCIA)).toBe(credited.get(GARCIA));
    expect(gross.get(LOPEZ)).toBe(credited.get(LOPEZ));
    expect([...gross.values()].reduce((a, b) => a + b, 0n)).toBe(1_000_002n);
  });

  it("con honorarios altos y un cobro de 1 centavo la suma de brutos es el capital y ningun neto es negativo (traspaso de centavos entre propietarios)", () => {
    // Cuota de 100 entre tres propietarios; un cobro de 1 centavo cuyo objetivo cae en el primero pero cuya base de honorarios
    // (partes por linea) cae en el tercero, con 100 % de honorarios para que el centavo ya sea todo honorario.
    const owners = [
      { personId: A, shareBp: 6_070 },
      { personId: B, shareBp: 2_016 },
      { personId: C, shareBp: 1_914 },
    ];
    const credited = creditedByOwner([100n], owners);
    const paid = new Map([
      [A, 0n],
      [B, 0n],
      [C, 0n],
    ]);
    const plan = planPaymentShares({
      allocations: [
        {
          installmentId: "i1",
          periodMonth: "2026-08-01",
          installmentLineId: "l1",
          lineKind: "rent",
          kind: "line",
          amount: 1n,
        },
      ],
      owners,
      lateFeeDestination: "agency",
      feeBp: 1_500,
      feeBase: "rent",
      priorLineAllocations: [],
      feesWithheld: new Map(),
      installments: [{ installmentId: "i1", credited, paid, capitalBefore: 0n }],
    });
    expect(plan.owners.reduce((s, o) => s + o.grossAmount, 0n)).toBe(1n);
    expect(plan.owners.every((o) => o.netAmount >= 0n)).toBe(true);
  });

  it("reconstructInstallmentPaid: un cobro de dos cuotas reparte la primera contra su estado y la ultima lleva el resto guardado", () => {
    const owners = [
      { personId: A, shareBp: 5_000 },
      { personId: B, shareBp: 5_000 },
    ];
    const credits = new Map([
      ["i1", creditedByOwner([3n], owners)],
      ["i2", creditedByOwner([10n], owners)],
    ]);
    const states = reconstructInstallmentPaid(owners, credits, [
      {
        paymentId: "p1",
        gross: new Map([
          [A, 3n],
          [B, 3n],
        ]),
        installments: [
          { installmentId: "i2", periodMonth: "2026-07-01", capital: 3n },
          { installmentId: "i1", periodMonth: "2026-06-01", capital: 3n },
        ],
      },
    ]);
    const i1 = states.get("i1");
    const i2 = states.get("i2");
    expect(i1?.capital).toBe(3n);
    expect([...(i1?.paid.values() ?? [])].reduce((a, b) => a + b, 0n)).toBe(3n);
    expect(i2?.capital).toBe(3n);
    expect([...(i2?.paid.values() ?? [])].reduce((a, b) => a + b, 0n)).toBe(3n);
    // Por propietario, la suma entre cuotas es lo guardado.
    expect((i1?.paid.get(A) ?? 0n) + (i2?.paid.get(A) ?? 0n)).toBe(3n);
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
