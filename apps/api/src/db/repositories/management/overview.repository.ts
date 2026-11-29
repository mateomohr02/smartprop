import type { InstallmentStatus, ManagementCurrency } from "@smartprop/shared";
import { QueryTypes, type Sequelize } from "sequelize";
import { TenancyError, type TenancyContext } from "../../../shared/tenancy/index.js";

/**
 * Lecturas del resumen `GET /overview` (G1; D48 O-72), solo lectura. SQL crudo permitido solo aca. Todo corre en la transaccion del
 * request (RLS con `app.tenant_id`) y lleva `tenantId = $1` explicito. Solo conteos e importes agregados: ningun nombre, documento
 * ni ID de persona. La deuda vencida, lo «a liquidar» y las alertas se leen de sus propios repositorios (una sola fuente por cuenta).
 */

/** Cuotas de un mes en una moneda: facturado (emitidas, parciales y pagadas) y capital cobrado de esas mismas cuotas. */
export interface MonthBilledRow {
  currency: ManagementCurrency;
  billed: bigint;
  collected: bigint;
}

function tenantOf(ctx: TenancyContext): string {
  if (ctx.kind !== "tenant" || !ctx.tenantId) {
    throw new TenancyError("El resumen solo se lee desde el contexto de un tenant");
  }
  return ctx.tenantId;
}

export function createOverviewRepository(sequelize: Sequelize) {
  async function select<T extends object>(
    ctx: TenancyContext,
    sql: string,
    bind: unknown[],
  ): Promise<T[]> {
    return sequelize.query<T>(sql, { bind, transaction: ctx.transaction, type: QueryTypes.SELECT });
  }

  return {
    async findTimezone(ctx: TenancyContext): Promise<string | null> {
      const rows = await select<{ timezone: string }>(
        ctx,
        `SELECT "timezone" FROM "Tenant" WHERE "id" = $1`,
        [tenantOf(ctx)],
      );
      return rows[0]?.timezone ?? null;
    },

    /** Contratos en estado `active`. */
    async countActiveContracts(ctx: TenancyContext): Promise<number> {
      const rows = await select<{ n: string }>(
        ctx,
        `SELECT count(*)::text AS n FROM "LeaseContract" WHERE "tenantId" = $1 AND "status" = 'active'`,
        [tenantOf(ctx)],
      );
      return Number(rows[0]?.n ?? 0);
    },

    /** Cuotas del mes (`periodMonth` = dia 1) por estado; los estados sin cuotas no vuelven. */
    async countInstallmentsByStatus(
      ctx: TenancyContext,
      periodMonth: string,
    ): Promise<{ status: InstallmentStatus; count: number }[]> {
      const rows = await select<{ status: InstallmentStatus; n: string }>(
        ctx,
        `SELECT "status", count(*)::text AS n FROM "Installment"
          WHERE "tenantId" = $1 AND "periodMonth" = $2::date GROUP BY "status"`,
        [tenantOf(ctx), periodMonth],
      );
      return rows.map((row) => ({ status: row.status, count: Number(row.n) }));
    },

    /**
     * Facturado y cobrado del mes por moneda del contrato: lo facturado es el total de las cuotas emitidas, parciales y pagadas (las
     * borradores y las anuladas no se facturan); lo cobrado, el capital imputado a esas cuotas (`paidAmount`).
     */
    async sumInstallmentsByCurrency(
      ctx: TenancyContext,
      periodMonth: string,
    ): Promise<MonthBilledRow[]> {
      const rows = await select<{
        currency: ManagementCurrency;
        billed: string;
        collected: string;
      }>(
        ctx,
        `SELECT c."currency", COALESCE(sum(i."totalAmount"), 0)::text AS "billed",
                COALESCE(sum(i."paidAmount"), 0)::text AS "collected"
           FROM "Installment" i
           JOIN "LeaseContract" c ON c."id" = i."contractId" AND c."tenantId" = i."tenantId"
          WHERE i."tenantId" = $1 AND i."periodMonth" = $2::date AND i."status" IN ('issued', 'partial', 'paid')
          GROUP BY c."currency" ORDER BY c."currency"`,
        [tenantOf(ctx), periodMonth],
      );
      return rows.map((row) => ({
        currency: row.currency,
        billed: BigInt(row.billed),
        collected: BigInt(row.collected),
      }));
    },
  };
}

export type OverviewRepository = ReturnType<typeof createOverviewRepository>;
