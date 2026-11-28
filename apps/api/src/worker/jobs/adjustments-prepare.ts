import type { Sequelize } from "sequelize";
import { TenantModel } from "../../db/models/tenant.model.js";
import { createManagementSettingsRepository } from "../../db/repositories/management/management-settings.repository.js";
import { createRentAdjustmentsRepository } from "../../db/repositories/management/rent-adjustments.repository.js";
import { createEffectiveFeatureReader } from "../../modules/billing/billing.features.js";
import { MANAGEMENT_FEATURE } from "../../modules/management/management.registry.js";
import { createAdjustmentsPrepare } from "../../modules/rent-adjustments/rent-adjustments.prepare.js";
import { localDay, type Clock } from "../../shared/clock/index.js";
import type { ErrorRecorder } from "../../shared/errorlog/index.js";
import type { RunnerLogger } from "../../shared/outbox/index.js";
import { sanitizeError } from "../../shared/outbox/index.js";
import {
  requireContext,
  withSystemContext,
  withTenantContext,
} from "../../shared/tenancy/index.js";

export interface AdjustmentsPrepareJobDeps {
  sequelize: Sequelize;
  errorLog?: ErrorRecorder;
  logger?: RunnerLogger;
}

export interface AdjustmentsPrepareSummary {
  /** Tenants listados (activos o con pago atrasado). */
  tenants: number;
  /** Tenants sin la feature `management`: no se tocan. */
  skippedNoFeature: number;
  /** Tenants que ya corrieron hoy (su dia local): no se repite. */
  skippedAlreadyRan: number;
  /** Contratos activos con indice recorridos. */
  contracts: number;
  /** Ajustes creados (`pending_index` o `proposed`). */
  created: number;
  /** `pending_index` que pasaron a `proposed` al aparecer el indice. */
  promoted: number;
  /** Contratos que fallaron (se deshicieron; el tenant se reintenta en la proxima corrida). */
  contractErrors: number;
  /** Tenants cuya transaccion fallo entera. */
  tenantErrors: number;
}

/** El job corre cada 30 minutos y actua una vez por dia local y tenant (arquitectura «Jobs»). */
export const ADJUSTMENTS_PREPARE_INTERVAL_MS = 30 * 60_000;

/** Estados de tenant que se procesan (como las cuotas, L15-02): uno suspendido, cancelado o purgado se omite. */
const PROCESSED_TENANT_STATUSES: ReadonlySet<string> = new Set(["active", "past_due"]);

/**
 * CRON `adjustments-prepare` (L16-07..10, D47): prepara los ajustes de alquiler por indice. `system` solo LISTA los tenants
 * (`Tenant.id`, `timezone`, `status`); cada uno con la feature `management` se trabaja en SU transaccion con su `app.tenant_id` y RLS
 * (SEC-09, SEC-12). Una vez por dia local (`ManagementSettings.adjustmentsLastRunOn`, solo se marca si ningun contrato fallo):
 * crea el ajuste del proximo periodo con la anticipacion configurada y pasa a `proposed` los que esperaban un indice. IDEMPOTENTE
 * (una segunda corrida no cambia nada) y con el reloj inyectado. Un tenant o un contrato que falla no frena a los demas; el log y el
 * `ErrorLog` llevan solo IDs y codigos fijos, nunca montos, nombres ni mensajes de la base.
 */
export async function runAdjustmentsPrepare(
  deps: AdjustmentsPrepareJobDeps,
  clock: Clock,
  options: { tenantIds?: readonly string[] } = {},
): Promise<AdjustmentsPrepareSummary> {
  const { sequelize, errorLog, logger } = deps;
  const summary: AdjustmentsPrepareSummary = {
    tenants: 0,
    skippedNoFeature: 0,
    skippedAlreadyRan: 0,
    contracts: 0,
    created: 0,
    promoted: 0,
    contractErrors: 0,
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

  const repository = createRentAdjustmentsRepository(sequelize);
  const settings = createManagementSettingsRepository(sequelize);
  const prepare = createAdjustmentsPrepare({ repository });
  const features = createEffectiveFeatureReader();

  for (const tenant of tenants) {
    try {
      const outcome = await withTenantContext(sequelize, tenant.id, async () => {
        const ctx = requireContext();
        const enabled = await features.effectiveFeatures(tenant.id);
        if (!enabled.some((feature) => feature === MANAGEMENT_FEATURE)) {
          return { kind: "no_feature" as const };
        }
        const today = localDay(clock.now(), tenant.timezone);
        const current = await settings.getOrCreate();
        if (current.adjustmentsLastRunOn === today) return { kind: "already_ran" as const };
        const result = await prepare.prepareTenant(ctx, today, current.adjustmentLeadDays);
        // Solo se da el dia por hecho si ningun contrato fallo: si no, la proxima corrida (30 min) reintenta.
        if (result.contractErrors === 0) await repository.markRunOn(ctx, today);
        return { kind: "done" as const, result };
      });
      if (outcome.kind === "no_feature") {
        summary.skippedNoFeature += 1;
      } else if (outcome.kind === "already_ran") {
        summary.skippedAlreadyRan += 1;
      } else {
        summary.contracts += outcome.result.contracts;
        summary.created += outcome.result.created;
        summary.promoted += outcome.result.promoted;
        summary.contractErrors += outcome.result.contractErrors;
        if (outcome.result.contractErrors > 0) {
          logger?.error(
            {
              tenantId: tenant.id,
              contractIds: outcome.result.failedContractIds,
              errors: outcome.result.contractErrors,
            },
            "adjustments-prepare: contratos con error",
          );
          await recordFailure(errorLog, tenant.id);
        }
      }
    } catch (error) {
      summary.tenantErrors += 1;
      logger?.error(
        { tenantId: tenant.id, error: sanitizeError(error) },
        "adjustments-prepare tenant failed",
      );
      await recordFailure(errorLog, tenant.id);
    }
  }
  return summary;
}

/** `ErrorLog` con tipo y texto FIJOS: solo el id del tenant, nunca datos de la inmobiliaria ni PII (L15-13). */
async function recordFailure(errorLog: ErrorRecorder | undefined, tenantId: string): Promise<void> {
  await errorLog
    ?.recordError({
      source: "api",
      errorType: "AdjustmentsPrepareFailed",
      message:
        "La preparacion de ajustes de alquiler fallo para una inmobiliaria o alguno de sus contratos; se reintenta en la proxima corrida",
      route: "worker:adjustments-prepare",
      tenantId,
    })
    .catch(() => undefined);
}
