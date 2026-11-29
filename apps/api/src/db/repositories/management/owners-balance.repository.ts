import type { ManagementCurrency } from "@smartprop/shared";
import { QueryTypes, type Sequelize } from "sequelize";
import { TenancyError, type TenancyContext } from "../../../shared/tenancy/index.js";

/**
 * Saldos a pagar a propietarios (`2.1` positivo), de solo lectura (GM6-06; L21-07 y `GET /overview`). SQL crudo permitido solo aca.
 * Corre en la transaccion del contexto que recibe (la del request o la del job de UN tenant) y lleva `tenantId = $1` explicito, ademas
 * de RLS. Las filas llevan IDs, fechas y montos: ningun nombre ni dato personal.
 */

/** Un propietario con saldo `2.1` positivo en una moneda, y las dos fechas desde las que se cuentan los dias sin liquidar. */
export interface OwnerBalanceRow {
  personId: string;
  currency: ManagementCurrency;
  /** Saldo a pagar (`> 0`), en la unidad minima de la moneda. */
  balance: bigint;
  /** Dia (`YYYY-MM-DD`) de la ultima liquidacion `issued` o `paid` del propietario en esa moneda; `null` si nunca tuvo. */
  lastSettledOn: string | null;
  /** Dia del primer credito en su `2.1` posterior a esa liquidacion (o el primero de todos si nunca tuvo); `null` si no hay. */
  firstCreditOn: string | null;
}

function tenantOf(ctx: TenancyContext): string {
  if (ctx.kind !== "tenant" || !ctx.tenantId) {
    throw new TenancyError(
      "Los saldos de propietarios solo se leen desde el contexto de un tenant",
    );
  }
  return ctx.tenantId;
}

export function createOwnersBalanceQueries(sequelize: Sequelize) {
  return {
    /**
     * Propietarios con saldo `2.1` POSITIVO por moneda (cada sub-cuenta es una persona y una moneda). El saldo sale de la vista
     * `LedgerBalance`; la ultima liquidacion, de `OwnerSettlement` (una anulada no cuenta); el primer credito posterior, de
     * `LedgerEntry` (`occurredOn` ya es el dia de negocio en la zona del tenant). Orden estable por persona y moneda.
     */
    async listPositive(ctx: TenancyContext): Promise<OwnerBalanceRow[]> {
      const rows = await sequelize.query<{
        personId: string;
        currency: ManagementCurrency;
        balance: string;
        lastSettledOn: string | null;
        firstCreditOn: string | null;
      }>(
        `SELECT a."personId", b."currency", b."balance"::text AS "balance",
                to_char(ls."lastOn", 'YYYY-MM-DD') AS "lastSettledOn",
                to_char((SELECT min(e."occurredOn") FROM "LedgerEntry" e
                          WHERE e."tenantId" = a."tenantId" AND e."accountId" = a."id" AND e."direction" = 'credit'
                            AND (ls."lastOn" IS NULL OR e."occurredOn" > ls."lastOn")), 'YYYY-MM-DD') AS "firstCreditOn"
           FROM "LedgerBalance" b
           JOIN "LedgerAccount" a ON a."id" = b."accountId" AND a."tenantId" = b."tenantId"
           LEFT JOIN (SELECT s."ownerPersonId", s."currency", max(s."issuedOn") AS "lastOn"
                        FROM "OwnerSettlement" s
                       WHERE s."tenantId" = $1 AND s."status" IN ('issued', 'paid') AND s."issuedOn" IS NOT NULL
                       GROUP BY s."ownerPersonId", s."currency") ls
             ON ls."ownerPersonId" = a."personId" AND ls."currency" = b."currency"
          WHERE b."tenantId" = $1 AND a."code" = '2.1' AND a."personId" IS NOT NULL AND b."balance" > 0
          ORDER BY a."personId", b."currency"`,
        { bind: [tenantOf(ctx)], transaction: ctx.transaction, type: QueryTypes.SELECT },
      );
      return rows.map((row) => ({ ...row, balance: BigInt(row.balance) }));
    },
  };
}

export type OwnersBalanceQueries = ReturnType<typeof createOwnersBalanceQueries>;
