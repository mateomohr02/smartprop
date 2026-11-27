import { describe, expect, it } from "vitest";
import { collectKeys } from "../../collect-keys.fixtures.js";
import {
  ADJUSTMENT_NOTE_MAX,
  ADJUSTMENT_OPEN_STATUSES,
  ADJUSTMENT_RESOLVED_STATUSES,
  ADJUSTMENT_STATUS_TRANSITIONS,
  ADJUSTMENT_STATUSES,
  AdjustmentApplySchema,
  AdjustmentIdParamSchema,
  AdjustmentListQuerySchema,
  AdjustmentNoteSchema,
  AdjustmentSkipSchema,
  LEASE_REGIME_RULES,
  MAX_MANAGEMENT_AMOUNT,
  RentAdjustmentDetailDtoSchema,
  RentAdjustmentSummaryDtoSchema,
  adjustmentBlocksInstallment,
  adjustmentLevelsChanged,
  adjustmentPeriodsDue,
  canTransitionAdjustment,
  computeAdjustment,
  computeAdjustmentWindow,
  findUnresolvedEarlierAdjustment,
  isAdjustmentLeadReached,
  isAdjustmentOpen,
  isManualAdjustmentApply,
  resolveIndexLag,
  resolveWindowLevels,
  roundHalfUp,
  validateLeaseTerms,
  type AdjustmentWindowInput,
} from "../../index.js";

const U1 = "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f";
const U2 = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const NOW = "2026-11-27T12:00:00.000Z";

const ipcInput = (over: Partial<AdjustmentWindowInput> = {}): AdjustmentWindowInput => ({
  series: "ipc",
  effectivePeriod: "2026-04-01",
  adjustEveryMonths: 3,
  indexLagMonths: 2,
  indexLagDays: 0,
  adjustmentAnchor: "2026-01-01",
  ...over,
});
const iclInput = (over: Partial<AdjustmentWindowInput> = {}): AdjustmentWindowInput => ({
  series: "icl",
  effectivePeriod: "2027-03-01",
  adjustEveryMonths: 12,
  indexLagMonths: 0,
  indexLagDays: 0,
  adjustmentAnchor: "2026-03-01",
  ...over,
});

describe("computeAdjustmentWindow · IPC (por meses, día 1, desfase)", () => {
  it("fin = período − desfase y inicio = fin − periodicidad", () => {
    expect(computeAdjustmentWindow(ipcInput())).toEqual({
      series: "ipc",
      startDate: "2025-11-01",
      endDate: "2026-02-01",
    });
  });

  it("el desfase cruza el año (enero con 2 meses de desfase mira noviembre del año anterior)", () => {
    expect(
      computeAdjustmentWindow(ipcInput({ effectivePeriod: "2027-01-01", adjustEveryMonths: 3 })),
    ).toEqual({ series: "ipc", startDate: "2026-08-01", endDate: "2026-11-01" });
    expect(
      computeAdjustmentWindow(ipcInput({ effectivePeriod: "2027-02-01", adjustEveryMonths: 12 })),
    ).toEqual({ series: "ipc", startDate: "2025-12-01", endDate: "2026-12-01" });
  });

  it("sin desfase la ventana termina en el mismo mes del período", () => {
    expect(computeAdjustmentWindow(ipcInput({ indexLagMonths: 0, adjustEveryMonths: 1 }))).toEqual({
      series: "ipc",
      startDate: "2026-03-01",
      endDate: "2026-04-01",
    });
  });

  it("año bisiesto y mes de 28 días: la ventana por meses no cambia (FUN-17)", () => {
    // Marzo con 1 mes de desfase mira febrero, bisiesto o no: siempre el día 1.
    expect(
      computeAdjustmentWindow(ipcInput({ effectivePeriod: "2028-03-01", indexLagMonths: 1 }))
        .endDate,
    ).toBe("2028-02-01");
    expect(
      computeAdjustmentWindow(ipcInput({ effectivePeriod: "2027-03-01", indexLagMonths: 1 }))
        .endDate,
    ).toBe("2027-02-01");
  });

  it("el IPC ignora el desfase en días y el ancla", () => {
    const a = computeAdjustmentWindow(
      ipcInput({ indexLagDays: 20, adjustmentAnchor: "2020-01-15" }),
    );
    expect(a).toEqual(computeAdjustmentWindow(ipcInput()));
  });

  it("rechaza un período que no es día 1, una periodicidad o un desfase fuera de rango", () => {
    expect(() => computeAdjustmentWindow(ipcInput({ effectivePeriod: "2026-04-15" }))).toThrow(
      RangeError,
    );
    expect(() => computeAdjustmentWindow(ipcInput({ adjustEveryMonths: 0 }))).toThrow(RangeError);
    expect(() => computeAdjustmentWindow(ipcInput({ adjustEveryMonths: 13 }))).toThrow(RangeError);
    expect(() => computeAdjustmentWindow(ipcInput({ indexLagMonths: 4 }))).toThrow(RangeError);
    expect(() => computeAdjustmentWindow(ipcInput({ indexLagMonths: -1 }))).toThrow(RangeError);
  });
});

