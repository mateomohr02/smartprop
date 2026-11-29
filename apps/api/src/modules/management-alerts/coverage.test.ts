import { ALERT_DATA_SCHEMAS } from "@smartprop/shared";
import { describe, expect, it } from "vitest";
import type { ManagedAlertRow } from "../../db/repositories/management/alerts.repository.js";
import type { CoverageSnapshot } from "../../db/repositories/management/coverage.queries.js";
import { computeDesiredAlerts, planAlertActions } from "./management-alerts.compute.js";
import { computeCoverageAlerts } from "./coverage.js";

/** Cobertura de terceros (L21-09; INV-07, O-49, O-66; GM6-06): condiciones PURAS de `coverage_deficit` y su ciclo. */

const CASH = "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f";

const snapshot = (
  over: { cash?: bigint[]; l21?: bigint[]; l24?: bigint[]; currency?: "ARS" | "USD" } = {},
): CoverageSnapshot => ({
  currency: over.currency ?? "ARS",
  cashAccounts: (over.cash ?? []).map((balance, index) => ({
    id: `${CASH.slice(0, -1)}${String(index)}`,
    name: `Caja ${String(index)}`,
    kind: "bank",
    balance,
  })),
  liabilities: { "2.1": over.l21 ?? [], "2.3": [], "2.4": over.l24 ?? [], "2.7": [] },
});

describe("computeCoverageAlerts (L21-09)", () => {
  it("cobertura exacta o con excedente: sin alerta", () => {
    expect(computeCoverageAlerts([snapshot({ cash: [100n], l21: [100n] })])).toEqual({
      desired: [],
      invalid: 0,
    });
    expect(computeCoverageAlerts([snapshot({ cash: [150n], l21: [100n] })]).desired).toEqual([]);
  });

  it("falta plata: una alerta critical por moneda con el faltante y la clave de la moneda", () => {
    const { desired, invalid } = computeCoverageAlerts([
      snapshot({ cash: [60n], l21: [100n], l24: [30n] }),
      snapshot({ currency: "USD", cash: [10n], l21: [10n] }),
    ]);
    expect(invalid).toBe(0);
    expect(desired).toEqual([
      {
        type: "coverage_deficit",
        dedupeKey: "coverage_deficit:ARS",
        severity: "critical",
        contractId: null,
        personId: null,
        installmentId: null,
        data: { deficitAmount: 70, currency: "ARS" },
      },
    ]);
    expect(() => ALERT_DATA_SCHEMAS.coverage_deficit.parse(desired[0]!.data)).not.toThrow();
  });

  it("el saldo negativo de un propietario no libera fondos de otro (solo cuenta la parte positiva)", () => {
    const { desired } = computeCoverageAlerts([snapshot({ cash: [100n], l21: [100n, -40n] })]);
    expect(desired).toEqual([]);
    const short = computeCoverageAlerts([snapshot({ cash: [90n], l21: [100n, -40n] })]);
    expect(short.desired[0]!.data).toEqual({ deficitAmount: 10, currency: "ARS" });
  });

  it("un faltante que no cabe en un entero seguro cuenta como invalido", () => {
    const huge = snapshot({ cash: [], l21: [10_000_000_000_000_000n] });
    expect(computeCoverageAlerts([huge])).toEqual({ desired: [], invalid: 1 });
  });
});

describe("coverage_deficit en computeDesiredAlerts y planAlertActions (L21-09, L21-10, L21-11)", () => {
  const base = {
    today: "2026-06-01",
    adjustmentLeadDays: 30,
    contractEndAlertDays: 90,
    adjustments: [],
    endingContracts: [],
    drafts: [],
    dayOf: (d: Date) => d.toISOString().slice(0, 10),
  };
  const deficit = snapshot({ cash: [60n], l21: [100n] });
  const compute = (existing: readonly ManagedAlertRow[], coverage = [deficit]) =>
    computeDesiredAlerts({ ...base, existing, coverage });
  const existingFrom = (status: ManagedAlertRow["status"]): ManagedAlertRow[] =>
    compute([]).desired.map((a) => ({
      id: "00000000-0000-4000-8000-000000000001",
      dedupeKey: a.dedupeKey,
      type: a.type,
      severity: a.severity,
      status,
      data: a.data,
      createdAt: new Date("2026-05-01T00:00:00Z"),
    }));

  it("sin las fotos no se calcula nada (no se resuelve a ciegas)", () => {
    expect(computeDesiredAlerts({ ...base, existing: [] }).desired).toEqual([]);
  });

  it("abre; el mismo faltante no cambia nada; otro faltante actualiza; al cubrirse se resuelve", () => {
    expect(planAlertActions([], compute([]).desired).map((a) => a.kind)).toEqual(["insert"]);
    const open = existingFrom("open");
    expect(planAlertActions(open, compute(open).desired)).toEqual([]);
    const bigger = snapshot({ cash: [10n], l21: [100n] });
    expect(planAlertActions(open, compute(open, [bigger]).desired)).toMatchObject([
      { kind: "change", reopened: false, data: { deficitAmount: 90, currency: "ARS" } },
    ]);
    const covered = snapshot({ cash: [100n], l21: [100n] });
    expect(planAlertActions(open, compute(open, [covered]).desired)).toEqual([
      { kind: "resolve", id: open[0]!.id },
    ]);
    // Una moneda que ya no tiene fotos tambien se resuelve.
    expect(planAlertActions(open, compute(open, []).desired)).toEqual([
      { kind: "resolve", id: open[0]!.id },
    ]);
  });

  it("una descartada no se reabre aunque siga el faltante; una resuelta se reabre si el faltante vuelve", () => {
    const dismissed = existingFrom("dismissed");
    expect(planAlertActions(dismissed, compute(dismissed).desired)).toEqual([]);
    const resolved = existingFrom("resolved");
    expect(planAlertActions(resolved, compute(resolved).desired)).toMatchObject([
      { kind: "change", status: "open", reopened: true },
    ]);
  });
});
