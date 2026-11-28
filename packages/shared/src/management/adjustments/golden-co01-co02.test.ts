import { describe, expect, it } from "vitest";
import {
  adjustmentPeriodsDue,
  checkLedgerEntries,
  computeAdjustment,
  computeAdjustmentWindow,
  installmentDueDate,
  installmentPeriodsDue,
  ledgerIdempotencyKey,
  planInstallment,
  resolveWindowLevels,
  roundHalfUp,
  splitInstallmentByOwners,
  validateLeaseTerms,
  type IndexLevelPoint,
  type LedgerEntriesIssue,
} from "../../index.js";

/**
 * Casos de oro CO-01 y CO-02 de `docs/gestion-casos-de-oro.md`: cada importe del documento, al centavo
 * (FUN-17, FUN-30). Si un número no coincide se reporta; **no se ajusta el caso para que pase**. Los valores de
 * los índices son los ilustrativos del documento.
 */

const GARCIA = "00000000-0000-4000-8000-0000000000a1";
const LOPEZ = "00000000-0000-4000-8000-0000000000b2";
const INSTALLMENT_ID = "00000000-0000-4000-8000-0000000000c3";

/** Un movimiento de un asiento: lado, cuenta (nombre del documento) e importe. */
type Row = { account: string; side: "debit" | "credit"; amount: bigint };

function totals(rows: Row[]): { debit: bigint; credit: bigint } {
  return {
    debit: rows.filter((r) => r.side === "debit").reduce((s, r) => s + r.amount, 0n),
    credit: rows.filter((r) => r.side === "credit").reduce((s, r) => s + r.amount, 0n),
  };
}

function ledgerIssues(rows: Row[]): LedgerEntriesIssue[] {
  return checkLedgerEntries(
    rows.map((r) => ({ direction: r.side, amount: r.amount, currency: "ARS" as const })),
  );
}

/** Saldo normal de cada cuenta tras los asientos (activo: debe − haber; pasivo: haber − debe). */
function balances(
  entries: Row[],
  normal: Record<string, "debit" | "credit">,
): Record<string, bigint> {
  const out: Record<string, bigint> = {};
  for (const e of entries) {
    const sign = e.side === normal[e.account] ? 1n : -1n;
    out[e.account] = (out[e.account] ?? 0n) + sign * e.amount;
  }
  return out;
}