describe("computeAdjustmentWindow · ICL (por días, desfase)", () => {
  it("inicio = ancla (día del contrato o del último ajuste) y fin = período − desfase en días", () => {
    expect(computeAdjustmentWindow(iclInput())).toEqual({
      series: "icl",
      startDate: "2026-03-01",
      endDate: "2027-03-01",
    });
    expect(computeAdjustmentWindow(iclInput({ indexLagDays: 5 })).endDate).toBe("2027-02-24");
  });

  it("el desfase en días respeta el año bisiesto y el fin de mes", () => {
    // 2028-03-01 menos 1 día es 29 de febrero (bisiesto); en 2027, 28 de febrero.
    expect(
      computeAdjustmentWindow(
        iclInput({
          effectivePeriod: "2028-03-01",
          indexLagDays: 1,
          adjustmentAnchor: "2027-03-01",
        }),
      ).endDate,
    ).toBe("2028-02-29");
    expect(computeAdjustmentWindow(iclInput({ indexLagDays: 1 })).endDate).toBe("2027-02-28");
    // Un desfase de 31 días desde el 1 de marzo cae el 29 de enero (2027) y cruza al mes anterior.
    expect(computeAdjustmentWindow(iclInput({ indexLagDays: 31 })).endDate).toBe("2027-01-29");
  });

  it("el desfase cruza el año", () => {
    expect(
      computeAdjustmentWindow(
        iclInput({
          effectivePeriod: "2027-01-01",
          indexLagDays: 10,
          adjustmentAnchor: "2026-01-01",
        }),
      ).endDate,
    ).toBe("2026-12-22");
  });

  it("después de un ajuste aplicado el ancla es su período: la ventana siguiente arranca ahí", () => {
    expect(
      computeAdjustmentWindow(
        iclInput({ effectivePeriod: "2028-03-01", adjustmentAnchor: "2027-03-01" }),
      ),
    ).toEqual({ series: "icl", startDate: "2027-03-01", endDate: "2028-03-01" });
  });

  it("el ICL ignora el desfase en meses y la periodicidad no cambia las fechas", () => {
    expect(computeAdjustmentWindow(iclInput({ indexLagMonths: 3, adjustEveryMonths: 4 }))).toEqual(
      computeAdjustmentWindow(iclInput()),
    );
  });

  it("rechaza un inicio que no es anterior al fin y un desfase fuera de rango", () => {
    expect(() => computeAdjustmentWindow(iclInput({ adjustmentAnchor: "2027-03-01" }))).toThrow(
      RangeError,
    );
    expect(() => computeAdjustmentWindow(iclInput({ adjustmentAnchor: "2027-04-01" }))).toThrow(
      RangeError,
    );
    expect(() => computeAdjustmentWindow(iclInput({ indexLagDays: 32 }))).toThrow(RangeError);
  });
});

