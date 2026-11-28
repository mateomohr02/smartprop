import {
  MAX_INSTALLMENT_PERIODS_PER_RUN,
  installmentPeriodsDue,
  type InstallmentReviewReason,
} from "@smartprop/shared";
import type { Sequelize } from "sequelize";
import { TenantModel } from "../../db/models/tenant.model.js";
import { createInstallmentsRepository } from "../../db/repositories/management/installments.repository.js";
import { createLedgerRepository } from "../../db/repositories/management/ledger.repository.js";
import { createEffectiveFeatureReader } from "../../modules/billing/billing.features.js";
import { createInstallmentsService } from "../../modules/installments/installments.service.js";
import { createLedgerService } from "../../modules/ledger/ledger.service.js";
import { localDay, type Clock } from "../../shared/clock/index.js";
import type { ErrorRecorder } from "../../shared/errorlog/index.js";
import type { RunnerLogger } from "../../shared/outbox/index.js";
import { sanitizeError } from "../../shared/outbox/index.js";
import { withSystemContext, withTenantContext } from "../../shared/tenancy/index.js";

export interface InstallmentsGenerateDeps {
  sequelize: Sequelize;
  errorLog?: ErrorRecorder;
  logger?: RunnerLogger;
}

export interface InstallmentsGenerateSummary {
  /** Tenants activos (o con pago vencido) con la feature `management` que se recorrieron. */
  tenants: number;
  /** Contratos con algo por hacer (cuotas por generar, cierre o descarte). */
  contracts: number;
  /** Cuotas emitidas con su asiento A. */
  issued: number;
  /** Cuotas dejadas en borrador, por motivo (L15-06, L15-07, O-37). */
  drafts: Record<InstallmentReviewReason, number>;
  /** Contratos que esperan porque un ajuste de alquiler sin resolver bloquea su proximo periodo (L15-08). */
  blocked: number;
  /** Borradores posteriores a la rescision que se descartaron (L15-16). */
  discarded: number;
  /** Contratos que pasaron a `ended` (L15-12). */
  ended: number;
  /** Contratos que fallaron (se registra en `ErrorLog` y se reintenta en la proxima corrida; L15-13). */
  contractErrors: number;
  /** Tenants cuya pasada fallo entera. */
  tenantErrors: number;
}

/**
 * CRON `installments-generate` (L15, D47, GM3-04): genera las cuotas mensuales de los contratos. Se programa cada 15 minutos y es
 * IDEMPOTENTE (el candado `cron:installments-generate` evita que dos replicas lo corran a la vez, y aunque lo hicieran, cada
 * periodo se genera bajo el bloqueo `FOR UPDATE` del contrato y la unicidad `(contractId, periodMonth)` de la base: una sola cuota
 * y un solo asiento por la clave `installment:<id>:issue`).
 *
 * Aislamiento (D20): `system` solo LISTA los tenants (`id`, `timezone`, `status`). Cada tenant `active` o `past_due` con la feature
 * `management` se trabaja con SU `app.tenant_id`: una transaccion para decidir a quien mirar y despues UNA TRANSACCION POR CUOTA
 * (cuota, lineas, asiento A, `AuditLog` y emision se confirman juntos o ninguno). Un contrato que falla no frena al resto.
 *
 * «Hoy» es el dia local del `Tenant.timezone` con el `Clock` inyectado: la cuota de un mes se genera al empezar ese mes LOCAL, no
 * el UTC. Tras una caida se ponen al dia hasta 12 periodos por corrida y contrato, en orden. El contrato `terminated`
 * genera hasta el mes de la rescision y sus borradores posteriores se descartan.
 */