describe("CO-01 · DNU 70/2023, IPC trimestral con desfase de 2 meses (ajustes encadenados)", () => {
  // Niveles ilustrativos del documento (base 100 en noviembre de 2025), en millonésimos.
  const ipc: IndexLevelPoint[] = [
    { valueDate: "2025-11-01", valueE6: 100_000_000n },
    { valueDate: "2025-12-01", valueE6: 102_500_000n },
    { valueDate: "2026-01-01", valueE6: 104_550_000n },
    { valueDate: "2026-02-01", valueE6: 106_118_000n },
    { valueDate: "2026-03-01", valueE6: 108_665_000n },
    { valueDate: "2026-04-01", valueE6: 110_947_000n },
    { valueDate: "2026-05-01", valueE6: 112_944_000n },
  ];
  const contract = {
    regime: "dnu70_2023" as const,
    startDate: "2026-01-01",
    endDate: "2027-12-31",
    indexType: "ipc" as const,
    adjustEveryMonths: 3,
    lateFeeDailyBp: 0,
  };
  const baseRent = 40_000_000n;

  it("el contrato es válido (DNU 70/2023 admite IPC con cualquier periodicidad)", () => {
    expect(validateLeaseTerms(contract)).toEqual([]);
  });

  it("las cuotas de enero, febrero y marzo valen 40.000.000 cada una, sin ajuste", () => {
    for (const periodMonth of ["2026-01-01", "2026-02-01", "2026-03-01"]) {
      const plan = planInstallment({
        periodMonth,
        dueDay: 10,
        rentAmount: 40_000_000,
        startDate: contract.startDate,
        endDate: contract.endDate,
        terminatedOn: null,
        templates: [],
      });
      expect(plan.status).toBe("issued");
      expect(plan.totalAmount).toBe(40_000_000);
    }
    expect(installmentDueDate("2026-04-01", 10)).toBe("2026-04-10");
  });

  it("ajuste 1, efectivo abril de 2026: ventana febrero 2026 / noviembre 2025, factor 1,06118 y 42.447.200", () => {
    // El período 2026-04-01 entra a la grilla cuando hoy está a 30 días o menos.
    expect(
      adjustmentPeriodsDue({
        adjustmentAnchor: "2026-01-01",
        adjustEveryMonths: 3,
        endDate: contract.endDate,
        terminatedOn: null,
        today: "2026-03-15",
        leadDays: 30,
        existingPeriods: [],
      }),
    ).toEqual(["2026-04-01"]);

    const window = computeAdjustmentWindow({
      series: "ipc",
      effectivePeriod: "2026-04-01",
      adjustEveryMonths: 3,
      indexLagMonths: 2,
      indexLagDays: 0,
      adjustmentAnchor: "2026-01-01",
    });
    expect(window).toEqual({ series: "ipc", startDate: "2025-11-01", endDate: "2026-02-01" });

    const levels = resolveWindowLevels(window, ipc);
    expect(levels).toEqual({
      complete: true,
      startIndexE6: 100_000_000n,
      endIndexE6: 106_118_000n,
    });
    if (!levels.complete) return;

    const result = computeAdjustment({
      previousAmount: baseRent,
      startIndexE6: levels.startIndexE6,
      endIndexE6: levels.endIndexE6,
    });
    expect(result.factorE6).toBe(1_061_180n); // 1,06118 (sumar las variaciones daría 1,06: está mal)
    expect(result.newAmount).toBe(42_447_200n); // $ 424.472,00
    expect(result.isDecrease).toBe(false);
    // Si se hubieran sumado las variaciones (6 %) daría 42.400.000: 47.200 centavos menos.
    const summed = roundHalfUp(baseRent * 106_000_000n, 100_000_000n);
    expect(summed).toBe(42_400_000n);
    expect(result.newAmount - summed).toBe(47_200n);
  });

  it("ajuste 2, efectivo julio de 2026: ventana mayo 2026 / febrero 2026, 45.177.600 y encadenamiento", () => {
    // Tras aplicar el ajuste 1, el ancla pasa a su período (2026-04-01).
    expect(
      adjustmentPeriodsDue({
        adjustmentAnchor: "2026-04-01",
        adjustEveryMonths: 3,
        endDate: contract.endDate,
        terminatedOn: null,
        today: "2026-06-20",
        leadDays: 30,
        existingPeriods: ["2026-04-01"],
      }),
    ).toEqual(["2026-07-01"]);

    const window = computeAdjustmentWindow({
      series: "ipc",
      effectivePeriod: "2026-07-01",
      adjustEveryMonths: 3,
      indexLagMonths: 2,
      indexLagDays: 0,
      adjustmentAnchor: "2026-04-01",
    });
    expect(window).toEqual({ series: "ipc", startDate: "2026-02-01", endDate: "2026-05-01" });

    const levels = resolveWindowLevels(window, ipc);
    expect(levels.complete).toBe(true);
    if (!levels.complete) return;
    expect(levels.startIndexE6).toBe(106_118_000n);
    expect(levels.endIndexE6).toBe(112_944_000n);

    const result = computeAdjustment({
      previousAmount: 42_447_200n,
      startIndexE6: levels.startIndexE6,
      endIndexE6: levels.endIndexE6,
    });
    expect(result.factorE6).toBe(1_064_325n); // 1,064325 (aprox.)
    expect(result.newAmount).toBe(45_177_600n); // $ 451.776,00

    // Verificación del encadenamiento: del alquiler base al nivel de mayo, en un solo paso, da lo mismo.
    expect(roundHalfUp(baseRent * 112_944_000n, 100_000_000n)).toBe(45_177_600n);
    // Sumar las tres variaciones del trimestre (2,4 % + 2,1 % + 1,8 % = 6,3 %) daría 45.121.374: 56.226 menos.
    const summed = roundHalfUp(42_447_200n * 1_063n, 1_000n);
    expect(summed).toBe(45_121_374n);
    expect(result.newAmount - summed).toBe(56_226n);
  });

  it("si falta el nivel de febrero de 2026 el ajuste 1 queda sin monto; al cargarlo da los mismos números", () => {
    const window = computeAdjustmentWindow({
      series: "ipc",
      effectivePeriod: "2026-04-01",
      adjustEveryMonths: 3,
      indexLagMonths: 2,
      indexLagDays: 0,
      adjustmentAnchor: "2026-01-01",
    });
    const withoutFebruary = ipc.filter((p) => p.valueDate !== "2026-02-01");
    expect(resolveWindowLevels(window, withoutFebruary)).toEqual({
      complete: false,
      missing: [{ series: "ipc", valueDate: "2026-02-01" }],
    });
    // Cargado a mano, el ajuste pasa a `proposed` con los mismos números.
    const loaded = resolveWindowLevels(window, [
      ...withoutFebruary,
      { valueDate: "2026-02-01", valueE6: 106_118_000 },
    ]);
    expect(loaded.complete).toBe(true);
    if (!loaded.complete) return;
    expect(
      computeAdjustment({
        previousAmount: baseRent,
        startIndexE6: loaded.startIndexE6,
        endIndexE6: loaded.endIndexE6,
      }).newAmount,
    ).toBe(42_447_200n);
  });

  it("cuota de abril ya ajustada: 42.447.200 a García; el asiento A cuadra", () => {
    const plan = planInstallment({
      periodMonth: "2026-04-01",
      dueDay: 10,
      rentAmount: 42_447_200,
      startDate: contract.startDate,
      endDate: contract.endDate,
      terminatedOn: null,
      templates: [],
    });
    expect(plan.status).toBe("issued");
    expect(plan.totalAmount).toBe(42_447_200);
    expect(plan.dueDate).toBe("2026-04-10");

    const credits = splitInstallmentByOwners(plan.lines, [{ personId: GARCIA, shareBp: 10_000 }]);
    expect(credits).toEqual([{ personId: GARCIA, amount: 42_447_200n }]);

    const asientoA: Row[] = [
      { account: "1.4 contrato 1", side: "debit", amount: 42_447_200n },
      { account: "2.2 García", side: "credit", amount: credits[0]?.amount ?? 0n },
    ];
    expect(totals(asientoA)).toEqual({ debit: 42_447_200n, credit: 42_447_200n });
    expect(ledgerIssues(asientoA)).toEqual([]);
    expect(ledgerIdempotencyKey.installmentIssue(INSTALLMENT_ID)).toBe(
      `installment:${INSTALLMENT_ID}:issue`,
    );
  });

  it("cobro total el 2026-04-08: honorarios 2.122.360, a García 40.324.840 y saldos finales", () => {
    const total = 42_447_200n;
    const fee = roundHalfUp(total * 500n, 10_000n);
    expect(fee).toBe(2_122_360n); // $ 21.223,60
    const toOwner = total - fee;
    expect(toOwner).toBe(40_324_840n); // $ 403.248,40

    const asientoA: Row[] = [
      { account: "1.4", side: "debit", amount: total },
      { account: "2.2", side: "credit", amount: total },
    ];
    const asientoB: Row[] = [
      { account: "1.2", side: "debit", amount: total },
      { account: "1.4", side: "credit", amount: total },
      { account: "2.2", side: "debit", amount: total },
      { account: "2.1", side: "credit", amount: toOwner },
      { account: "2.7", side: "credit", amount: fee },
    ];
    expect(totals(asientoB)).toEqual({ debit: 84_894_400n, credit: 84_894_400n });
    expect(ledgerIssues(asientoB)).toEqual([]);

    expect(
      balances([...asientoA, ...asientoB], {
        "1.2": "debit",
        "1.4": "debit",
        "2.1": "credit",
        "2.2": "credit",
        "2.7": "credit",
      }),
    ).toEqual({
      "1.4": 0n,
      "2.2": 0n,
      "1.2": 42_447_200n,
      "2.1": 40_324_840n,
      "2.7": 2_122_360n,
    });
  });

  it("la cuota de enero se emite al empezar enero, no antes (generación de períodos)", () => {
    expect(
      installmentPeriodsDue({
        firstInstallmentPeriod: "2026-01-01",
        endDate: contract.endDate,
        terminatedOn: null,
        today: "2025-12-31",
        existingPeriods: [],
      }),
    ).toEqual([]);
    expect(
      installmentPeriodsDue({
        firstInstallmentPeriod: "2026-01-01",
        endDate: contract.endDate,
        terminatedOn: null,
        today: "2026-01-01",
        existingPeriods: [],
      }),
    ).toEqual(["2026-01-01"]);
  });
});