describe("resolveWindowLevels · índice faltante (FUN-18)", () => {
  const window = computeAdjustmentWindow(ipcInput());

  it("con los dos valores completa; acepta bigint y number", () => {
    expect(
      resolveWindowLevels(window, [
        { valueDate: "2025-11-01", valueE6: 100_000_000n },
        { valueDate: "2026-02-01", valueE6: 106_118_000 },
      ]),
    ).toEqual({ complete: true, startIndexE6: 100_000_000n, endIndexE6: 106_118_000n });
  });

  it("si falta uno lo informa; si faltan los dos, en orden de fecha; nunca interpola", () => {
    expect(
      resolveWindowLevels(window, [{ valueDate: "2025-11-01", valueE6: 100_000_000n }]),
    ).toEqual({ complete: false, missing: [{ series: "ipc", valueDate: "2026-02-01" }] });
    expect(resolveWindowLevels(window, [])).toEqual({
      complete: false,
      missing: [
        { series: "ipc", valueDate: "2025-11-01" },
        { series: "ipc", valueDate: "2026-02-01" },
      ],
    });
    // El valor del mes vecino no sirve: la fecha debe ser exacta.
    expect(
      resolveWindowLevels(window, [
        { valueDate: "2025-11-01", valueE6: 100_000_000n },
        { valueDate: "2026-03-01", valueE6: 108_665_000n },
      ]).complete,
    ).toBe(false);
  });

  it("un valor decimal en el DTO no es un nivel", () => {
    expect(() => resolveWindowLevels(window, [{ valueDate: "2025-11-01", valueE6: 1.5 }])).toThrow(
      RangeError,
    );
  });
});

