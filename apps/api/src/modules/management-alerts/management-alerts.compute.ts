import {
  adjustmentBlocksInstallment,
  adjustmentPendingIndexSeverity,
  adjustmentProposedSeverity,
  alertDedupeKey,
  contractEndingSeverity,
  isAdjustmentLeadReached,
  localDaysBetween,
  parseAlertData,
  periodMonthOf,
  shouldReopenDismissedAlert,
  type AlertSeverity,
} from "@smartprop/shared";
import type {
  DraftInstallmentRow,
  EndingContractRow,
  ManagedAlertRow,
  NewAlert,
  OpenAdjustmentRow,
  OverdueInstallmentRow,
} from "../../db/repositories/management/alerts.repository.js";
import { computeOverdueAlerts } from "./overdue.js";
// --- GM6-06 ---
import type { OwnerBalanceRow } from "../../db/repositories/management/owners-balance.repository.js";
import type { CoverageSnapshot } from "../../db/repositories/management/coverage.queries.js";
import { computeCoverageAlerts } from "./coverage.js";
import { computeUnsettledAlerts } from "./unsettled.js";
// --- fin GM6-06 ---

/**
 * Condiciones de las alertas de gestion de GM3-06 (L21-04, L21-05, L21-06, L21-08) y de mora de GM4-07 (L21-02, L21-03, en
 * `overdue.ts`). Funciones PURAS: «hoy» llega como argumento (dia local del tenant, con el `Clock` inyectado) y nada lee la base.
 * Cada condicion se convierte en una alerta DESEADA con su `dedupeKey`, severidad y `data` estricto (solo numeros, fechas y codigos
 * cerrados, validados con el schema de `packages/shared`). Propietarios sin liquidar y cobertura (L21-07, L21-09; GM6-06) viven en `unsettled.ts` y `coverage.ts`.
 */

/** Una alerta que HOY deberia existir abierta. */
export type DesiredAlert = NewAlert;

export interface ComputeInput {
  today: string;
  /** `ManagementSettings.adjustmentLeadDays`: desde cuantos dias antes del periodo se avisa del ajuste. */
  adjustmentLeadDays: number;
  /** `ManagementSettings.contractEndAlertDays`. */
  contractEndAlertDays: number;
  adjustments: readonly OpenAdjustmentRow[];
  endingContracts: readonly EndingContractRow[];
  drafts: readonly DraftInstallmentRow[];
  /** Cuotas vencidas con capital impago (mora, GM4-07). Sin este dato no se calcula mora. */
  overdue?: readonly OverdueInstallmentRow[];
  // --- GM6-06 ---
  /** `ManagementSettings.unsettledOwnerAlertDays` (L21-07). Sin `unsettled` no se calcula. */
  unsettledOwnerAlertDays?: number;
  /** Propietarios con saldo `2.1` positivo (L21-07). */
  unsettled?: readonly OwnerBalanceRow[];
  /** Fotos de cobertura de terceros por moneda (L21-09). Sin este dato no se calcula (y no se resuelve nada a ciegas). */
  coverage?: readonly CoverageSnapshot[];
  // --- fin GM6-06 ---
  /** Alertas ya existentes (los dias que lleva propuesto un ajuste salen de la fecha de alta de su alerta). */
  existing: readonly ManagedAlertRow[];
  /** Dia local de un instante (la zona horaria del tenant). */
  dayOf: (instant: Date) => string;
}

export interface ComputeResult {
  desired: DesiredAlert[];
  /** Alertas cuyo `data` no paso el schema estricto: no se escriben (y el dia no se da por hecho). */
  invalid: number;
}

