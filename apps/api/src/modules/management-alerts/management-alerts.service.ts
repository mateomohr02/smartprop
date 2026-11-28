import type { AlertDto, AlertListQuery, AlertSummaryDto, Paginated } from "@smartprop/shared";
import type { AlertsRepository } from "../../db/repositories/management/alerts.repository.js";
import { CodedError, notFound } from "../../shared/http/errors.js";
import type { Clock } from "../../shared/clock/index.js";
import type { TenancyContext } from "../../shared/tenancy/index.js";
import { MANAGEMENT_AUDIT_ACTIONS, writeManagementAudit } from "../management/management.audit.js";
import { paginate, toAlertDto, toAlertSummaryDto } from "./management-alerts.mapper.js";

/** Quien actua: sale de la sesion (nunca del body). */
export interface AlertActor {
  userId: string;
}

export interface ManagementAlertsService {
  list(ctx: TenancyContext, query: AlertListQuery): Promise<Paginated<AlertDto>>;
  summary(ctx: TenancyContext): Promise<AlertSummaryDto>;
  /**
   * L21-11: `open -> dismissed`. Descartar una alerta ya descartada es idempotente (devuelve la alerta sin cambios ni auditoria);
   * una `resolved` ya no aplica y no se puede descartar (409 `INVALID_TRANSITION`). Una de otro tenant: 404.
   */
  dismiss(ctx: TenancyContext, actor: AlertActor, id: string): Promise<AlertDto>;
}

export interface ManagementAlertsServiceDeps {
  repository: AlertsRepository;
  /** Reloj inyectado: las marcas de tiempo salen de aca y no del reloj de la base. */
  clock: Clock;
}

export function createManagementAlertsService(
  deps: ManagementAlertsServiceDeps,
): ManagementAlertsService {
  const { repository, clock } = deps;

  return {
    async list(ctx, query) {
      const { rows, total } = await repository.list(ctx, {
        status: query.status,
        type: query.type,
        severity: query.severity,
        order: query.order,
        limit: query.pageSize,
        offset: (query.page - 1) * query.pageSize,
      });
      return paginate(rows.map(toAlertDto), total, query.page, query.pageSize);
    },

    async summary(ctx) {
      return toAlertSummaryDto(await repository.openCounts(ctx));
    },

    async dismiss(ctx, actor, id) {
      const row = await repository.find(ctx, id, { lock: true });
      if (!row) throw notFound();
      if (row.status === "resolved") {
        throw new CodedError("La alerta ya no aplica", 409, "INVALID_TRANSITION");
      }
      if (row.status === "open") {
        // Si otro pedido la resolvio o descarto entre la lectura y la escritura, el bloqueo `FOR UPDATE` lo impide: no hay carrera.
        await repository.dismiss(ctx, id, clock.now());
        await writeManagementAudit({
          action: MANAGEMENT_AUDIT_ACTIONS.alertDismissed,
          userId: actor.userId,
          entity: "Alert",
          entityId: id,
          before: { status: "open" },
          after: { status: "dismissed", type: row.type, severity: row.severity },
        });
      }
      const updated = await repository.find(ctx, id);
      if (!updated) throw notFound();
      return toAlertDto(updated);
    },
  };
}