describe("computeAdjustment (encadenado, mitad hacia arriba, enteros)", () => {
  it("tres meses de 2 % dan 6,1208 %, no 6 % (FUN-17, L16-21)", () => {
    // Niveles de tres meses seguidos de 2 %: 100, 102, 104,04 y 106,1208.
    const result = computeAdjustment({
      previousAmount: 10_000_000n,
      startIndexE6: 100_000_000n,
      endIndexE6: 106_120_800n,
    });
    expect(result.factorE6).toBe(1_061_208n);
    expect(result.newAmount).toBe(10_612_080n);
    const sumOfVariations = roundHalfUp(10_000_000n * 106_000_000n, 100_000_000n);
    expect(sumOfVariations).toBe(10_600_000n);
    expect(result.newAmount).not.toBe(sumOfVariations);
  });

  it("la razón de niveles encadena: ajustar en dos pasos o en uno da el mismo monto cuando la división es exacta", () => {
    const oneStep = computeAdjustment({
      previousAmount: 40_000_000n,
      startIndexE6: 100_000_000n,
      endIndexE6: 112_944_000n,
    }).newAmount;
    const first = computeAdjustment({
      previousAmount: 40_000_000n,
      startIndexE6: 100_000_000n,
      endIndexE6: 106_118_000n,
    }).newAmount;
    const second = computeAdjustment({
      previousAmount: first,
      startIndexE6: 106_118_000n,
      endIndexE6: 112_944_000n,
    }).newAmount;
    expect(oneStep).toBe(45_177_600n);
    expect(second).toBe(oneStep);
  });

  it("redondea mitad hacia arriba (…5 sube) y por debajo de la mitad baja", () => {
    // 5 × 3 / 2 = 7,5 → 8
    expect(
      computeAdjustment({ previousAmount: 5n, startIndexE6: 2n, endIndexE6: 3n }).newAmount,
    ).toBe(8n);
    // 4 × 4 / 3 = 5,33 → 5
    expect(
      computeAdjustment({ previousAmount: 4n, startIndexE6: 3n, endIndexE6: 4n }).newAmount,
    ).toBe(5n);
  });

  it("un alquiler grande no pierde precisión (más allá de 2^53 en el producto)", () => {
    const rent = 9_000_000_000_000_000n;
    const result = computeAdjustment({
      previousAmount: rent,
      startIndexE6: 1_000_000n,
      endIndexE6: 1_000_000n,
    });
    expect(result.newAmount).toBe(rent);
    // El tope se respeta: no se propone un alquiler que no se puede guardar.
    expect(() =>
      computeAdjustment({ previousAmount: rent, startIndexE6: 1_000_000n, endIndexE6: 1_000_001n }),
    ).toThrow(RangeError);
  });

  it("índice sin variación: mismo monto y sin aviso; índice que baja: aviso de baja", () => {
    const same = computeAdjustment({ previousAmount: 100n, startIndexE6: 5n, endIndexE6: 5n });
    expect(same.newAmount).toBe(100n);
    expect(same.isDecrease).toBe(false);
    expect(same.factorE6).toBe(1_000_000n);
    const down = computeAdjustment({
      previousAmount: 40_000_000n,
      startIndexE6: 110_000_000n,
      endIndexE6: 99_000_000n,
    });
    expect(down.isDecrease).toBe(true);
    expect(down.factorE6).toBe(900_000n);
    expect(down.newAmount).toBe(36_000_000n);
  });

  it("rechaza entradas que no son enteros positivos y resultados que no son un alquiler", () => {
    expect(() =>
      computeAdjustment({ previousAmount: 0n, startIndexE6: 1n, endIndexE6: 1n }),
    ).toThrow(RangeError);
    expect(() =>
      computeAdjustment({ previousAmount: 1n, startIndexE6: 0n, endIndexE6: 1n }),
    ).toThrow(RangeError);
    expect(() =>
      computeAdjustment({ previousAmount: 1n, startIndexE6: 1n, endIndexE6: -1n }),
    ).toThrow(RangeError);
    expect(() =>
      computeAdjustment({
        previousAmount: BigInt(MAX_MANAGEMENT_AMOUNT) + 1n,
        startIndexE6: 1n,
        endIndexE6: 1n,
      }),
    ).toThrow(RangeError);
    // 1 × 1 / 3 = 0,33 → 0: no es un alquiler válido.
    expect(() =>
      computeAdjustment({ previousAmount: 1n, startIndexE6: 3n, endIndexE6: 1n }),
    ).toThrow(RangeError);
    // Un `number` no entra: el cálculo es solo de enteros bigint.
    expect(() =>
      computeAdjustment({
        previousAmount: 1 as unknown as bigint,
        startIndexE6: 1n,
        endIndexE6: 1n,
      }),
    ).toThrow(TypeError);
  });
});

