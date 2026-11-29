import {
  ALERT_SEVERITIES,
  ALERT_TYPES,
  type AlertSeverity,
  type AlertStatus,
  type AlertType,
} from "../../enums/management/alert.enums.js";
import type { ManagementCurrency } from "../../enums/management/ledger-currency.enum.js";
import { z } from "zod";
import type { LocalDay } from "../common/local-day.js";

/**
 * Reglas de las alertas de gestión (I12, L21, modelo-datos §8.3.8). Funciones puras: «hoy» y la hora local llegan
 * como argumento. El job `management-alerts` (GM3-06) y el panel usan las mismas.
 */

// ---------------------------------------------------------------------------------------------------------------
// Severidad
// ---------------------------------------------------------------------------------------------------------------

export const ALERT_SEVERITY_RANK: Readonly<Record<AlertSeverity, number>> = {
  info: 0,
  warning: 1,
  critical: 2,
};

/**
 * Una alerta descartada **reaparece solo si la severidad sube** (L21-11): `true` si `next` es más grave que la
 * severidad que tenía al descartarla.
 */
export function shouldReopenDismissedAlert(previous: AlertSeverity, next: AlertSeverity): boolean {
  return ALERT_SEVERITY_RANK[next] > ALERT_SEVERITY_RANK[previous];
}

/** Desde cuántos días de atraso una cuota vencida es `critical` (L21-02): 1 a 30 días `warning`, 31 o más `critical`. */
export const OVERDUE_CRITICAL_FROM_DAYS = 31;
/** Días hasta el fin de un contrato desde los que la alerta pasa de `info` a `warning` (L21-06). */
export const CONTRACT_ENDING_WARNING_WITHIN_DAYS = 30;
/** Días sin confirmar desde los que un ajuste `proposed` pasa de `info` a `warning` (L21-05). */
export const ADJUSTMENT_PROPOSED_WARNING_AFTER_DAYS = 7;

/** Severidad de una cuota vencida, o `null` si no está vencida (`daysOverdue < 1`). */
export function overdueSeverity(daysOverdue: number): AlertSeverity | null {
  if (!Number.isInteger(daysOverdue)) throw new RangeError("Los días de atraso no son válidos");
  if (daysOverdue < 1) return null;
  return daysOverdue >= OVERDUE_CRITICAL_FROM_DAYS ? "critical" : "warning";
}

/** Ajuste `pending_index`: `warning`; `critical` si el período ya empezó y la cuota está bloqueada (L21-04). */
export function adjustmentPendingIndexSeverity(input: {
  blocksInstallment: boolean;
}): AlertSeverity {
  return input.blocksInstallment ? "critical" : "warning";
}

/**
 * Ajuste `proposed` sin confirmar: `info`; `warning` a los 7 días; `critical` si bloquea la cuota (L21-05).
 * `daysProposed` son los días desde que se propuso (el diseño no fija el origen: la API usa la fecha de alta de la
 * alerta, porque `RentAdjustment` no guarda cuándo pasó a `proposed`).
 */
export function adjustmentProposedSeverity(input: {
  blocksInstallment: boolean;
  daysProposed: number;
}): AlertSeverity {
  if (input.blocksInstallment) return "critical";
  return input.daysProposed >= ADJUSTMENT_PROPOSED_WARNING_AFTER_DAYS ? "warning" : "info";
}

/** Contrato que termina dentro de `contractEndAlertDays`: `info`; `warning` a 30 días o menos (L21-06). */
export function contractEndingSeverity(daysToEnd: number): AlertSeverity {
  return daysToEnd <= CONTRACT_ENDING_WARNING_WITHIN_DAYS ? "warning" : "info";
}

/**
 * Propietario con saldo `2.1` positivo y sin liquidación hace **más de** `thresholdDays` días
 * (`ManagementSettings.unsettledOwnerAlertDays`): `warning` (L21-07). `null` si todavía no pasó el plazo. El origen
 * del conteo de días lo fija la API (`daysUnsettled`): con el plazo igual al conteo todavía no alerta.
 */
export function ownerUnsettledSeverity(input: {
  daysUnsettled: number;
  thresholdDays: number;
}): AlertSeverity | null {
  if (!Number.isInteger(input.daysUnsettled) || !Number.isInteger(input.thresholdDays)) {
    throw new RangeError("Los días no son válidos");
  }
  return input.daysUnsettled > input.thresholdDays ? "warning" : null;
}

/**
 * Cobertura de fondos de terceros negativa (INV-07; O-49 y O-66): `critical` mientras falte plata (`deficit > 0`),
 * una alerta por moneda. `null` si no hay déficit. Una alerta descartada no se reabre: la severidad no puede subir
 * por encima de `critical` (`shouldReopenDismissedAlert`).
 */
