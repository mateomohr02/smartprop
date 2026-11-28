import type {
  InstallmentLineKind,
  InstallmentStatus,
  LateFeeDestination,
  LeasePaymentStatus,
  ManagementCurrency,
  PaymentAllocationKind,
} from "@smartprop/shared";
import { QueryTypes, type Sequelize } from "sequelize";
import { TenancyError, type TenancyContext } from "../../../shared/tenancy/index.js";

/**
 * Lecturas y la anulacion de cuotas EMITIDAS (D47, GM4-06; modelo-datos §8.3.5/§8.3.6, L17 y L22). SQL crudo permitido solo aca.
 * Todo corre en la transaccion del contexto que recibe (la del request: este repositorio NUNCA abre ni cierra una) y lleva
 * `tenantId = $1` explicito con el del contexto, ademas de RLS. Nada del usuario se interpola. Los dias salen como `YYYY-MM-DD` y
 * los montos como `bigint` exacto (`::text` -> `BigInt`).
 *
 * Las lecturas de la deuda NO bloquean (`GET`); la anulacion toma los bloqueos en el orden de la gestion (O-40): contrato (con
 * `InstallmentsRepository.lockContractForGeneration`) -> cuota (`InstallmentsRepository.findInstallment({ lock })`) -> moneda del libro.
 */

export interface DebtContractRow {
  id: string;
  number: number;
  currency: ManagementCurrency;
  lateFeeDailyBp: number;
  lateFeeDestination: LateFeeDestination;
}

export interface OpenInstallmentReadRow {
  id: string;
  periodMonth: string;
  dueDate: string;
  status: Extract<InstallmentStatus, "issued" | "partial">;
  interestFromDate: string;
  lateFeeUnpaid: bigint;
}

export interface DebtLineRow {
  id: string;
  installmentId: string;
  position: number;
  kind: InstallmentLineKind;
  description: string;
  /** Con signo (un descuento es negativo). */
  amount: bigint;
  /** Capital ya imputado a la linea por cobros vigentes. */
  paidAmount: bigint;
}

export interface InstallmentAllocationRow {
  paymentId: string;
  paymentStatus: LeasePaymentStatus;
  receivedOn: string;
  kind: PaymentAllocationKind;
  installmentLineId: string | null;
  amount: bigint;
  receiptId: string | null;
  receiptPointOfSale: number | null;
  receiptNumber: number | null;
  receiptVoidedAt: Date | null;
}

/** Tenant del contexto: este repositorio solo trabaja con el contexto de un tenant (jamas `system` ni `superadmin`). */
function tenantOf(ctx: TenancyContext): string {
  if (ctx.kind !== "tenant" || !ctx.tenantId) {
    throw new TenancyError("Las cuotas solo se usan desde el contexto de un tenant");
  }
  return ctx.tenantId;
}