describe("reglas por régimen y ventana (L16)", () => {
  it("law27551 es ICL anual; law27737 es ICL cuatrimestral; dnu70_2023 es libre (a validar por un abogado)", () => {
    expect(LEASE_REGIME_RULES.law27551).toEqual({
      indexTypes: ["icl"],
      fixedAdjustEveryMonths: 12,
    });
    expect(LEASE_REGIME_RULES.law27737).toEqual({ indexTypes: ["icl"], fixedAdjustEveryMonths: 4 });
    expect(LEASE_REGIME_RULES.dnu70_2023.fixedAdjustEveryMonths).toBeNull();

    const base = { startDate: "2026-01-01", endDate: "2027-12-31", lateFeeDailyBp: 0 };
    // Válidos
    expect(
      validateLeaseTerms({ ...base, regime: "law27551", indexType: "icl", adjustEveryMonths: 12 }),
    ).toEqual([]);
    expect(
      validateLeaseTerms({ ...base, regime: "law27737", indexType: "icl", adjustEveryMonths: 4 }),
    ).toEqual([]);
    expect(
      validateLeaseTerms({ ...base, regime: "dnu70_2023", indexType: "ipc", adjustEveryMonths: 3 }),
    ).toEqual([]);
    expect(
      validateLeaseTerms({
        ...base,
        regime: "dnu70_2023",
        indexType: "none",
        adjustEveryMonths: null,
      }),
    ).toEqual([]);
    // Inválidos
    expect(
      validateLeaseTerms({
        ...base,
        regime: "law27551",
        indexType: "ipc",
        adjustEveryMonths: 12,
      })[0]?.code,
    ).toBe("LEASE_REGIME_MISMATCH");
    expect(
      validateLeaseTerms({
        ...base,
        regime: "law27737",
        indexType: "icl",
        adjustEveryMonths: 12,
      })[0]?.code,
    ).toBe("LEASE_REGIME_MISMATCH");
    expect(
      validateLeaseTerms({
        ...base,
        regime: "law27551",
        indexType: "none",
        adjustEveryMonths: null,
      })[0]?.code,
    ).toBe("LEASE_REGIME_MISMATCH");
  });

  it("el desfase por defecto: IPC 2 meses, ICL 0 días, y la otra columna queda en 0 (D48 O-1)", () => {
    expect(resolveIndexLag("ipc", {})).toEqual({ indexLagMonths: 2, indexLagDays: 0 });
    expect(resolveIndexLag("icl", {})).toEqual({ indexLagMonths: 0, indexLagDays: 0 });
    expect(resolveIndexLag("icl", { indexLagDays: 7 })).toEqual({
      indexLagMonths: 0,
      indexLagDays: 7,
    });
    expect(resolveIndexLag("ipc", { indexLagMonths: 1 })).toEqual({
      indexLagMonths: 1,
      indexLagDays: 0,
    });
    expect(resolveIndexLag("none", {})).toEqual({ indexLagMonths: 0, indexLagDays: 0 });
  });
});

describe("estados y orden de los ajustes", () => {
  it("transiciones: pending_index → proposed → applied | skipped; applied → reverted; el resto es final", () => {
    expect(canTransitionAdjustment("pending_index", "proposed")).toBe(true);
    expect(canTransitionAdjustment("pending_index", "applied")).toBe(true); // monto manual
    expect(canTransitionAdjustment("proposed", "applied")).toBe(true);
    expect(canTransitionAdjustment("proposed", "skipped")).toBe(true);
    expect(canTransitionAdjustment("applied", "reverted")).toBe(true);
    // No
    expect(canTransitionAdjustment("proposed", "pending_index")).toBe(false);
    expect(canTransitionAdjustment("proposed", "reverted")).toBe(false);
    expect(canTransitionAdjustment("applied", "skipped")).toBe(false);
    expect(canTransitionAdjustment("skipped", "applied")).toBe(false);
    expect(canTransitionAdjustment("reverted", "applied")).toBe(false);
    for (const status of ADJUSTMENT_STATUSES) {
      expect(ADJUSTMENT_STATUS_TRANSITIONS[status]).toBeDefined();
    }
    expect(ADJUSTMENT_OPEN_STATUSES).toEqual(["pending_index", "proposed"]);
    expect(ADJUSTMENT_RESOLVED_STATUSES).toEqual(["applied", "skipped"]);
    expect(isAdjustmentOpen("proposed")).toBe(true);
    expect(isAdjustmentOpen("applied")).toBe(false);
  });

  it("findUnresolvedEarlierAdjustment: un ajuste anterior sin resolver bloquea al siguiente (ADJUSTMENT_ORDER)", () => {
    const list = [
      { effectivePeriod: "2026-04-01", status: "applied" as const },
      { effectivePeriod: "2026-07-01", status: "proposed" as const },
      { effectivePeriod: "2026-10-01", status: "pending_index" as const },
    ];
    expect(findUnresolvedEarlierAdjustment(list, "2026-10-01")?.effectivePeriod).toBe("2026-07-01");
    expect(findUnresolvedEarlierAdjustment(list, "2026-07-01")).toBeNull();
    expect(findUnresolvedEarlierAdjustment(list, "2026-04-01")).toBeNull();
    // Con el anterior omitido, ya no bloquea.
    expect(
      findUnresolvedEarlierAdjustment(
        [{ effectivePeriod: "2026-07-01", status: "skipped" as const }],
        "2026-10-01",
      ),
    ).toBeNull();
  });

  it("INDEX_CHANGED: los niveles de la vista previa ya no son los vigentes", () => {
    const current = { startIndexE6: 100_000_000n, endIndexE6: 106_118_000n };
    expect(
      adjustmentLevelsChanged(current, {
        expectedStartIndexE6: 100_000_000,
        expectedEndIndexE6: 106_118_000,
      }),
    ).toBe(false);
    expect(
      adjustmentLevelsChanged(current, {
        expectedStartIndexE6: 100_000_000,
        expectedEndIndexE6: 106_118_001,
      }),
    ).toBe(true);
    expect(
      adjustmentLevelsChanged(current, {
        expectedStartIndexE6: 99_999_999,
        expectedEndIndexE6: 106_118_000,
      }),
    ).toBe(true);
  });
});