export function coverageDeficitSeverity(deficit: bigint | number): AlertSeverity | null {
  if (typeof deficit === "number" && !Number.isSafeInteger(deficit)) {
    throw new RangeError("El déficit no es válido");
  }
  return deficit > 0 ? "critical" : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Claves de deduplicación
// ---------------------------------------------------------------------------------------------------------------

const IdSchema = z.uuid("El identificador no es válido");

function key(prefix: string, ...parts: string[]): string {
  const [id, ...rest] = parts;
  IdSchema.parse(id);
  return [prefix, id, ...rest].join(":");
}

/**
 * `Alert.dedupeKey` (`UNIQUE (tenantId, dedupeKey)`): el job hace `UPSERT`, así corre cualquier cantidad de veces
 * sin duplicar (L21-10). Solo UUID y etiquetas, nunca texto libre ni datos personales.
 */
export const alertDedupeKey = {
  overdue: (installmentId: string) => key("overdue", installmentId),
  adjustmentPendingIndex: (adjustmentId: string) => key("adjustment_pending_index", adjustmentId),
  adjustmentProposed: (adjustmentId: string) => key("adjustment_proposed", adjustmentId),
  contractEnding: (contractId: string) => key("contract_ending", contractId),
  ownerUnsettled: (personId: string, currency: ManagementCurrency) =>
    key("owner_unsettled", personId, currency),
  installmentDraft: (installmentId: string) => key("installment_draft", installmentId),
  coverageDeficit: (currency: ManagementCurrency) => `coverage_deficit:${currency}`,
} as const;

// ---------------------------------------------------------------------------------------------------------------
// Corrida diaria y resumen por email
// ---------------------------------------------------------------------------------------------------------------

/** Hora local desde la que `management-alerts` actúa (L21: a partir de las 07:00 locales). */
export const ALERTS_JOB_START_HOUR = 7;

/**
 * `true` si el job diario de un tenant debe actuar: ya es la hora de inicio local y todavía no corrió **ese día
 * local** (`lastRunOn` es `ManagementSettings.alertsLastRunOn` o `adjustmentsLastRunOn`). `adjustments-prepare`
 * usa `startHour = 0` (una vez por día local); `management-alerts`, `ALERTS_JOB_START_HOUR`. Cada tenant corre a
 * sus horas locales (L21-14).
 */
export function isDailyJobDue(input: {
  localDay: LocalDay;
  localHour: number;
  lastRunOn: LocalDay | null;
  startHour: number;
}): boolean {
  if (!Number.isInteger(input.localHour) || input.localHour < 0 || input.localHour > 23) {
    throw new RangeError("La hora local no es válida");
  }
  if (input.lastRunOn !== null && input.lastRunOn >= input.localDay) return false;
  return input.localHour >= input.startHour;
}

/**
 * El resumen diario por email se envía si está activado y hay alertas nuevas o críticas abiertas (L21 G; L21-13).
 */
export function shouldSendAlertsDigest(input: {
  alertDigestEnabled: boolean;
  newAlertsCount: number;
  openCriticalCount: number;
}): boolean {
  return input.alertDigestEnabled && (input.newAlertsCount > 0 || input.openCriticalCount > 0);
}

// ---------------------------------------------------------------------------------------------------------------
// Conteos y rótulos
// ---------------------------------------------------------------------------------------------------------------

export type AlertCountsBySeverity = Record<AlertSeverity, number>;
export type AlertCountsByType = Record<AlertType, number>;

export interface AlertCounts {
  readonly total: number;
  readonly bySeverity: AlertCountsBySeverity;
  readonly byType: AlertCountsByType;
}

/** Cuenta las alertas **abiertas** por severidad y por tipo (`GET /alerts/summary` y el resumen por email). */
export function summarizeAlerts(
  alerts: readonly { type: AlertType; severity: AlertSeverity; status: AlertStatus }[],
): AlertCounts {
  const bySeverity = Object.fromEntries(
    ALERT_SEVERITIES.map((s) => [s, 0]),
  ) as AlertCountsBySeverity;
  const byType = Object.fromEntries(ALERT_TYPES.map((t) => [t, 0])) as AlertCountsByType;
  let total = 0;
  for (const alert of alerts) {
    if (alert.status !== "open") continue;
    total += 1;
    bySeverity[alert.severity] += 1;
    byType[alert.type] += 1;
  }
  return { total, bySeverity, byType };
}

/** Rótulos en español de los tipos de alerta (panel y resumen por email: una sola definición). */
export const ALERT_TYPE_LABELS: Readonly<Record<AlertType, string>> = {
  overdue: "Cuotas vencidas",
  adjustment_pending_index: "Ajustes a la espera de un índice",
  adjustment_proposed: "Ajustes por confirmar",
  contract_ending: "Contratos por vencer",
  owner_unsettled: "Propietarios sin liquidar",
  installment_draft: "Cuotas en borrador",
  coverage_deficit: "Fondos de terceros insuficientes",
};

export const ALERT_SEVERITY_LABELS: Readonly<Record<AlertSeverity, string>> = {
  info: "Informativa",
  warning: "Atención",
  critical: "Crítica",
};
