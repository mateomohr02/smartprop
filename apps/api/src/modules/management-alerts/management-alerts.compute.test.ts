import { randomUUID } from "node:crypto";
import { ALERT_DATA_SCHEMAS, alertDedupeKey } from "@smartprop/shared";
import { describe, expect, it } from "vitest";
import type {
  DraftInstallmentRow,
  EndingContractRow,
  ManagedAlertRow,
  OpenAdjustmentRow,
} from "../../db/repositories/management/alerts.repository.js";
import {
  computeDesiredAlerts,
  planAlertActions,
  type ComputeInput,
  type DesiredAlert,
} from "./management-alerts.compute.js";

/**
 * Reglas de las alertas de gestion (GM3-06): condiciones L21-04, L21-05, L21-06 y L21-08, y el plan de altas, cambios, reaperturas
 * y resoluciones (L21-10, L21-11). Funciones puras: sin base ni reloj. Datos de prueba ficticios.
 */

const TODAY = "2026-03-15";
const LESSEE = randomUUID();

const adjustment = (over: Partial<OpenAdjustmentRow> = {}): OpenAdjustmentRow => ({
  id: randomUUID(),
  contractId: randomUUID(),
  lesseeId: LESSEE,
  effectivePeriod: "2026-04-01",
  status: "pending_index",
  ...over,
});
const ending = (over: Partial<EndingContractRow> = {}): EndingContractRow => ({
  id: randomUUID(),
  lesseeId: LESSEE,
  endDate: "2026-05-20",
  ...over,
});
const draft = (over: Partial<DraftInstallmentRow> = {}): DraftInstallmentRow => ({
  id: randomUUID(),
  contractId: randomUUID(),
  lesseeId: LESSEE,
  periodMonth: "2026-03-01",
  reviewReason: "variable_amount",
  ...over,
});

function compute(over: Partial<ComputeInput> = {}) {
  return computeDesiredAlerts({
    today: TODAY,
    adjustmentLeadDays: 30,
    contractEndAlertDays: 90,
    adjustments: [],
    endingContracts: [],
    drafts: [],
    existing: [],
    dayOf: (instant) => instant.toISOString().slice(0, 10),
    ...over,
  });
}