export function createInstallmentsCollectionRepository(sequelize: Sequelize) {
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

    /** El contrato con sus condiciones de mora (sin bloquear). */
    async findContract(ctx: TenancyContext, id: string): Promise<DebtContractRow | null> {
      const rows = await select<DebtContractRow>(
        ctx,
        `SELECT c."id", c."number", c."currency", c."lateFeeDailyBp", c."lateFeeDestination"
           FROM "LeaseContract" c WHERE c."tenantId" = $1 AND c."id" = $2`,
        [tenantOf(ctx), id],
      );
      return rows[0] ?? null;
    },

    /** Cuotas abiertas (`issued` o `partial`) del contrato, sin bloquear. Mismo filtro que el cobro (`lockOpenInstallments`). */
    async listOpenInstallments(
      ctx: TenancyContext,
      contractId: string,
    ): Promise<OpenInstallmentReadRow[]> {
      const rows = await select<
        Omit<OpenInstallmentReadRow, "lateFeeUnpaid"> & { lateFeeUnpaid: string }
      >(
        ctx,
        `SELECT i."id", to_char(i."periodMonth", 'YYYY-MM-DD') AS "periodMonth", to_char(i."dueDate", 'YYYY-MM-DD') AS "dueDate",
                i."status", to_char(COALESCE(i."interestFromDate", i."dueDate"), 'YYYY-MM-DD') AS "interestFromDate",
                i."lateFeeUnpaid"::text AS "lateFeeUnpaid"
           FROM "Installment" i
          WHERE i."tenantId" = $1 AND i."contractId" = $2 AND i."status" IN ('issued', 'partial')
          ORDER BY i."periodMonth", i."id"`,
        [tenantOf(ctx), contractId],
      );
      return rows.map((row) => ({ ...row, lateFeeUnpaid: BigInt(row.lateFeeUnpaid) }));
    },

    /** Lineas con su descripcion y lo ya imputado por cobros VIGENTES (`posted`); un cobro revertido no cuenta. */
    async listDebtLines(
      ctx: TenancyContext,
      installmentIds: readonly string[],
    ): Promise<DebtLineRow[]> {
      if (installmentIds.length === 0) return [];
      const rows = await select<
        Omit<DebtLineRow, "amount" | "paidAmount"> & { amount: string; paidAmount: string }
      >(
        ctx,
        `SELECT l."id", l."installmentId", l."position", l."kind", l."description", l."amount"::text AS "amount",
                COALESCE((SELECT sum(a."amount") FROM "PaymentAllocation" a
                            JOIN "LeasePayment" p ON p."id" = a."paymentId" AND p."tenantId" = a."tenantId"
                           WHERE a."tenantId" = l."tenantId" AND a."installmentLineId" = l."id" AND p."status" = 'posted'), 0)::text
                  AS "paidAmount"
           FROM "InstallmentLine" l
          WHERE l."tenantId" = $1 AND l."installmentId" = ANY($2::uuid[]) AND l."amount" IS NOT NULL
          ORDER BY l."installmentId", l."position"`,
        [tenantOf(ctx), [...installmentIds]],
      );
      return rows.map((row) => ({
        ...row,
        amount: BigInt(row.amount),
        paidAmount: BigInt(row.paidAmount),
      }));
    },

    /** Fecha del ultimo cobro VIGENTE de cada cuota (la mayor `receivedOn` de sus imputaciones); sin cobros, no figura. */
    async listLastPaymentDates(
      ctx: TenancyContext,
      installmentIds: readonly string[],
    ): Promise<Map<string, string>> {
      if (installmentIds.length === 0) return new Map();
      const rows = await select<{ installmentId: string; receivedOn: string }>(
        ctx,
        `SELECT a."installmentId", to_char(max(p."receivedOn"), 'YYYY-MM-DD') AS "receivedOn"
           FROM "PaymentAllocation" a
           JOIN "LeasePayment" p ON p."id" = a."paymentId" AND p."tenantId" = a."tenantId"
          WHERE a."tenantId" = $1 AND a."installmentId" = ANY($2::uuid[]) AND p."status" = 'posted'
          GROUP BY a."installmentId"`,
        [tenantOf(ctx), [...installmentIds]],
      );
      return new Map(rows.map((row) => [row.installmentId, row.receivedOn]));
    },

    /** Imputaciones de la cuota (de cobros vigentes y revertidos) con el recibo de cada cobro, en orden cronologico. */
    async listInstallmentAllocations(
      ctx: TenancyContext,
      installmentId: string,
    ): Promise<InstallmentAllocationRow[]> {
      const rows = await select<Omit<InstallmentAllocationRow, "amount"> & { amount: string }>(
        ctx,
        `SELECT p."id" AS "paymentId", p."status" AS "paymentStatus", to_char(p."receivedOn", 'YYYY-MM-DD') AS "receivedOn",
                a."kind", a."installmentLineId", a."amount"::text AS "amount",
                r."id" AS "receiptId", r."pointOfSale" AS "receiptPointOfSale", r."number" AS "receiptNumber",
                r."voidedAt" AS "receiptVoidedAt"
           FROM "PaymentAllocation" a
           JOIN "LeasePayment" p ON p."id" = a."paymentId" AND p."tenantId" = a."tenantId"
           LEFT JOIN "Receipt" r ON r."paymentId" = p."id" AND r."tenantId" = p."tenantId"
           LEFT JOIN "InstallmentLine" l ON l."id" = a."installmentLineId" AND l."tenantId" = a."tenantId"
          WHERE a."tenantId" = $1 AND a."installmentId" = $2
          ORDER BY p."receivedOn", p."createdAt", p."id", (a."kind" = 'late_fee') DESC, l."position", a."id"`,
        [tenantOf(ctx), installmentId],
      );
      return rows.map((row) => ({ ...row, amount: BigInt(row.amount) }));
    },

    // --- anulacion de una cuota emitida (L22-09 / L22-10) --------------------------------------------------------------

    /** Asiento A de la cuota (el que la anulacion revierte); `null` si nunca se emitio. */
    async findIssueTransactionId(
      ctx: TenancyContext,
      installmentId: string,
    ): Promise<string | null> {
      const rows = await select<{ issueTransactionId: string | null }>(
        ctx,
        `SELECT "issueTransactionId" FROM "Installment" WHERE "tenantId" = $1 AND "id" = $2`,
        [tenantOf(ctx), installmentId],
      );
      return rows[0]?.issueTransactionId ?? null;
    },

    /** Cantidad de imputaciones de cobros VIGENTES sobre la cuota (la unica forma de que tenga cobros). */
    async countPostedAllocations(ctx: TenancyContext, installmentId: string): Promise<number> {
      const rows = await select<{ n: string }>(
        ctx,
        `SELECT count(*)::text AS n
           FROM "PaymentAllocation" a
           JOIN "LeasePayment" p ON p."id" = a."paymentId" AND p."tenantId" = a."tenantId"
          WHERE a."tenantId" = $1 AND a."installmentId" = $2 AND p."status" = 'posted'`,
        [tenantOf(ctx), installmentId],
      );
      return Number(rows[0]?.n ?? 0);
    },

    /**
     * `issued → void` con la reversa del asiento A. `false` si la cuota ya no esta `issued` o tiene algo cobrado
     * (`paidAmount` distinto de cero). Debe correr con el contrato y la cuota bloqueados y DESPUES de asentar la reversa.
     */
    async markIssuedVoid(
      ctx: TenancyContext,
      installmentId: string,
      input: { voidTransactionId: string; at: Date },
    ): Promise<boolean> {
      const rows = await select<{ id: string }>(
        ctx,
        `UPDATE "Installment"
            SET "status" = 'void', "voidedAt" = $3::timestamptz, "voidTransactionId" = $4::uuid, "updatedAt" = now()
          WHERE "tenantId" = $1 AND "id" = $2 AND "status" = 'issued' AND "paidAmount" = 0
          RETURNING "id"`,
        [tenantOf(ctx), installmentId, input.at, input.voidTransactionId],
      );
      return rows.length > 0;
    },
  };
}

export type InstallmentsCollectionRepository = ReturnType<
  typeof createInstallmentsCollectionRepository
>;