export async function generateInstallments(
  deps: InstallmentsGenerateDeps,
  clock: Clock,
  options: { tenantIds?: readonly string[] } = {},
): Promise<InstallmentsGenerateSummary> {
  const { sequelize, errorLog, logger } = deps;
  const summary: InstallmentsGenerateSummary = {
    tenants: 0,
    contracts: 0,
    issued: 0,
    drafts: { partial_period: 0, variable_amount: 0, negative_total: 0 },
    blocked: 0,
    discarded: 0,
    ended: 0,
    contractErrors: 0,
    tenantErrors: 0,
  };
  const repository = createInstallmentsRepository(sequelize);
  const installments = createInstallmentsService({
    repository,
    ledger: createLedgerService({ repository: createLedgerRepository(sequelize), clock }),
    clock,
  });
  const features = createEffectiveFeatureReader();

  const all = await withSystemContext(sequelize, async () => {
    const tenants = await TenantModel.findAll({
      attributes: ["id", "timezone", "status"],
      order: [["id", "ASC"]],
    });
    // L15-02: solo tenants activos o con pago vencido; uno suspendido, cancelado o purgado no genera cuotas.
    return tenants
      .filter((tenant) => tenant.status === "active" || tenant.status === "past_due")
      .map((tenant) => ({ id: tenant.id, timezone: tenant.timezone }));
  });
  const only = options.tenantIds ? new Set(options.tenantIds) : undefined;
  const tenants = only ? all.filter((tenant) => only.has(tenant.id)) : all;

  for (const tenant of tenants) {
    try {
      // L15-02: sin la feature `management` se omite el tenant.
      const candidates = await withTenantContext(sequelize, tenant.id, async (ctx) => {
        const enabled = await features.effectiveFeatures(tenant.id);
        if (!enabled.includes("management")) return null;
        return repository.listGenerationCandidates(ctx);
      });
      if (candidates === null) continue;
      summary.tenants += 1;
      const today = localDay(clock.now(), tenant.timezone);

      for (const candidate of candidates) {
        try {
          const hasWork =
            installmentPeriodsDue({
              firstInstallmentPeriod: candidate.firstInstallmentPeriod,
              endDate: candidate.endDate,
              terminatedOn: candidate.terminatedOn,
              today,
              existingPeriods: candidate.existingPeriods,
              maxPeriods: 1,
            }).length > 0;
          const needsFinish = candidate.status === "terminated" || today > candidate.endDate;
          if (!hasWork && !needsFinish) continue;
          summary.contracts += 1;

          let attempts = 0;
          while (hasWork && attempts < MAX_INSTALLMENT_PERIODS_PER_RUN) {
            attempts += 1;
            const outcome = await withTenantContext(sequelize, tenant.id, (ctx) =>
              installments.generateNext(ctx, candidate.id, today),
            );
            if (outcome.kind === "issued") summary.issued += 1;
            else if (outcome.kind === "draft") summary.drafts[outcome.reviewReason] += 1;
            else if (outcome.kind === "blocked") summary.blocked += 1;
            if (outcome.kind !== "issued" && outcome.kind !== "draft") break;
          }
          if (needsFinish) {
            const done = await withTenantContext(sequelize, tenant.id, (ctx) =>
              installments.finishContract(ctx, candidate.id, today),
            );
            summary.discarded += done.discarded;
            if (done.ended) summary.ended += 1;
          }
        } catch (error) {
          summary.contractErrors += 1;
          logger?.error(
            { tenantId: tenant.id, contractId: candidate.id, error: sanitizeError(error) },
            "installments-generate contract failed",
          );
          // Tipo y texto FIJOS: solo el id del tenant, nunca datos de la inmobiliaria ni del contrato.
          await errorLog?.recordError({
            source: "api",
            errorType: "InstallmentGenerationFailed",
            message:
              "La generacion de cuotas fallo para un contrato de una inmobiliaria: se reintenta en la proxima corrida",
            route: "worker:installments-generate",
            tenantId: tenant.id,
          });
        }
      }
    } catch (error) {
      summary.tenantErrors += 1;
      logger?.error(
        { tenantId: tenant.id, error: sanitizeError(error) },
        "installments-generate tenant failed",
      );
      await errorLog?.recordError({
        source: "api",
        errorType: "InstallmentGenerationFailed",
        message:
          "La generacion de cuotas fallo para una inmobiliaria: se reintenta en la proxima corrida",
        route: "worker:installments-generate",
        tenantId: tenant.id,
      });
    }
  }
  return summary;
}
