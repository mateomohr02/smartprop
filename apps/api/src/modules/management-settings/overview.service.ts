import { periodMonthOf, type ManagementOverviewDto } from "@smartprop/shared";
import type { AlertsRepository } from "../../db/repositories/management/alerts.repository.js";
import type { OverviewRepository } from "../../db/repositories/management/overview.repository.js";
import type { OwnersBalanceQueries } from "../../db/repositories/management/owners-balance.repository.js";
import type { ReportsRepository } from "../../db/repositories/management/reports.repository.js";
import { localDay, type Clock } from "../../shared/clock/index.js";
import { notFound } from "../../shared/http/errors.js";
import type { TenancyContext } from "../../shared/tenancy/index.js";
import { buildDelinquencyRows } from "../management-reports/management-reports.compute.js";
import { buildOverview } from "./overview.compute.js";

/**
 * Resumen del panel de gestion (`GET /overview`, G1; D48 O-72; FUN-28). SOLO LECTURA: ninguna escritura ni asiento. Lo piden `owner`
 * y `admin` (el registro de gestion rechaza al `agent` con 403: el resumen lleva importes de la inmobiliaria, O-46, O-47 y O-53).
 * Todo se calcula al leer, en el dia local del tenant, y por moneda. Cada cuenta sale de la misma fuente que su pantalla de detalle:
 * la deuda vencida, del reporte de morosidad; lo «a liquidar», de los saldos `2.1`; las alertas, de la tabla de alertas.
 */

export interface ManagementOverviewService {
  get(ctx: TenancyContext): Promise<ManagementOverviewDto>;
}

export interface ManagementOverviewServiceDeps {
  overview: OverviewRepository;
  reports: ReportsRepository;
  owners: OwnersBalanceQueries;
  alerts: AlertsRepository;
  /** Reloj inyectado: el «hoy» es el dia local del tenant. */
  clock: Clock;
}

export function createManagementOverviewService(
  deps: ManagementOverviewServiceDeps,
): ManagementOverviewService {
  const { overview, reports, owners, alerts, clock } = deps;

  return {
    async get(ctx) {
      const timezone = await overview.findTimezone(ctx);
      if (!timezone) throw notFound();
      const asOf = localDay(clock.now(), timezone);
      const period = periodMonthOf(asOf);

      const overdueInstallments = await reports.listOverdueInstallments(ctx, asOf, null);
      const [
        lines,
        lastPayments,
        activeContracts,
        statusCounts,
        billed,
        ownerRows,
        criticalAlerts,
      ] = await Promise.all([
        reports.listDebtLines(
          ctx,
          overdueInstallments.map((row) => row.installmentId),
        ),
        reports.listLastPaymentDays(ctx, [
          ...new Set(overdueInstallments.map((row) => row.contractId)),
        ]),
        overview.countActiveContracts(ctx),
        overview.countInstallmentsByStatus(ctx, period),
        overview.sumInstallmentsByCurrency(ctx, period),
        owners.listPositive(ctx),
        alerts.countOpenCritical(ctx),
      ]);
      const delinquency = buildDelinquencyRows({
        installments: overdueInstallments,
        lines,
        lastPayments,
        asOf,
        minDays: 1,
      });
      return buildOverview({
        asOf,
        activeContracts,
        statusCounts,
        billed,
        delinquency,
        owners: ownerRows,
        criticalAlerts,
      });
    },
  };
}