describe("computeDesiredAlerts · ajustes (L21-04, L21-05)", () => {
  it("pending_index dentro de la ventana: warning, con los dias que faltan", () => {
    const a = adjustment();
    const { desired } = compute({ adjustments: [a] });
    expect(desired).toEqual([
      {
        type: "adjustment_pending_index",
        dedupeKey: alertDedupeKey.adjustmentPendingIndex(a.id),
        severity: "warning",
        contractId: a.contractId,
        personId: LESSEE,
        installmentId: null,
        data: { effectivePeriod: "2026-04-01", daysToPeriod: 17 },
      },
    ]);
  });

  it("pending_index cuyo periodo ya empezo: critical (la cuota esta bloqueada) y los dias son negativos", () => {
    const a = adjustment({ effectivePeriod: "2026-03-01" });
    const [alert] = compute({ adjustments: [a] }).desired;
    expect(alert).toMatchObject({
      severity: "critical",
      data: { effectivePeriod: "2026-03-01", daysToPeriod: -14 },
    });
  });

  it("el primer dia del periodo ya bloquea (critical)", () => {
    const a = adjustment({ effectivePeriod: "2026-03-01" });
    expect(compute({ today: "2026-03-01", adjustments: [a] }).desired[0]!.severity).toBe(
      "critical",
    );
    expect(compute({ today: "2026-02-28", adjustments: [a] }).desired[0]!.severity).toBe("warning");
  });

  it("fuera de la anticipacion configurada: no hay alerta; justo en el limite, si", () => {
    const far = adjustment({ effectivePeriod: "2026-05-01" });
    expect(compute({ adjustments: [far] }).desired).toEqual([]);
    const edge = adjustment({ effectivePeriod: "2026-04-01" }); // a 30 dias de 2026-03-02
    expect(compute({ today: "2026-03-02", adjustments: [edge] }).desired).toHaveLength(1);
    expect(
      compute({ today: "2026-03-02", adjustments: [edge], adjustmentLeadDays: 29 }).desired,
    ).toEqual([]);
  });

  it("proposed recien creado: info; a los 7 dias desde el alta de su alerta: warning; si bloquea: critical", () => {
    const a = adjustment({ status: "proposed" });
    const key = alertDedupeKey.adjustmentProposed(a.id);
    const existing = (createdAt: string): ManagedAlertRow[] => [
      {
        id: randomUUID(),
        dedupeKey: key,
        type: "adjustment_proposed",
        severity: "info",
        status: "open",
        data: {},
        createdAt: new Date(`${createdAt}T15:00:00Z`),
      },
    ];
    const severityOf = (over: Partial<ComputeInput>) =>
      compute({ adjustments: [a], ...over }).desired[0]!;

    expect(severityOf({}).severity).toBe("info");
    expect(severityOf({}).data).toEqual({
      effectivePeriod: "2026-04-01",
      daysToPeriod: 17,
      daysProposed: 0,
    });
    expect(severityOf({ existing: existing("2026-03-09") })).toMatchObject({
      severity: "info",
      data: { daysProposed: 6 },
    });
    expect(severityOf({ existing: existing("2026-03-08") })).toMatchObject({
      severity: "warning",
      data: { daysProposed: 7 },
    });
    // Un periodo que ya empezo bloquea la cuota: critical, sin importar los dias.
    const blocking = adjustment({ status: "proposed", effectivePeriod: "2026-03-01" });
    expect(compute({ adjustments: [blocking] }).desired[0]!.severity).toBe("critical");
  });

  it("los dias propuestos usan el dia LOCAL del alta, no el UTC", () => {
    const a = adjustment({ status: "proposed" });
    const created = new Date("2026-03-09T01:00:00Z"); // UTC: dia 9; en UTC-3 fue el dia 8 a las 22:00
    const existing: ManagedAlertRow[] = [
      {
        id: randomUUID(),
        dedupeKey: alertDedupeKey.adjustmentProposed(a.id),
        type: "adjustment_proposed",
        severity: "info",
        status: "open",
        data: {},
        createdAt: created,
      },
    ];
    const utc = compute({ adjustments: [a], existing }).desired[0]!;
    const local = compute({
      adjustments: [a],
      existing,
      dayOf: (instant) => new Date(instant.getTime() - 3 * 3_600_000).toISOString().slice(0, 10),
    }).desired[0]!;
    expect(utc.data).toMatchObject({ daysProposed: 6 });
    expect(local.data).toMatchObject({ daysProposed: 7 });
    expect(local.severity).toBe("warning");
  });
});

describe("computeDesiredAlerts · contratos por vencer (L21-06)", () => {
  it("dentro de contractEndAlertDays: info; a 30 dias o menos: warning", () => {
    const far = ending({ endDate: "2026-06-13" }); // 90 dias
    const mid = ending({ endDate: "2026-04-15" }); // 31 dias
    const near = ending({ endDate: "2026-04-14" }); // 30 dias
    const today = ending({ endDate: TODAY }); // 0 dias
    const result = compute({ endingContracts: [far, mid, near, today] }).desired;
    expect(result.map((a) => [a.severity, (a.data as { daysToEnd: number }).daysToEnd])).toEqual([
      ["info", 90],
      ["info", 31],
      ["warning", 30],
      ["warning", 0],
    ]);
    expect(result[0]).toMatchObject({
      type: "contract_ending",
      contractId: far.id,
      personId: LESSEE,
      installmentId: null,
      dedupeKey: alertDedupeKey.contractEnding(far.id),
      data: { endDate: "2026-06-13", daysToEnd: 90 },
    });
  });

  it("fuera de la ventana o ya vencido: no hay alerta", () => {
    expect(compute({ endingContracts: [ending({ endDate: "2026-06-14" })] }).desired).toEqual([]);
    expect(compute({ endingContracts: [ending({ endDate: "2026-03-14" })] }).desired).toEqual([]);
    expect(
      compute({ contractEndAlertDays: 10, endingContracts: [ending({ endDate: "2026-03-26" })] })
        .desired,
    ).toEqual([]);
  });
});