export function computeDesiredAlerts(input: ComputeInput): ComputeResult {
  const desired: DesiredAlert[] = [];
  let invalid = 0;
  const push = (alert: DesiredAlert): void => {
    try {
      // Una clave de mas (un nombre, un email) o un valor fuera de rango no entra: ni por un bug de este calculo.
      desired.push({ ...alert, data: parseAlertData(alert.type, alert.data) });
    } catch {
      invalid += 1;
    }
  };

  const createdByKey = new Map(input.existing.map((a) => [a.dedupeKey, a.createdAt] as const));

  // L21-04 y L21-05: ajustes sin resolver dentro de la anticipacion configurada.
  for (const adjustment of input.adjustments) {
    if (
      !isAdjustmentLeadReached(adjustment.effectivePeriod, input.today, input.adjustmentLeadDays)
    ) {
      continue;
    }
    const blocksInstallment = adjustmentBlocksInstallment(adjustment.effectivePeriod, input.today);
    const daysToPeriod = localDaysBetween(input.today, adjustment.effectivePeriod);
    const base = {
      contractId: adjustment.contractId,
      personId: adjustment.lesseeId,
      installmentId: null,
    };
    if (adjustment.status === "pending_index") {
      push({
        ...base,
        type: "adjustment_pending_index",
        dedupeKey: alertDedupeKey.adjustmentPendingIndex(adjustment.id),
        severity: adjustmentPendingIndexSeverity({ blocksInstallment }),
        data: { effectivePeriod: adjustment.effectivePeriod, daysToPeriod },
      });
    } else {
      const key = alertDedupeKey.adjustmentProposed(adjustment.id);
      // `RentAdjustment` no guarda cuando paso a `proposed`: se cuenta desde el alta de su alerta (el dia local, no el UTC).
      const created = createdByKey.get(key);
      const daysProposed = created
        ? Math.max(0, localDaysBetween(input.dayOf(created), input.today))
        : 0;
      push({
        ...base,
        type: "adjustment_proposed",
        dedupeKey: key,
        severity: adjustmentProposedSeverity({ blocksInstallment, daysProposed }),
        data: { effectivePeriod: adjustment.effectivePeriod, daysToPeriod, daysProposed },
      });
    }
  }

  // L21-06: contratos que terminan dentro de `contractEndAlertDays`.
  for (const contract of input.endingContracts) {
    const daysToEnd = localDaysBetween(input.today, contract.endDate);
    if (daysToEnd < 0 || daysToEnd > input.contractEndAlertDays) continue;
    push({
      type: "contract_ending",
      dedupeKey: alertDedupeKey.contractEnding(contract.id),
      severity: contractEndingSeverity(daysToEnd),
      contractId: contract.id,
      personId: contract.lesseeId,
      installmentId: null,
      data: { endDate: contract.endDate, daysToEnd },
    });
  }

  // L21-08, O-37 y O-39: cuotas en borrador que requieren revision (tambien `negative_total`), de cualquier mes hasta el actual.
  // `warning` en el mes en curso; `critical` en meses anteriores (la cuota esta atrasada sin emitir). Las de meses futuros no.
  const currentMonth = periodMonthOf(input.today);
  for (const draft of input.drafts) {
    if (draft.periodMonth > currentMonth) continue;
    push({
      type: "installment_draft",
      dedupeKey: alertDedupeKey.installmentDraft(draft.id),
      severity: draft.periodMonth < currentMonth ? "critical" : "warning",
      contractId: draft.contractId,
      personId: draft.lesseeId,
      installmentId: draft.id,
      data: { periodMonth: draft.periodMonth, reviewReason: draft.reviewReason },
    });
  }

  // --- GM4-07 --- L21-02: mora (cuotas emitidas o parciales vencidas).
  const overdue = computeOverdueAlerts(input.overdue ?? [], input.today);
  desired.push(...overdue.desired);
  invalid += overdue.invalid;
  // --- fin GM4-07 ---

  // --- GM6-06 --- L21-07: propietarios con saldo a pagar sin liquidar; L21-09: cobertura de terceros negativa.
  if (input.unsettled !== undefined && input.unsettledOwnerAlertDays !== undefined) {
    const unsettled = computeUnsettledAlerts(
      input.unsettled,
      input.today,
      input.unsettledOwnerAlertDays,
    );
    desired.push(...unsettled.desired);
    invalid += unsettled.invalid;
  }
  if (input.coverage !== undefined) {
    const coverage = computeCoverageAlerts(input.coverage);
    desired.push(...coverage.desired);
    invalid += coverage.invalid;
  }
  // --- fin GM6-06 ---

  return { desired, invalid };
}

export type AlertAction =
  | { kind: "insert"; alert: DesiredAlert }
  | {
      kind: "change";
      id: string;
      status: "open";
      severity: AlertSeverity;
      data: Record<string, unknown>;
      /** Pasa de `resolved` o `dismissed` a `open`: cuenta como alerta nueva para el resumen por email. */
      reopened: boolean;
    }
  | { kind: "resolve"; id: string };

function sortKeys(value: unknown): unknown {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, inner]) => [key, sortKeys(inner)]),
  );
}

const sameData = (a: unknown, b: unknown): boolean =>
  JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));

/**
 * Diferencia entre lo que existe y lo que hoy deberia existir (L21-10, L21-11). Una segunda corrida con las mismas condiciones
 * devuelve una lista VACIA (idempotente):
 *  - sin alerta: alta;
 *  - `open` con otra severidad o datos: se actualiza (la severidad puede subir con los dias, o bajar);
 *  - `resolved` cuya condicion volvio: se reabre;
 *  - `dismissed`: reaparece SOLO si la severidad sube respecto de la que tenia al descartarla; si no, no se toca;
 *  - `open` administrada por el job cuya condicion ya no se cumple: pasa a `resolved`.
 * Solo las de los tipos administrados por el job (`MANAGED_ALERT_TYPES`) entran en `existing` y se resuelven aca.
 */
export function planAlertActions(
  existing: readonly ManagedAlertRow[],
  desired: readonly DesiredAlert[],
): AlertAction[] {
  const actions: AlertAction[] = [];
  const byKey = new Map(existing.map((alert) => [alert.dedupeKey, alert] as const));
  const desiredKeys = new Set<string>();

  for (const alert of desired) {
    desiredKeys.add(alert.dedupeKey);
    const current = byKey.get(alert.dedupeKey);
    if (current === undefined) {
      actions.push({ kind: "insert", alert });
    } else if (current.status === "open") {
      if (current.severity !== alert.severity || !sameData(current.data, alert.data)) {
        actions.push({
          kind: "change",
          id: current.id,
          status: "open",
          severity: alert.severity,
          data: alert.data,
          reopened: false,
        });
      }
    } else if (current.status === "resolved") {
      actions.push({
        kind: "change",
        id: current.id,
        status: "open",
        severity: alert.severity,
        data: alert.data,
        reopened: true,
      });
    } else if (shouldReopenDismissedAlert(current.severity, alert.severity)) {
      actions.push({
        kind: "change",
        id: current.id,
        status: "open",
        severity: alert.severity,
        data: alert.data,
        reopened: true,
      });
    }
  }

  for (const current of existing) {
    if (current.status === "open" && !desiredKeys.has(current.dedupeKey)) {
      actions.push({ kind: "resolve", id: current.id });
    }
  }
  return actions;
}
