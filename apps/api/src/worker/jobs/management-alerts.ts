import { ALERTS_JOB_START_HOUR, isDailyJobDue } from "@smartprop/shared";
import type { Sequelize } from "sequelize";
import { TenantModel } from "../../db/models/tenant.model.js";
import { createAlertsRepository } from "../../db/repositories/management/alerts.repository.js";
// --- GM6-06 ---
import { createCoverageQueries } from "../../db/repositories/management/coverage.queries.js";
import { createOwnersBalanceQueries } from "../../db/repositories/management/owners-balance.repository.js";
// --- fin GM6-06 ---
import { createManagementSettingsRepository } from "../../db/repositories/management/management-settings.repository.js";
import { INDEX_TIMEZONE, missingIndexValues, notifyMissingIndexValues } from "./index-sync.js";
import { createEffectiveFeatureReader } from "../../modules/billing/billing.features.js";
import { MANAGEMENT_FEATURE } from "../../modules/management/management.registry.js";
import { createManagementAlertsRun } from "../../modules/management-alerts/management-alerts.run.js";
import { localDay, type Clock } from "../../shared/clock/index.js";
import type { ErrorRecorder } from "../../shared/errorlog/index.js";
import type { RunnerLogger } from "../../shared/outbox/index.js";
import { sanitizeError } from "../../shared/outbox/index.js";
import {
  requireContext,
  withSystemContext,
  withTenantContext,
} from "../../shared/tenancy/index.js";

export interface ManagementAlertsJobDeps {
  sequelize: Sequelize;
  errorLog?: ErrorRecorder;
  logger?: RunnerLogger;
}

export interface ManagementAlertsSummary {
  /** Tenants listados (activos o con pago atrasado). */
  tenants: number;
  /** Tenants sin la feature `management`: no se tocan. */
  skippedNoFeature: number;
  /** Tenants a los que todavia no les toca (antes de las 07:00 locales o ya corrieron ese dia local; L21-01). */
  skippedNotDue: number;
  /** Tenants que corrieron en esta pasada. */
  processed: number;
  created: number;
  updated: number;
  reopened: number;
  resolved: number;
  /** Resumenes por email encolados. */
  digestsEnqueued: number;
  /** Alertas con `data` invalido (no se escribieron; el tenant se reintenta en la proxima corrida). */
  invalidAlerts: number;
  /** Tenants cuya transaccion fallo entera. */
  tenantErrors: number;
  /** Valores de indice esperados (O-35) que faltan hoy, a nivel global (solo se calcula si algun tenant corrio). */
  missingIndexValues: number;
}

/** El job corre cada 30 minutos y actua una vez por dia local y tenant, a partir de las 07:00 locales (arquitectura «Jobs»). */
export const MANAGEMENT_ALERTS_INTERVAL_MS = 30 * 60_000;

/** Estados de tenant que se procesan (como las cuotas y los ajustes): uno suspendido, cancelado o purgado se omite. */
const PROCESSED_TENANT_STATUSES: ReadonlySet<string> = new Set(["active", "past_due"]);

/** Hora local (0 a 23) de un instante en una zona horaria. */
function localHour(date: Date, timezone: string): number {
  const hour = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hourCycle: "h23",
    hour: "2-digit",
  })
    .formatToParts(date)
    .find((part) => part.type === "hour")?.value;
  return Number(hour);
}

/**
 * CRON `management-alerts` (L21, D47, GM3-06): calcula las alertas de gestion de cada tenant y encola el resumen por email.
 * `system` solo LISTA los tenants (`Tenant.id`, `timezone`, `status`); cada uno con la feature `management` se trabaja en SU
 * transaccion con su `app.tenant_id` y RLS (SEC-09, SEC-12). Actua a partir de las 07:00 LOCALES y una sola vez por dia local
 * (`ManagementSettings.alertsLastRunOn`, que se marca en la misma transaccion que las alertas; L21-01, L21-14). IDEMPOTENTE: correrlo
 * dos veces no duplica ni cambia nada (L21-10) y el email lleva una clave por tenant y dia local. Reloj inyectado. Un tenant que
 * falla no frena a los demas; el log y el `ErrorLog` llevan solo IDs y codigos fijos, nunca montos, nombres ni mensajes de la base.
 *
 * Calcula ajuste proximo o propuesto sin confirmar, indice faltante (un ajuste `pending_index`, O-35), contrato por vencer, cuota
 * en borrador, mora (GM4-07), propietarios sin liquidar (L21-07) y cobertura de terceros negativa (L21-09; GM6-06).
 */