describe("períodos de ajuste (grilla, anticipación y plazo)", () => {
  const base = {
    adjustmentAnchor: "2026-01-01",
    adjustEveryMonths: 3,
    endDate: "2027-12-31",
    terminatedOn: null,
    today: "2026-03-15",
    leadDays: 30,
    existingPeriods: [] as string[],
  };

  it("fuera de la ventana de anticipación no se crea nada (L16-07); dentro, sí", () => {
    expect(adjustmentPeriodsDue({ ...base, today: "2026-02-01" })).toEqual([]);
    expect(adjustmentPeriodsDue({ ...base, today: "2026-03-02" })).toEqual(["2026-04-01"]);
    expect(isAdjustmentLeadReached("2026-04-01", "2026-03-02", 30)).toBe(true);
    expect(isAdjustmentLeadReached("2026-04-01", "2026-03-01", 30)).toBe(false);
  });

  it("no repite los períodos que ya tienen ajuste (idempotente) y se pone al día tras una caída", () => {
    expect(adjustmentPeriodsDue({ ...base, existingPeriods: ["2026-04-01"] })).toEqual([]);
    expect(adjustmentPeriodsDue({ ...base, today: "2026-10-01" })).toEqual([
      "2026-04-01",
      "2026-07-01",
      "2026-10-01",
    ]);
  });

  it("el ajuste no pasa del plazo del contrato ni de la rescisión", () => {
    expect(adjustmentPeriodsDue({ ...base, today: "2027-12-01", endDate: "2026-12-31" })).toEqual([
      "2026-04-01",
      "2026-07-01",
      "2026-10-01",
    ]);
    expect(
      adjustmentPeriodsDue({ ...base, today: "2027-12-01", terminatedOn: "2026-08-10" }),
    ).toEqual(["2026-04-01", "2026-07-01"]);
    // Una rescisión posterior al fin no extiende el plazo.
    expect(
      adjustmentPeriodsDue({
        ...base,
        today: "2027-12-01",
        endDate: "2026-05-31",
        terminatedOn: "2027-01-01",
      }),
    ).toEqual(["2026-04-01"]);
  });

  it("`notBefore` omite los períodos sin cuota (contrato activado a mitad de su vida)", () => {
    expect(adjustmentPeriodsDue({ ...base, today: "2026-10-01", notBefore: "2026-07-01" })).toEqual(
      ["2026-07-01", "2026-10-01"],
    );
  });

  it("el ancla a mitad de mes cuenta desde el mes del ancla", () => {
    expect(
      adjustmentPeriodsDue({ ...base, adjustmentAnchor: "2026-01-20", today: "2026-03-20" }),
    ).toEqual(["2026-04-01"]);
  });

  it("rechaza una periodicidad inválida", () => {
    expect(() => adjustmentPeriodsDue({ ...base, adjustEveryMonths: 0 })).toThrow(RangeError);
  });

  it("el ajuste sin resolver bloquea la cuota cuando el período ya empezó (L16-23)", () => {
    expect(adjustmentBlocksInstallment("2026-04-01", "2026-03-31")).toBe(false);
    expect(adjustmentBlocksInstallment("2026-04-01", "2026-04-01")).toBe(true);
    expect(adjustmentBlocksInstallment("2026-04-01", "2026-06-10")).toBe(true);
  });
});