describe("computeDesiredAlerts · cuotas en borrador (L21-08, O-37, O-39)", () => {
  it("borrador del mes en curso: warning con su motivo, tambien negative_total", () => {
    const drafts = [
      draft({ reviewReason: "partial_period" }),
      draft({ reviewReason: "variable_amount" }),
      draft({ reviewReason: "negative_total" }),
    ];
    const result = compute({ drafts }).desired;
    expect(result.map((a) => a.severity)).toEqual(["warning", "warning", "warning"]);
    expect(result.map((a) => (a.data as { reviewReason: string }).reviewReason)).toEqual([
      "partial_period",
      "variable_amount",
      "negative_total",
    ]);
    expect(result[0]).toMatchObject({
      type: "installment_draft",
      installmentId: drafts[0]!.id,
      dedupeKey: alertDedupeKey.installmentDraft(drafts[0]!.id),
      data: { periodMonth: "2026-03-01" },
    });
  });

  it("O-39 · un borrador de un mes anterior sigue alertando, en critical (cuota atrasada sin emitir)", () => {
    const old = draft({ periodMonth: "2026-02-01" });
    const older = draft({ periodMonth: "2025-11-01", reviewReason: "negative_total" });
    const current = draft({ periodMonth: "2026-03-01" });
    const result = compute({ drafts: [old, older, current] }).desired;
    expect(result.map((a) => [a.installmentId, a.severity])).toEqual([
      [old.id, "critical"],
      [older.id, "critical"],
      [current.id, "warning"],
    ]);
    expect(result[0]).toMatchObject({
      data: { periodMonth: "2026-02-01", reviewReason: "variable_amount" },
    });
  });

  it("un borrador de un mes futuro no genera alerta (todavia no le toca)", () => {
    expect(compute({ drafts: [draft({ periodMonth: "2026-04-01" })] }).desired).toEqual([]);
  });

  it("al cambiar de mes, la misma alerta pasa de warning a critical (misma clave)", () => {
    const d = draft({ periodMonth: "2026-03-01" });
    const march = compute({ drafts: [d] }).desired;
    const april = compute({ drafts: [d], today: "2026-04-02" }).desired;
    expect(march[0]).toMatchObject({ severity: "warning" });
    expect(april[0]).toMatchObject({ severity: "critical", dedupeKey: march[0]!.dedupeKey });
  });
});

describe("computeDesiredAlerts · datos estrictos y sin datos personales (L21-15, SEC-30)", () => {
  it("cada alerta deseada cumple el schema estricto de su tipo y solo lleva numeros, fechas y codigos", () => {
    const { desired, invalid } = compute({
      adjustments: [adjustment(), adjustment({ status: "proposed" })],
      endingContracts: [ending()],
      drafts: [draft()],
    });
    expect(invalid).toBe(0);
    expect(desired).toHaveLength(4);
    for (const alert of desired) {
      expect(ALERT_DATA_SCHEMAS[alert.type].safeParse(alert.data).success).toBe(true);
      for (const value of Object.values(alert.data)) {
        expect(["number", "string"]).toContain(typeof value);
      }
      // La unica cadena de texto posible es una fecha YYYY-MM-DD o un codigo cerrado: nunca un nombre.
      for (const value of Object.values(alert.data)) {
        if (typeof value === "string") {
          expect(value).toMatch(
            /^\d{4}-\d{2}-\d{2}$|^(partial_period|variable_amount|negative_total)$/,
          );
        }
      }
    }
  });

  it("el schema rechaza una clave de mas (un nombre) o un texto libre", () => {
    expect(
      ALERT_DATA_SCHEMAS.contract_ending.safeParse({
        endDate: "2026-05-20",
        daysToEnd: 66,
        lesseeName: "Juan Perez",
      }).success,
    ).toBe(false);
    expect(
      ALERT_DATA_SCHEMAS.installment_draft.safeParse({
        periodMonth: "2026-03-01",
        reviewReason: "Juan Perez",
      }).success,
    ).toBe(false);
  });

  it("un dato fuera de rango se cuenta como invalido y no se escribe", () => {
    // Un ajuste con un periodo que no es el dia 1 no cumple `PeriodMonthSchema`.
    const bad = adjustment({ effectivePeriod: "2026-04-02" });
    const result = compute({ adjustments: [bad] });
    expect(result.desired).toEqual([]);
    expect(result.invalid).toBe(1);
  });
});