describe("CO-02 · Ley 27.551, ICL anual con desfase de 0 días", () => {
  const contract = {
    regime: "law27551" as const,
    startDate: "2026-03-01",
    endDate: "2028-02-29",
    indexType: "icl" as const,
    adjustEveryMonths: 12,
    lateFeeDailyBp: 0,
  };
  const icl: IndexLevelPoint[] = [
    { valueDate: "2026-03-01", valueE6: 8_123_456n },
    { valueDate: "2027-03-01", valueE6: 9_876_543n },
  ];

  it("validación del régimen (L14-06): ICL anual es válido; IPC o periodicidad distinta de 12 es 422", () => {
    expect(validateLeaseTerms(contract)).toEqual([]);
    const withIpc = validateLeaseTerms({ ...contract, indexType: "ipc" });
    expect(withIpc.map((i) => i.code)).toEqual(["LEASE_REGIME_MISMATCH"]);
    const withSix = validateLeaseTerms({ ...contract, adjustEveryMonths: 6 });
    expect(withSix.map((i) => i.code)).toEqual(["LEASE_REGIME_MISMATCH"]);
    // El mismo contrato con DNU 70/2023 e IPC es válido (CO-01).
    expect(validateLeaseTerms({ ...contract, regime: "dnu70_2023", indexType: "ipc" })).toEqual([]);
  });

  it("ajuste efectivo marzo de 2027: ventana 2026-03-01 a 2027-03-01, nuevo alquiler 42.553.195", () => {
    const window = computeAdjustmentWindow({
      series: "icl",
      effectivePeriod: "2027-03-01",
      adjustEveryMonths: 12,
      indexLagMonths: 0,
      indexLagDays: 0,
      adjustmentAnchor: contract.startDate,
    });
    expect(window).toEqual({ series: "icl", startDate: "2026-03-01", endDate: "2027-03-01" });

    const levels = resolveWindowLevels(window, icl);
    expect(levels.complete).toBe(true);
    if (!levels.complete) return;
    const result = computeAdjustment({
      previousAmount: 35_000_000n,
      startIndexE6: levels.startIndexE6,
      endIndexE6: levels.endIndexE6,
    });
    expect(result.factorE6).toBe(1_215_806n); // 1,215806 (aprox.)
    expect(result.newAmount).toBe(42_553_195n); // $ 425.531,95
  });

  it("no hay un segundo ajuste: el de marzo de 2028 cae fuera del plazo (no se crea el RentAdjustment)", () => {
    const due = (anchor: string, existing: string[]) =>
      adjustmentPeriodsDue({
        adjustmentAnchor: anchor,
        adjustEveryMonths: 12,
        endDate: contract.endDate,
        terminatedOn: null,
        today: "2028-01-15",
        leadDays: 90,
        existingPeriods: existing,
      });
    // Con el primer ajuste ya creado, el siguiente sería 2028-03-01 > 2028-02-29: no existe.
    expect(due("2027-03-01", ["2027-03-01"])).toEqual([]);
    // El primero (2027-03-01) sí cae dentro del plazo.
    expect(due("2026-03-01", [])).toEqual(["2027-03-01"]);
  });

  it("cuota de marzo de 2027 y cobro en efectivo: honorarios 2.553.192 (2.553.191,70 redondeado hacia arriba) y a López 40.000.003", () => {
    const plan = planInstallment({
      periodMonth: "2027-03-01",
      dueDay: 10,
      rentAmount: 42_553_195,
      startDate: contract.startDate,
      endDate: contract.endDate,
      terminatedOn: null,
      templates: [],
    });
    expect(plan.totalAmount).toBe(42_553_195);
    const credits = splitInstallmentByOwners(plan.lines, [{ personId: LOPEZ, shareBp: 10_000 }]);
    expect(credits[0]?.amount).toBe(42_553_195n);

    const total = 42_553_195n;
    // 42.553.195 × 600 / 10.000 = 2.553.191,70 → 2.553.192
    const fee = roundHalfUp(total * 600n, 10_000n);
    expect(fee).toBe(2_553_192n); // $ 25.531,92
    const toOwner = total - fee;
    expect(toOwner).toBe(40_000_003n); // $ 400.000,03

    const asientoB: Row[] = [
      { account: "1.1", side: "debit", amount: total },
      { account: "1.4", side: "credit", amount: total },
      { account: "2.2", side: "debit", amount: total },
      { account: "2.1", side: "credit", amount: toOwner },
      { account: "2.7", side: "credit", amount: fee },
    ];
    expect(totals(asientoB)).toEqual({ debit: 85_106_390n, credit: 85_106_390n });
    expect(ledgerIssues(asientoB)).toEqual([]);

    const asientoA: Row[] = [
      { account: "1.4", side: "debit", amount: total },
      { account: "2.2", side: "credit", amount: total },
    ];
    expect(
      balances([...asientoA, ...asientoB], {
        "1.1": "debit",
        "1.4": "debit",
        "2.1": "credit",
        "2.2": "credit",
        "2.7": "credit",
      }),
    ).toEqual({
      "1.4": 0n,
      "2.2": 0n,
      "1.1": 42_553_195n,
      "2.1": 40_000_003n,
      "2.7": 2_553_192n,
    });
  });
});
