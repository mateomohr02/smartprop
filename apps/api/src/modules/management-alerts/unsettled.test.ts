import { ALERT_DATA_SCHEMAS } from "@smartprop/shared";
import { describe, expect, it } from "vitest";
import type { ManagedAlertRow } from "../../db/repositories/management/alerts.repository.js";
import type { OwnerBalanceRow } from "../../db/repositories/management/owners-balance.repository.js";
import { computeDesiredAlerts, planAlertActions } from "./management-alerts.compute.js";
import { computeUnsettledAlerts } from "./unsettled.js";

/** Propietarios sin liquidar (L21-07; GM6-06): condiciones PURAS de `owner_unsettled` y su ciclo con `planAlertActions`. */

const OWNER = "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f";
const OTHER = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

const row = (over: Partial<OwnerBalanceRow> = {}): OwnerBalanceRow => ({
  personId: OWNER,
  currency: "ARS",
  balance: 10_000_000n,
  lastSettledOn: null,
  firstCreditOn: "2026-01-01",
  ...over,
});

describe("computeUnsettledAlerts (L21-07)", () => {
  it("con el plazo igual al conteo todavia no alerta; un dia mas, si (warning)", () => {
    // 2026-01-01 -> 2026-02-10 son 40 dias.
    expect(computeUnsettledAlerts([row()], "2026-02-10", 40)).toEqual({ desired: [], invalid: 0 });
    const { desired, invalid } = computeUnsettledAlerts([row()], "2026-02-11", 40);
    expect(invalid).toBe(0);
    expect(desired).toEqual([
      {
        type: "owner_unsettled",
        dedupeKey: `owner_unsettled:${OWNER}:ARS`,
        severity: "warning",
        contractId: null,
        personId: OWNER,
        installmentId: null,
        data: { daysUnsettled: 41, amount: 10_000_000, currency: "ARS" },
      },
    ]);
  });

  it("cuenta desde el primer credito posterior a la liquidacion; sin creditos, desde la liquidacion", () => {
    const afterCredit = row({ lastSettledOn: "2025-10-01", firstCreditOn: "2026-02-01" });
    expect(computeUnsettledAlerts([afterCredit], "2026-02-20", 40).desired).toEqual([]);
    const onlySettlement = row({ lastSettledOn: "2026-01-01", firstCreditOn: null });
    expect(computeUnsettledAlerts([onlySettlement], "2026-02-20", 40).desired).toHaveLength(1);
  });

  it("sin credito ni liquidacion no hay base para contar: no alerta", () => {
    const none = row({ lastSettledOn: null, firstCreditOn: null });
    expect(computeUnsettledAlerts([none], "2030-01-01", 1)).toEqual({ desired: [], invalid: 0 });
  });

  it("un saldo cero o negativo no alerta", () => {
    expect(computeUnsettledAlerts([row({ balance: 0n })], "2030-01-01", 1).desired).toEqual([]);
    expect(computeUnsettledAlerts([row({ balance: -5n })], "2030-01-01", 1).desired).toEqual([]);
  });

  it("una alerta por propietario y moneda, cada una con su clave", () => {
    const { desired } = computeUnsettledAlerts(
      [row(), row({ currency: "USD", balance: 500n }), row({ personId: OTHER })],
      "2026-06-01",
      40,
    );
    expect(desired.map((a) => a.dedupeKey).sort()).toEqual(
      [
        `owner_unsettled:${OTHER}:ARS`,
        `owner_unsettled:${OWNER}:ARS`,
        `owner_unsettled:${OWNER}:USD`,
      ].sort(),
    );
  });

  it("un saldo que no cabe en un entero seguro cuenta como invalido y no se escribe", () => {
    const huge = row({ balance: 10_000_000_000_000_000n });
    expect(computeUnsettledAlerts([huge], "2026-06-01", 40)).toEqual({ desired: [], invalid: 1 });
  });

  it("el data cumple el schema estricto y no lleva nombres", () => {
    const [alert] = computeUnsettledAlerts([row()], "2026-06-01", 40).desired;
    expect(() => ALERT_DATA_SCHEMAS.owner_unsettled.parse(alert!.data)).not.toThrow();
    expect(Object.keys(alert!.data).sort()).toEqual(["amount", "currency", "daysUnsettled"]);
  });
});

describe("owner_unsettled en computeDesiredAlerts y planAlertActions (L21-07, L21-10, L21-11)", () => {
  const base = {
    today: "2026-06-01",
    adjustmentLeadDays: 30,
    contractEndAlertDays: 90,
    adjustments: [],
    endingContracts: [],
    drafts: [],
    dayOf: (d: Date) => d.toISOString().slice(0, 10),
  };
  const compute = (existing: readonly ManagedAlertRow[], rows = [row()]) =>
    computeDesiredAlerts({
      ...base,
      existing,
      unsettled: rows,
      unsettledOwnerAlertDays: 40,
    });
  const existingFrom = (
    desired: ReturnType<typeof compute>["desired"],
    status: ManagedAlertRow["status"],
  ): ManagedAlertRow[] =>
    desired.map((a, index) => ({
      id: `00000000-0000-4000-8000-00000000000${index}`,
      dedupeKey: a.dedupeKey,
      type: a.type,
      severity: a.severity,
      status,
      data: a.data,
      createdAt: new Date("2026-05-01T00:00:00Z"),
    }));

  it("sin los datos de propietarios (o sin el plazo) no se calcula nada", () => {
    expect(computeDesiredAlerts({ ...base, existing: [] }).desired).toEqual([]);
    expect(computeDesiredAlerts({ ...base, existing: [], unsettled: [row()] }).desired).toEqual([]);
  });

  it("alta; una segunda corrida con lo mismo no cambia nada; al liquidarse pasa a resolved", () => {
    const first = compute([]);
    expect(planAlertActions([], first.desired).map((a) => a.kind)).toEqual(["insert"]);
    const existing = existingFrom(first.desired, "open");
    expect(planAlertActions(existing, compute(existing).desired)).toEqual([]);
    const settled = compute(existing, []);
    expect(planAlertActions(existing, settled.desired)).toEqual([
      { kind: "resolve", id: existing[0]!.id },
    ]);
  });

  it("una descartada no reaparece (la severidad no sube); una resuelta cuyo saldo vuelve se reabre", () => {
    const desired = compute([]).desired;
    const dismissed = existingFrom(desired, "dismissed");
    expect(planAlertActions(dismissed, compute(dismissed).desired)).toEqual([]);
    const resolved = existingFrom(desired, "resolved");
    expect(planAlertActions(resolved, compute(resolved).desired)).toMatchObject([
      { kind: "change", status: "open", reopened: true },
    ]);
  });
});