describe("AdjustmentApplySchema", () => {
  it("válido: con los niveles de la vista previa", () => {
    const parsed = AdjustmentApplySchema.parse({
      expectedStartIndexE6: 100_000_000,
      expectedEndIndexE6: 106_118_000,
    });
    expect(isManualAdjustmentApply(parsed)).toBe(false);
  });

  it("válido: manual con monto y nota", () => {
    const parsed = AdjustmentApplySchema.parse({
      manualAmount: 45_000_000,
      note: "  Escalón pactado  ",
    });
    expect(isManualAdjustmentApply(parsed)).toBe(true);
    if (isManualAdjustmentApply(parsed)) expect(parsed.note).toBe("Escalón pactado");
  });

  it("válido: la confirmación explícita de una baja", () => {
    expect(
      AdjustmentApplySchema.safeParse({
        expectedStartIndexE6: 110_000_000,
        expectedEndIndexE6: 99_000_000,
        acknowledgeDecrease: true,
      }).success,
    ).toBe(true);
  });

  it("inválido: sin nada, o con un solo nivel, o con niveles no enteros", () => {
    const empty = AdjustmentApplySchema.safeParse({});
    expect(empty.success).toBe(false);
    if (!empty.success) {
      expect(empty.error.issues[0]?.message).toBe(
        "Indicá los índices que viste en la vista previa o un monto manual con su nota",
      );
    }
    expect(AdjustmentApplySchema.safeParse({ expectedStartIndexE6: 1 }).success).toBe(false);
    expect(
      AdjustmentApplySchema.safeParse({ expectedStartIndexE6: 1.5, expectedEndIndexE6: 2 }).success,
    ).toBe(false);
    expect(
      AdjustmentApplySchema.safeParse({ expectedStartIndexE6: 0, expectedEndIndexE6: 2 }).success,
    ).toBe(false);
  });

  it("inválido: manual sin nota, con nota vacía, con monto cero o decimal", () => {
    expect(AdjustmentApplySchema.safeParse({ manualAmount: 45_000_000 }).success).toBe(false);
    expect(AdjustmentApplySchema.safeParse({ manualAmount: 45_000_000, note: "   " }).success).toBe(
      false,
    );
    expect(AdjustmentApplySchema.safeParse({ manualAmount: 0, note: "x" }).success).toBe(false);
    expect(AdjustmentApplySchema.safeParse({ manualAmount: 10.5, note: "x" }).success).toBe(false);
  });

  it("inválido: mezclar las dos formas o sumar un campo de más (p. ej. tenantId)", () => {
    expect(
      AdjustmentApplySchema.safeParse({
        expectedStartIndexE6: 1,
        expectedEndIndexE6: 2,
        manualAmount: 5,
        note: "x",
      }).success,
    ).toBe(false);
    expect(
      AdjustmentApplySchema.safeParse({ manualAmount: 5, note: "x", tenantId: U1 }).success,
    ).toBe(false);
  });
});

