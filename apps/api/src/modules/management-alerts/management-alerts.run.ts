import { alertsDigestIdempotencyKey, shouldSendAlertsDigest } from "@smartprop/shared";
import type { AlertsRepository } from "../../db/repositories/management/alerts.repository.js";
import { localDay, type Clock } from "../../shared/clock/index.js";
import { enqueue } from "../../shared/outbox/index.js";
import type { TenancyContext } from "../../shared/tenancy/index.js";
import { computeDesiredAlerts, planAlertActions } from "./management-alerts.compute.js";
// --- GM6-06 ---
import type { CoverageQueries } from "../../db/repositories/management/coverage.queries.js";
import type { OwnersBalanceQueries } from "../../db/repositories/management/owners-balance.repository.js";
// --- fin GM6-06 ---

/**
 * Corrida diaria de las alertas de UN tenant (L21; el job `management-alerts` la llama dentro de la transaccion del tenant, con su
 * `app.tenant_id` y RLS). Todo lo que escribe (alertas, `alertsLastRunOn`, el email del resumen) se confirma junto o no se confirma.
 * IDEMPOTENTE: las mismas condiciones no cambian nada (`UNIQUE (tenantId, dedupeKey)` y comparacion antes de escribir) y el email
 * lleva una clave por tenant y dia local. Sin datos personales: las alertas llevan IDs, numeros, fechas y codigos cerrados.
 */

export interface AlertsRunSettings {
  adjustmentLeadDays: number;
  contractEndAlertDays: number;
  alertDigestEnabled: boolean;
  // --- GM6-06 ---
  unsettledOwnerAlertDays: number;
  // --- fin GM6-06 ---
}

export interface AlertsRunResult {
  /** Alertas creadas. */
  created: number;
  /** Alertas abiertas que cambiaron de severidad o de datos. */
  updated: number;
  /** Alertas `resolved` o `dismissed` que volvieron a `open` (la severidad subio o la condicion reaparecio). */
  reopened: number;
  /** Alertas `open` cuya condicion ya no se cumple. */
  resolved: number;
  /** Alertas cuyo `data` no paso el schema estricto (no se escribieron). */
  invalid: number;
  /** Se encolo el resumen por email del dia (una clave por tenant y dia local). */
  digestEnqueued: boolean;
}

export interface ManagementAlertsRunDeps {
  repository: AlertsRepository;
  clock: Clock;
  // --- GM6-06 --- propietarios sin liquidar (L21-07) y cobertura de terceros (L21-09): lecturas del libro de solo lectura
  owners: OwnersBalanceQueries;
  coverage: CoverageQueries;
  // --- fin GM6-06 ---
}

export function createManagementAlertsRun(deps: ManagementAlertsRunDeps) {
  const { repository, clock, owners, coverage } = deps;

  return {
    async runTenant(
      ctx: TenancyContext,
      timezone: string,
      today: string,
      settings: AlertsRunSettings,
    ): Promise<AlertsRunResult> {
      const [existing, adjustments, endingContracts, drafts, overdue, unsettled, snapshots] =
        await Promise.all([
          repository.listManaged(ctx),
          repository.listOpenAdjustments(ctx),
          repository.listEndingContracts(ctx, today, settings.contractEndAlertDays),
          repository.listDraftInstallments(ctx, `${today.slice(0, 7)}-01`),
          // --- GM4-07 --- mora (L21-02, L21-03)
          repository.listOverdueInstallments(ctx, today),
          // --- fin GM4-07 ---
          // --- GM6-06 --- L21-07 y L21-09 (la cobertura: la unica consulta de `coverage.queries.ts`, una foto por moneda)
          owners.listPositive(ctx),
          coverage.readSnapshots(ctx),
          // --- fin GM6-06 ---
        ]);
      const { desired, invalid } = computeDesiredAlerts({
        today,
        adjustmentLeadDays: settings.adjustmentLeadDays,
        contractEndAlertDays: settings.contractEndAlertDays,
        adjustments,
        endingContracts,
        drafts,
        overdue,
        // --- GM6-06 ---
        unsettled,
        unsettledOwnerAlertDays: settings.unsettledOwnerAlertDays,
        coverage: snapshots,
        // --- fin GM6-06 ---
        existing,
        dayOf: (instant) => localDay(instant, timezone),
      });
      // Si algun `data` no paso el schema estricto, no se resuelve nada a ciegas: faltaria esa alerta en `desired`.
      const actions = planAlertActions(existing, desired).filter(
        (action) => invalid === 0 || action.kind !== "resolve",
      );

      const result: AlertsRunResult = {
        created: 0,
        updated: 0,
        reopened: 0,
        resolved: 0,
        invalid,
        digestEnqueued: false,
      };
      // Las marcas de tiempo salen del reloj inyectado (las de la base serian las del sistema y no las de la prueba).
      const now = clock.now();
      const resolveIds: string[] = [];
      for (const action of actions) {
        if (action.kind === "insert") {
          if (await repository.insert(ctx, action.alert, now)) result.created += 1;
        } else if (action.kind === "change") {
          const changed = await repository.change(
            ctx,
            action.id,
            { status: action.status, severity: action.severity, data: action.data },
            now,
          );
          if (changed) {
            if (action.reopened) result.reopened += 1;
            else result.updated += 1;
          }
        } else {
          resolveIds.push(action.id);
        }
      }
      result.resolved = await repository.resolve(ctx, resolveIds, now);

      const openCriticalCount = await repository.countOpenCritical(ctx);
      if (
        shouldSendAlertsDigest({
          alertDigestEnabled: settings.alertDigestEnabled,
          newAlertsCount: result.created + result.reopened,
          openCriticalCount,
        })
      ) {
        // Una clave por tenant y dia local; el payload es solo la etiqueta (el tenant sale del contexto del job; SEC-30).
        await enqueue(
          {
            type: "email",
            idempotencyKey: alertsDigestIdempotencyKey(requireTenantId(ctx), today),
            payload: { template: "alerts_digest" },
          },
          clock,
        );
        result.digestEnqueued = true;
      }
      return result;
    },
  };
}

export type ManagementAlertsRun = ReturnType<typeof createManagementAlertsRun>;

function requireTenantId(ctx: TenancyContext): string {
  if (ctx.kind !== "tenant" || !ctx.tenantId) throw new Error("falta el tenant del contexto");
  return ctx.tenantId;
}
