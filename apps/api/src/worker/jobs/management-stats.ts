import type { Sequelize } from "sequelize";
import { TenantModel } from "../../db/models/tenant.model.js";
import { createManagementStatsRepository } from "../../db/repositories/management/management-stats.repository.js";
import { createEffectiveFeatureReader } from "../../modules/billing/billing.features.js";
import { MANAGEMENT_FEATURE } from "../../modules/management/management.registry.js";
import { localDay, type Clock } from "../../shared/clock/index.js";
import type { ErrorRecorder } from "../../shared/errorlog/index.js";
import type { RunnerLogger } from "../../shared/outbox/index.js";
import { sanitizeError } from "../../shared/outbox/index.js";
import {
  requireContext,
  withSystemContext,
  withTenantContext,
} from "../../shared/tenancy/index.js";

export interface ManagementStatsJobDeps {
  sequelize: Sequelize;
  errorLog?: ErrorRecorder;
  logger?: RunnerLogger;
}

export interface ManagementStatsSummary {
  /** Tenants listados (activos o con pago atrasado). */
  tenants: number;
  /** Tenants sin la feature `management`: no se tocan. */
  skippedNoFeature: number;
  /** Tenants cuya fila ya se calculo en este dia local: no se recalcula (idempotente). */
  skippedFresh: number;
  /** Tenants recalculados en esta pasada. */
  refreshed: number;
  /** Tenants cuya transaccion fallo entera. */
  tenantErrors: number;
}

/** El job corre cada hora y recalcula una vez por dia local y tenant (arquitectura «Jobs»: `management-stats` diario). */
export const MANAGEMENT_STATS_INTERVAL_MS = 3_600_000;

/** Estados de tenant que se procesan (como las alertas y las cuotas): uno suspendido, cancelado o purgado se omite (SEC-34). */
const PROCESSED_TENANT_STATUSES: ReadonlySet<string> = new Set(["active", "past_due"]);

/**
 * CRON `management-stats` (D47.5, GM6-05; arquitectura «Jobs»): recalcula los conteos de `ManagementStats` de cada tenant con la
 * feature `management`, para el backoffice. `system` solo LISTA los tenants (`Tenant.id`, `timezone`, `status`); cada uno se trabaja en
 * SU transaccion con su `app.tenant_id` y RLS (SEC-09, SEC-12, SEC-34): `system` nunca fija `app.tenant_id` ni lee tablas de gestion.
 * Recalcula una vez por DIA LOCAL del tenant (`Tenant.timezone`): si `refreshedAt` ya cae en el dia local de hoy, no hace nada. El
 * UPSERT es por la PK `tenantId`, asi que correrlo dos veces deja lo mismo (L-stats idempotente). Reloj inyectado. Un tenant que
 * falla no frena a los demas; el log y el `ErrorLog` llevan solo el id del tenant y un texto fijo: nunca conteos, nombres ni mensajes
 * de la base. Una feature que se apaga NO borra la fila (queda el ultimo calculo; la ruta informa `featureEnabled`).
 */
export async function runManagementStats(
  deps: ManagementStatsJobDeps,
  clock: Clock,
  options: { tenantIds?: readonly string[] } = {},
): Promise<ManagementStatsSummary> {
  const { sequelize, errorLog, logger } = deps;
  const summary: ManagementStatsSummary = {
    tenants: 0,
    skippedNoFeature: 0,
    skippedFresh: 0,
    refreshed: 0,
    tenantErrors: 0,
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

  const repository = createManagementStatsRepository(sequelize);
  const features = createEffectiveFeatureReader();

  for (const tenant of tenants) {
    try {
      const now = clock.now();
      const outcome = await withTenantContext(sequelize, tenant.id, async () => {
        const ctx = requireContext();
        const enabled = await features.effectiveFeatures(tenant.id);
        if (!enabled.some((feature) => feature === MANAGEMENT_FEATURE)) {
          return "no_feature" as const;
        }
        const current = await repository.find(ctx);
        if (
          current &&
          localDay(current.refreshedAt, tenant.timezone) === localDay(now, tenant.timezone)
        ) {
          return "fresh" as const;
        }
        await repository.upsert(ctx, await repository.compute(ctx), now);
        return "refreshed" as const;
      });
      if (outcome === "no_feature") summary.skippedNoFeature += 1;
      else if (outcome === "fresh") summary.skippedFresh += 1;
      else summary.refreshed += 1;
    } catch (error) {
      summary.tenantErrors += 1;
      logger?.error(
        { tenantId: tenant.id, error: sanitizeError(error) },
        "management-stats tenant failed",
      );
      await recordFailure(errorLog, tenant.id);
    }
  }
  return summary;
}

/** `ErrorLog` con tipo y texto FIJOS: solo el id del tenant, nunca datos de la inmobiliaria ni PII. */
async function recordFailure(errorLog: ErrorRecorder | undefined, tenantId: string): Promise<void> {
  await errorLog
    ?.recordError({
      source: "api",
      errorType: "ManagementStatsFailed",
      message:
        "El calculo de conteos de gestion fallo para una inmobiliaria; se reintenta en la proxima corrida",
      route: "worker:management-stats",
      tenantId,
    })
    .catch(() => undefined);
}
