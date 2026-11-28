import { alertDedupeKey, ALERT_DATA_SCHEMAS } from "@smartprop/shared";
import { describe, expect, it } from "vitest";
import type {
  ManagedAlertRow,
  OverdueInstallmentRow,
} from "../../db/repositories/management/alerts.repository.js";
import { computeDesiredAlerts, planAlertActions } from "./management-alerts.compute.js";
import { computeOverdueAlerts } from "./overdue.js";

/** Mora (L21-02, L21-03; GM4-07): condiciones PURAS de las alertas `overdue` y su ciclo con `planAlertActions`. */

const INSTALLMENT = "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f";
const CONTRACT = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const LESSEE = "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";

const row = (over: Partial<OverdueInstallmentRow> = {}): OverdueInstallmentRow => ({
  id: INSTALLMENT,
  contractId: CONTRACT,
  lesseeId: LESSEE,
  dueDate: "2026-08-10",
  unpaidAmount: 50_000_000,
  currency: "ARS",
  ...over,
});

describe("computeOverdueAlerts (L21-02)", () => {
  it("el dia del vencimiento todavia no es mora; el siguiente si, con 1 dia de atraso y severidad warning", () => {
    expect(computeOverdueAlerts([row()], "2026-08-10")).toEqual({ desired: [], invalid: 0 });
    expect(computeOverdueAlerts([row()], "2026-08-09")).toEqual({ desired: [], invalid: 0 });
    const { desired, invalid } = computeOverdueAlerts([row()], "2026-08-11");
    expect(invalid).toBe(0);
    expect(desired).toEqual([
      {
        type: "overdue",
        dedupeKey: `overdue:${INSTALLMENT}`,
        severity: "warning",
        contractId: CONTRACT,
        personId: LESSEE,
        installmentId: INSTALLMENT,
        data: { daysOverdue: 1, amount: 50_000_000, currency: "ARS" },
      },
    ]);
    expect(desired[0]!.dedupeKey).toBe(alertDedupeKey.overdue(INSTALLMENT));
  });

  it("warning de 1 a 30 dias y critical desde 31 (limites exactos)", () => {
    const severityAt = (today: string) => computeOverdueAlerts([row()], today).desired[0]?.severity;
    expect(severityAt("2026-09-09")).toBe("warning"); // 30 dias
    expect(severityAt("2026-09-10")).toBe("critical"); // 31 dias
    expect(severityAt("2027-03-01")).toBe("critical");
  });

  it("los dias cruzan el cambio de mes y de año por dia calendario local", () => {
    const [alert] = computeOverdueAlerts([row({ dueDate: "2026-12-28" })], "2027-01-03").desired;
    expect(alert!.data).toMatchObject({ daysOverdue: 6 });
  });

  it("data lleva SOLO dias, monto y moneda (sin nombres ni IDs de personas) y pasa el schema estricto", () => {
    const [alert] = computeOverdueAlerts(
      [row({ currency: "USD", unpaidAmount: 123_456 })],
      "2026-08-20",
    ).desired;
    expect(Object.keys(alert!.data).sort()).toEqual(["amount", "currency", "daysOverdue"]);
    expect(ALERT_DATA_SCHEMAS.overdue.safeParse(alert!.data).success).toBe(true);
    expect(JSON.stringify(alert!.data)).not.toContain(LESSEE);
    expect(JSON.stringify(alert!.data)).not.toContain(CONTRACT);
  });

  it("un saldo que no pasa el schema (negativo o decimal) no escribe la alerta y se cuenta como invalida", () => {
    expect(computeOverdueAlerts([row({ unpaidAmount: -1 })], "2026-08-20")).toEqual({
      desired: [],
      invalid: 1,
    });
    expect(computeOverdueAlerts([row({ unpaidAmount: 10.5 })], "2026-08-20")).toEqual({
      desired: [],
      invalid: 1,
    });
  });

  it("una alerta por cuota, en el orden recibido", () => {
    const other = "11111111-1111-4111-8111-111111111111";
    const { desired } = computeOverdueAlerts(
      [row(), row({ id: other, dueDate: "2026-07-01", unpaidAmount: 7 })],
      "2026-08-20",
    );
    expect(desired.map((a) => a.installmentId)).toEqual([INSTALLMENT, other]);
    expect(desired.map((a) => a.severity)).toEqual(["warning", "critical"]);
  });
});

const existing = (over: Partial<ManagedAlertRow> = {}): ManagedAlertRow => ({
  id: "22222222-2222-4222-8222-222222222222",
  dedupeKey: `overdue:${INSTALLMENT}`,
  type: "overdue",
  severity: "warning",
  status: "open",
  data: { daysOverdue: 1, amount: 50_000_000, currency: "ARS" },
  createdAt: new Date("2026-08-11T10:00:00Z"),
  ...over,
});

const plan = (today: string, rows: OverdueInstallmentRow[], current: ManagedAlertRow[]) => {
  const { desired } = computeDesiredAlerts({
    today,
    adjustmentLeadDays: 30,
    contractEndAlertDays: 60,
    adjustments: [],
    endingContracts: [],
    drafts: [],
    overdue: rows,
    existing: current,
    dayOf: (instant) => instant.toISOString().slice(0, 10),
  });
  return planAlertActions(current, desired);
};

describe("ciclo de la alerta de mora con planAlertActions (L21-02, L21-03, L21-10, L21-11)", () => {
  it("sin alerta previa: alta", () => {
    expect(plan("2026-08-11", [row()], [])).toMatchObject([{ kind: "insert" }]);
  });

  it("misma condicion y mismos datos el mismo dia: no cambia nada (idempotente)", () => {
    expect(plan("2026-08-11", [row()], [existing()])).toEqual([]);
  });

  it("al dia siguiente suben los dias: una actualizacion, no un duplicado", () => {
    const actions = plan("2026-08-12", [row()], [existing()]);
    expect(actions).toEqual([
      {
        kind: "change",
        id: existing().id,
        status: "open",
        severity: "warning",
        data: { daysOverdue: 2, amount: 50_000_000, currency: "ARS" },
        reopened: false,
      },
    ]);
  });

  it("cobro parcial: baja el monto y la alerta sigue abierta", () => {
    const actions = plan("2026-08-11", [row({ unpaidAmount: 30_000_000 })], [existing()]);
    expect(actions).toMatchObject([
      { kind: "change", data: { amount: 30_000_000 }, reopened: false },
    ]);
  });

  it("al llegar a 31 dias la severidad sube a critical", () => {
    const actions = plan("2026-09-10", [row()], [existing()]);
    expect(actions).toMatchObject([{ kind: "change", severity: "critical" }]);
  });

  it("la cuota se cobro o se anulo (ya no viene vencida): la alerta abierta se resuelve", () => {
    expect(plan("2026-08-12", [], [existing()])).toEqual([{ kind: "resolve", id: existing().id }]);
  });

  it("una resuelta no se toca mientras la cuota siga cancelada; si la reversa la deja vencida de nuevo, se reabre", () => {
    expect(plan("2026-08-12", [], [existing({ status: "resolved" })])).toEqual([]);
    expect(plan("2026-08-12", [row()], [existing({ status: "resolved" })])).toMatchObject([
      { kind: "change", status: "open", reopened: true },
    ]);
  });

  it("una descartada reaparece solo si la severidad sube", () => {
    expect(plan("2026-08-20", [row()], [existing({ status: "dismissed" })])).toEqual([]);
    expect(plan("2026-09-10", [row()], [existing({ status: "dismissed" })])).toMatchObject([
      { kind: "change", severity: "critical", reopened: true },
    ]);
  });
});