describe("AdjustmentSkipSchema, nota, parámetros y consultas", () => {
  it("válido: motivo con o sin nota", () => {
    expect(AdjustmentSkipSchema.safeParse({ reason: "agreed_no_adjustment" }).success).toBe(true);
    expect(
      AdjustmentSkipSchema.safeParse({ reason: "other", note: "Pactado por escrito" }).success,
    ).toBe(true);
  });

  it("inválido: motivo inexistente, nota vacía o de más de 140", () => {
    const bad = AdjustmentSkipSchema.safeParse({ reason: "because" });
    expect(bad.success).toBe(false);
    if (!bad.success)
      expect(bad.error.issues[0]?.message).toBe("El motivo para omitir el ajuste no es válido");
    expect(AdjustmentSkipSchema.safeParse({ reason: "other", note: "" }).success).toBe(false);
    expect(
      AdjustmentSkipSchema.safeParse({ reason: "other", note: "x".repeat(ADJUSTMENT_NOTE_MAX + 1) })
        .success,
    ).toBe(false);
  });

  it("la nota admite 140 caracteres y rechaza caracteres de control", () => {
    expect(AdjustmentNoteSchema.safeParse("x".repeat(ADJUSTMENT_NOTE_MAX)).success).toBe(true);
    expect(AdjustmentNoteSchema.safeParse("hola\u0000").success).toBe(false);
  });

  it("parámetro y consulta de la lista", () => {
    expect(AdjustmentIdParamSchema.safeParse({ id: U1 }).success).toBe(true);
    expect(AdjustmentIdParamSchema.safeParse({ id: "1" }).success).toBe(false);
    const ok = AdjustmentListQuerySchema.parse({ status: "proposed", contractId: U2 });
    expect(ok.page).toBe(1);
    expect(AdjustmentListQuerySchema.safeParse({ status: "foo" }).success).toBe(false);
    expect(AdjustmentListQuerySchema.safeParse({ contractId: "x" }).success).toBe(false);
  });
});

describe("DTOs de ajustes", () => {
  const summary = {
    id: U1,
    contractId: U2,
    contractNumber: 3,
    property: { id: U1, address: "Calle 1" },
    lessee: { id: U2, name: "Persona de prueba" },
    effectivePeriod: "2026-04-01",
    status: "proposed",
    source: "index",
    currency: "ARS",
    previousAmount: 40_000_000,
    newAmount: 42_447_200,
    blocksInstallment: false,
  };
  const detail = {
    ...summary,
    startIndexDate: "2025-11-01",
    startIndexE6: 100_000_000,
    endIndexDate: "2026-02-01",
    endIndexE6: 106_118_000,
    factorE6: 1_061_180,
    isDecrease: false,
    missingIndexValues: [],
    skipReason: null,
    note: null,
    noticeSentAt: null,
    noticeStatus: null,
    createdAt: NOW,
    updatedAt: NOW,
  };

  it("el resumen y el detalle válidos pasan; pending_index admite monto y niveles nulos", () => {
    expect(RentAdjustmentSummaryDtoSchema.safeParse(summary).success).toBe(true);
    expect(RentAdjustmentDetailDtoSchema.safeParse(detail).success).toBe(true);
    expect(
      RentAdjustmentDetailDtoSchema.safeParse({
        ...detail,
        status: "pending_index",
        newAmount: null,
        endIndexE6: null,
        factorE6: null,
        missingIndexValues: [{ series: "ipc", valueDate: "2026-02-01" }],
      }).success,
    ).toBe(true);
    expect(
      RentAdjustmentDetailDtoSchema.safeParse({
        ...detail,
        status: "applied",
        noticeStatus: "no_email",
      }).success,
    ).toBe(true);
  });

  it("un monto decimal, un estado inexistente o una fecha mal formada no pasan", () => {
    expect(RentAdjustmentSummaryDtoSchema.safeParse({ ...summary, newAmount: 10.5 }).success).toBe(
      false,
    );
    expect(RentAdjustmentSummaryDtoSchema.safeParse({ ...summary, status: "done" }).success).toBe(
      false,
    );
    expect(
      RentAdjustmentDetailDtoSchema.safeParse({ ...detail, startIndexDate: "2025-13-01" }).success,
    ).toBe(false);
  });

  it("lista blanca: ningún DTO lleva tenantId ni datos de acceso", () => {
    const keys = [
      ...collectKeys(RentAdjustmentSummaryDtoSchema),
      ...collectKeys(RentAdjustmentDetailDtoSchema),
    ].map((k) => k.toLowerCase());
    expect(keys).not.toContain("tenantid");
    expect(keys.some((k) => /email|phone|cbu|document/.test(k))).toBe(false);
  });
});
