import type { ManagementCurrency } from "@smartprop/shared";
import { QueryTypes, type Sequelize } from "sequelize";
import { TenancyError, type TenancyContext } from "../../../shared/tenancy/index.js";

/**
 * Acceso SQL de las cuentas corrientes (D47, GM4-07). SOLO LECTURA, y solo lo que el libro no guarda: los datos de quien se consulta
 * y el texto de cada movimiento (periodo de la cuota, numero de recibo, si el propietario tuvo honorarios o punitorios en un cobro).
 * Todo corre en la transaccion del contexto que recibe (la del request: este repositorio NUNCA abre ni cierra una) y lleva
 * `tenantId = $1` explicito con el del contexto, ademas de RLS. Nada del usuario se interpola: los valores viajan como parametros.
 */

export interface StatementContractRow {
  id: string;
  number: number;
  currency: ManagementCurrency;
  propertyId: string;
  propertyAddress: string;
  lesseeId: string;
  lesseeName: string;
}

export interface StatementPersonRow {
  id: string;
  name: string;
}

export interface ReceiptRefRow {
  paymentId: string;
  pointOfSale: number | null;
  number: number | null;
}

/** Que tuvo un propietario en un cobro (la parte `collection`): honorarios retenidos y punitorio recibido. */
export interface OwnerShareFlagsRow {
  paymentId: string;
  hasFee: boolean;
  hasLateFee: boolean;
}

function tenantOf(ctx: TenancyContext): string {
  if (ctx.kind !== "tenant" || !ctx.tenantId) {
    throw new TenancyError("Las cuentas corrientes solo se usan desde el contexto de un tenant");
  }
  return ctx.tenantId;
}

export function createStatementsRepository(sequelize: Sequelize) {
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

    /** Contrato con su inmueble y su inquilino; `null` si no existe en este tenant (otro tenant: mismo resultado). */
    async findContract(
      ctx: TenancyContext,
      contractId: string,
    ): Promise<StatementContractRow | null> {
      const rows = await select<StatementContractRow>(
        ctx,
        `SELECT c."id", c."number", c."currency", c."propertyId", p."address" AS "propertyAddress",
                c."lesseeId", l."name" AS "lesseeName"
           FROM "LeaseContract" c
           JOIN "Property" p ON p."id" = c."propertyId" AND p."tenantId" = c."tenantId"
           JOIN "Person" l ON l."id" = c."lesseeId" AND l."tenantId" = c."tenantId"
          WHERE c."tenantId" = $1 AND c."id" = $2`,
        [tenantOf(ctx), contractId],
      );
      return rows[0] ?? null;
    },

    async findPerson(ctx: TenancyContext, personId: string): Promise<StatementPersonRow | null> {
      const rows = await select<StatementPersonRow>(
        ctx,
        `SELECT "id", "name" FROM "Person" WHERE "tenantId" = $1 AND "id" = $2`,
        [tenantOf(ctx), personId],
      );
      return rows[0] ?? null;
    },

    /** Periodo (`YYYY-MM-DD`, dia 1) de cada cuota. */
    async installmentPeriods(
      ctx: TenancyContext,
      installmentIds: readonly string[],
    ): Promise<Map<string, string>> {
      if (installmentIds.length === 0) return new Map();
      const rows = await select<{ id: string; periodMonth: string }>(
        ctx,
        `SELECT "id", to_char("periodMonth", 'YYYY-MM-DD') AS "periodMonth" FROM "Installment"
          WHERE "tenantId" = $1 AND "id" = ANY($2::uuid[])`,
        [tenantOf(ctx), [...installmentIds]],
      );
      return new Map(rows.map((row) => [row.id, row.periodMonth]));
    },

    /** Numero de recibo de cada cobro (un cobro sin recibo no devuelve fila o lo devuelve con nulos). */
    async receiptRefs(
      ctx: TenancyContext,
      paymentIds: readonly string[],
    ): Promise<Map<string, ReceiptRefRow>> {
      if (paymentIds.length === 0) return new Map();
      const rows = await select<ReceiptRefRow>(
        ctx,
        `SELECT p."id" AS "paymentId", r."pointOfSale", r."number"
           FROM "LeasePayment" p
           LEFT JOIN "Receipt" r ON r."paymentId" = p."id" AND r."tenantId" = p."tenantId"
          WHERE p."tenantId" = $1 AND p."id" = ANY($2::uuid[])`,
        [tenantOf(ctx), [...paymentIds]],
      );
      return new Map(rows.map((row) => [row.paymentId, row]));
    },

    /**
     * Si el propietario tuvo honorarios o punitorio en cada cobro. Cuenta tambien las partes anuladas (`voidedAt`): la reversa de
     * un cobro conserva el texto del cobro original.
     */
    async ownerShareFlags(
      ctx: TenancyContext,
      personId: string,
      paymentIds: readonly string[],
    ): Promise<Map<string, OwnerShareFlagsRow>> {
      if (paymentIds.length === 0) return new Map();
      const rows = await select<OwnerShareFlagsRow>(
        ctx,
        `SELECT s."paymentId", bool_or(s."feeAmount" > 0) AS "hasFee", bool_or(s."lateFeeAmount" > 0) AS "hasLateFee"
           FROM "PaymentOwnerShare" s
          WHERE s."tenantId" = $1 AND s."ownerPersonId" = $2 AND s."kind" = 'collection'
            AND s."paymentId" = ANY($3::uuid[])
          GROUP BY s."paymentId"`,
        [tenantOf(ctx), personId, [...paymentIds]],
      );
      return new Map(rows.map((row) => [row.paymentId, row]));
    },
  };
}

export type StatementsRepository = ReturnType<typeof createStatementsRepository>;