describe("planAlertActions (L21-10, L21-11)", () => {
  const desiredOf = (over: Partial<DesiredAlert> = {}): DesiredAlert => ({
    type: "contract_ending",
    dedupeKey: alertDedupeKey.contractEnding(randomUUID()),
    severity: "info",
    contractId: randomUUID(),
    personId: null,
    installmentId: null,
    data: { endDate: "2026-05-20", daysToEnd: 66 },
    ...over,
  });
  const existingOf = (d: DesiredAlert, over: Partial<ManagedAlertRow> = {}): ManagedAlertRow => ({
    id: randomUUID(),
    dedupeKey: d.dedupeKey,
    type: d.type,
    severity: d.severity,
    status: "open",
    data: d.data,
    createdAt: new Date("2026-03-01T12:00:00Z"),
    ...over,
  });

  it("sin alerta previa: alta", () => {
    const d = desiredOf();
    expect(planAlertActions([], [d])).toEqual([{ kind: "insert", alert: d }]);
  });

  it("IDEMPOTENCIA: una alerta abierta igual a la deseada no genera ninguna accion (aunque el JSON tenga otro orden de claves)", () => {
    const d = desiredOf();
    const reordered = { daysToEnd: 66, endDate: "2026-05-20" };
    expect(planAlertActions([existingOf(d, { data: reordered })], [d])).toEqual([]);
  });

  it("abierta con otra severidad o datos: se actualiza (la severidad sube con los dias)", () => {
    const d = desiredOf({ severity: "warning", data: { endDate: "2026-05-20", daysToEnd: 30 } });
    const current = existingOf(desiredOf({ ...d, severity: "info" }), {
      data: { endDate: "2026-05-20", daysToEnd: 31 },
    });
    expect(planAlertActions([current], [d])).toEqual([
      {
        kind: "change",
        id: current.id,
        status: "open",
        severity: "warning",
        data: d.data,
        reopened: false,
      },
    ]);
    const sameSeverityOtherData = existingOf(d, { data: { endDate: "2026-05-20", daysToEnd: 31 } });
    expect(planAlertActions([sameSeverityOtherData], [d])).toEqual([
      {
        kind: "change",
        id: sameSeverityOtherData.id,
        status: "open",
        severity: "warning",
        data: d.data,
        reopened: false,
      },
    ]);
  });

  it("resuelta cuya condicion volvio: se reabre y cuenta como nueva", () => {
    const d = desiredOf();
    const current = existingOf(d, { status: "resolved" });
    expect(planAlertActions([current], [d])).toEqual([
      {
        kind: "change",
        id: current.id,
        status: "open",
        severity: "info",
        data: d.data,
        reopened: true,
      },
    ]);
  });

  it("L21-11 · descartada: con la misma severidad (o menor) NO reaparece; si sube, si", () => {
    const warning = desiredOf({ severity: "warning" });
    const dismissedAtWarning = existingOf(warning, { status: "dismissed" });
    expect(planAlertActions([dismissedAtWarning], [warning])).toEqual([]);
    expect(planAlertActions([dismissedAtWarning], [{ ...warning, severity: "info" }])).toEqual([]);
    expect(planAlertActions([dismissedAtWarning], [{ ...warning, severity: "critical" }])).toEqual([
      {
        kind: "change",
        id: dismissedAtWarning.id,
        status: "open",
        severity: "critical",
        data: warning.data,
        reopened: true,
      },
    ]);
  });

  it("abierta cuya condicion ya no se cumple: se resuelve; una descartada o ya resuelta no se toca", () => {
    const a = existingOf(desiredOf(), { status: "open" });
    const b = existingOf(desiredOf(), { status: "dismissed" });
    const c = existingOf(desiredOf(), { status: "resolved" });
    expect(planAlertActions([a, b, c], [])).toEqual([{ kind: "resolve", id: a.id }]);
  });
});