export async function runManagementAlerts(
  deps: ManagementAlertsJobDeps,
  clock: Clock,
  options: { tenantIds?: readonly string[] } = {},
): Promise<ManagementAlertsSummary> {
  const { sequelize, errorLog, logger } = deps;
  const summary: ManagementAlertsSummary = {
    tenants: 0,
    skippedNoFeature: 0,
    skippedNotDue: 0,
    processed: 0,
    created: 0,
    updated: 0,
    reopened: 0,
    resolved: 0,
    digestsEnqueued: 0,
    invalidAlerts: 0,
    tenantErrors: 0,
    missingIndexValues: 0,
  };
  const all = await withSystemContext(sequelize, async () => {
    const tenants = await TenantModel.findAll({
      attributes: ["id", "timezone", "status"],
      order: [["id", "ASC"]],
    });
    return tenants
      .filter((tenant) => PROCESSED_TENANT_STATUSES.has(tenant.status))
      .map((tenant) => ({ id: tenant.id, timezone: tenant.timezone }));
  });
  const only = options.tenantIds ? new Set(options.tenantIds) : undefined;
  const tenants = only ? all.filter((tenant) => only.has(tenant.id)) : all;
  summary.tenants = tenants.length;

  const repository = createAlertsRepository(sequelize);
  const settings = createManagementSettingsRepository(sequelize);
  const run = createManagementAlertsRun({
    repository,
    clock,
    // --- GM6-06 ---
    owners: createOwnersBalanceQueries(sequelize),
    coverage: createCoverageQueries(sequelize),
    // --- fin GM6-06 ---
  });
  const features = createEffectiveFeatureReader();

  for (const tenant of tenants) {
    try {
      const now = clock.now();
      const outcome = await withTenantContext(sequelize, tenant.id, async () => {
        const ctx = requireContext();
        const enabled = await features.effectiveFeatures(tenant.id);
        if (!enabled.some((feature) => feature === MANAGEMENT_FEATURE)) {
          return { kind: "no_feature" as const };
        }
        const today = localDay(now, tenant.timezone);
        const current = await settings.getOrCreate();
        const due = isDailyJobDue({
          localDay: today,
          localHour: localHour(now, tenant.timezone),
          lastRunOn: current.alertsLastRunOn,
          startHour: ALERTS_JOB_START_HOUR,
        });
        if (!due) return { kind: "not_due" as const };
        const result = await run.runTenant(ctx, tenant.timezone, today, current);
        // Solo se da el dia por hecho si ninguna alerta quedo sin escribir: si no, la proxima corrida (30 min) reintenta.
        if (result.invalid === 0) await repository.markRunOn(ctx, today, now);
        return { kind: "done" as const, result };
      });
      if (outcome.kind === "no_feature") {
        summary.skippedNoFeature += 1;
      } else if (outcome.kind === "not_due") {
        summary.skippedNotDue += 1;
      } else {
        summary.processed += 1;
        summary.created += outcome.result.created;
        summary.updated += outcome.result.updated;
        summary.reopened += outcome.result.reopened;
        summary.resolved += outcome.result.resolved;
        summary.invalidAlerts += outcome.result.invalid;
        if (outcome.result.digestEnqueued) summary.digestsEnqueued += 1;
        if (outcome.result.invalid > 0) {
          logger?.error(
            { tenantId: tenant.id, invalid: outcome.result.invalid },
            "management-alerts: alertas con datos invalidos",
          );
          await recordFailure(errorLog, tenant.id);
        }
      }
    } catch (error) {
      summary.tenantErrors += 1;
      logger?.error(
        { tenantId: tenant.id, error: sanitizeError(error) },
        "management-alerts tenant failed",
      );
      await recordFailure(errorLog, tenant.id);
    }
  }

  // O-35: valores esperados que faltan (global, datos publicos). No genera alertas de tenant: el aviso al tenant es el ajuste
  // `pending_index`; esto queda en el resumen, el log y el aviso al superadmin (O-38).
  if (summary.processed > 0) {
    try {
      const today = localDay(clock.now(), INDEX_TIMEZONE);
      const missing = await missingIndexValues(sequelize, today);
      summary.missingIndexValues = missing.length;
      // O-38 (H5): el aviso al superadmin NO depende de que `index-sync` este programado (sin URLs de proveedor no corre). Misma
      // clave por serie y dia: si los dos jobs lo piden el mismo dia, es un solo aviso.
      if (missing.length > 0) {
        await notifyMissingIndexValues(
          { sequelize, ...(logger ? { logger } : {}) },
          missing,
          today,
          clock,
        );
      }
    } catch (error) {
      logger?.error(
        { error: sanitizeError(error) },
        "management-alerts: no se pudo leer el indice",
      );
    }
  }
  return summary;
}

/** `ErrorLog` con tipo y texto FIJOS: solo el id del tenant, nunca datos de la inmobiliaria ni PII. */
async function recordFailure(errorLog: ErrorRecorder | undefined, tenantId: string): Promise<void> {
  await errorLog
    ?.recordError({
      source: "api",
      errorType: "ManagementAlertsFailed",
      message:
        "El calculo de alertas de gestion fallo para una inmobiliaria; se reintenta en la proxima corrida",
      route: "worker:management-alerts",
      tenantId,
    })
    .catch(() => undefined);
}
