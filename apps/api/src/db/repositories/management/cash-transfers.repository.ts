import type {
  CashAccountKind,
  CashCustody,
  CashTransferKind,
  CashTransferStatus,
  CoverageLiabilityCode,
  ManagementCurrency,
  ReversalReasonCode,
} from "@smartprop/shared";
import { QueryTypes, type Sequelize } from "sequelize";
import { TenancyError, type TenancyContext } from "../../../shared/tenancy/index.js";

/**
 * Acceso SQL de los traspasos entre cajas y de la cobertura de terceros (D47, GM5-05; modelo-datos §8.3.1, L18-22..24 y L22-13). SQL
 * crudo permitido solo aca. Todo corre en la transaccion del contexto que recibe (este repositorio NUNCA abre ni cierra una) y lleva
 * `tenantId = $1` explicito con el del contexto, ademas de RLS. Nada del usuario se interpola: los valores viajan como parametros.
 * Los dias salen como `YYYY-MM-DD` (`to_char`) y los montos como `bigint` exacto (`::text` -> `BigInt`).
 *
 * ORDEN DE BLOQUEOS (O-40), el mismo en toda la gestion y sin ciclos:
 *   clave de idempotencia (advisory, solo crear) -> fila del traspaso (`FOR UPDATE`, solo revertir) -> cajas (`FOR SHARE`, por `id`)
 *   -> sub-cuentas del libro que falten (`LedgerService.ensureAccount`, en orden estable) -> moneda del libro (dentro de `LedgerService`).
 * Los saldos y la cobertura se leen SIEMPRE despues de tomar la moneda del libro.
 */

export interface TransferCashAccountRow {
  id: string;
  name: string;
  kind: CashAccountKind;
  custody: CashCustody;
  currency: ManagementCurrency;
  isActive: boolean;
}

export interface CashTransferRow {
  id: string;
  kind: CashTransferKind;
  fromCashAccountId: string;
  fromName: string;
  fromKind: CashAccountKind;
  fromCustody: CashCustody;
  toCashAccountId: string;
  toName: string;
  toKind: CashAccountKind;
  toCustody: CashCustody;
  currency: ManagementCurrency;
  amount: bigint;
  feesRecognizedAmount: bigint;
  occurredOn: string;
  reference: string | null;
  status: CashTransferStatus;
  requestHash: string;
  transactionId: string;
  reversedAt: Date | null;
  reversalReasonCode: ReversalReasonCode | null;
  createdAt: Date;
}

export interface NewCashTransfer {
  id: string;
  kind: CashTransferKind;
  fromCashAccountId: string;
  toCashAccountId: string;
  amount: bigint;
  feesRecognizedAmount: bigint;
  occurredOn: string;
  reference: string | null;
  idempotencyKey: string;
  requestHash: string;
  transactionId: string;
  createdBy: string;
}

export interface CashTransferListPlan {
  from?: string | undefined;
  to?: string | undefined;
  limit: number;
  offset: number;
}

/** Saldos que la cobertura necesita, de UNA moneda: cada caja de terceros y cada sub-cuenta de pasivo (con su saldo normal). */
export interface CoverageSnapshot {
  currency: ManagementCurrency;
  cashAccounts: Array<{ id: string; name: string; kind: CashAccountKind; balance: bigint }>;
  liabilities: Record<CoverageLiabilityCode, bigint[]>;
}

type RawTransferRow = Omit<CashTransferRow, "amount" | "feesRecognizedAmount"> & {
  amount: string;
  feesRecognizedAmount: string;
};

const TRANSFER_FROM = `"CashTransfer" t
  JOIN "CashAccount" f ON f."id" = t."fromCashAccountId" AND f."tenantId" = t."tenantId"
  JOIN "CashAccount" d ON d."id" = t."toCashAccountId" AND d."tenantId" = t."tenantId"`;

const TRANSFER_COLUMNS = `t."id", t."kind", t."fromCashAccountId", f."name" AS "fromName", f."kind" AS "fromKind",
  f."custody" AS "fromCustody", t."toCashAccountId", d."name" AS "toName", d."kind" AS "toKind", d."custody" AS "toCustody",
  f."currency", t."amount"::text AS "amount", t."feesRecognizedAmount"::text AS "feesRecognizedAmount",
  to_char(t."occurredOn", 'YYYY-MM-DD') AS "occurredOn", t."reference", t."status", t."requestHash", t."transactionId",
  t."reversedAt", t."reversalReasonCode", t."createdAt"`;

function tenantOf(ctx: TenancyContext): string {
  if (ctx.kind !== "tenant" || !ctx.tenantId) {
    throw new TenancyError("Los traspasos solo se usan desde el contexto de un tenant");
  }
  return ctx.tenantId;
}

const toTransferRow = (raw: RawTransferRow): CashTransferRow => ({
  ...raw,
  amount: BigInt(raw.amount),
  feesRecognizedAmount: BigInt(raw.feesRecognizedAmount),
});

export function createCashTransfersRepository(sequelize: Sequelize) {
  async function select<T extends object>(
    ctx: TenancyContext,
    sql: string,
    bind: unknown[],
  ): Promise<T[]> {
    return sequelize.query<T>(sql, { bind, transaction: ctx.transaction, type: QueryTypes.SELECT });
  }

  return {
    // --- idempotencia -------------------------------------------------------------------------------------------------

    /**
     * Serializa a los pedidos con la MISMA clave en este tenant (`pg_advisory_xact_lock`, se libera al terminar la transaccion): el
     * segundo espera al primero y despues ve su traspaso. Es el PRIMER bloqueo de un traspaso; pedidos con otra clave no se esperan.
     */
    async lockIdempotencyKey(ctx: TenancyContext, key: string): Promise<void> {
      await select(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))`, [
        `cash_transfer_key:${tenantOf(ctx)}:${key}`,
      ]);
    },

    async findByKey(
      ctx: TenancyContext,
      key: string,
    ): Promise<{ id: string; requestHash: string } | null> {
      const rows = await select<{ id: string; requestHash: string }>(
        ctx,
        `SELECT "id", "requestHash" FROM "CashTransfer" WHERE "tenantId" = $1 AND "idempotencyKey" = $2`,
        [tenantOf(ctx), key],
      );
      return rows[0] ?? null;
    },

    // --- cajas --------------------------------------------------------------------------------------------------------

    /**
     * Las cajas pedidas del tenant, bloqueadas `FOR SHARE` en orden de `id` (dos traspasos con las cajas cruzadas no se esperan: el
     * bloqueo compartido no choca con otro compartido; desactivar una caja, `FOR UPDATE`, espera a que este traspaso termine y quien
     * llega despues la ve inactiva, D48 O-45). Las que no se ven (otro tenant o inexistentes) no vuelven: el servicio responde 404.
     */
    async lockCashAccounts(
      ctx: TenancyContext,
      ids: readonly string[],
    ): Promise<TransferCashAccountRow[]> {
      return select<TransferCashAccountRow>(
        ctx,
        `SELECT c."id", c."name", c."kind", c."custody", c."currency", c."isActive"
           FROM "CashAccount" c
          WHERE c."tenantId" = $1 AND c."id" = ANY($2::uuid[])
          ORDER BY c."id"
            FOR SHARE OF c`,
        [tenantOf(ctx), [...ids]],
      );
    },

    // --- traspasos ----------------------------------------------------------------------------------------------------

    /** El traspaso con sus dos cajas; con `lock`, `FOR UPDATE` sobre la fila del traspaso (serializa dos reversas). */
    async findTransfer(
      ctx: TenancyContext,
      id: string,
      options: { lock?: boolean } = {},
    ): Promise<CashTransferRow | null> {
      const rows = await select<RawTransferRow>(
        ctx,
        `SELECT ${TRANSFER_COLUMNS} FROM ${TRANSFER_FROM}
          WHERE t."tenantId" = $1 AND t."id" = $2${options.lock ? ` FOR UPDATE OF t` : ""}`,
        [tenantOf(ctx), id],
      );
      return rows[0] ? toTransferRow(rows[0]) : null;
    },

    async listTransfers(
      ctx: TenancyContext,
      plan: CashTransferListPlan,
    ): Promise<{ rows: CashTransferRow[]; total: number }> {
      const bind: unknown[] = [tenantOf(ctx)];
      const where = [`t."tenantId" = $1`];
      if (plan.from !== undefined) {
        bind.push(plan.from);
        where.push(`t."occurredOn" >= $${bind.length}::date`);
      }
      if (plan.to !== undefined) {
        bind.push(plan.to);
        where.push(`t."occurredOn" <= $${bind.length}::date`);
      }
      const filter = where.join(" AND ");
      const total = Number(
        (
          await select<{ n: string }>(
            ctx,
            `SELECT count(*)::text AS n FROM "CashTransfer" t WHERE ${filter}`,
            bind,
          )
        )[0]?.n ?? 0,
      );
      const rows = await select<RawTransferRow>(
        ctx,
        `SELECT ${TRANSFER_COLUMNS} FROM ${TRANSFER_FROM} WHERE ${filter}
          ORDER BY t."occurredOn" DESC, t."createdAt" DESC, t."id"
          LIMIT $${bind.length + 1} OFFSET $${bind.length + 2}`,
        [...bind, plan.limit, plan.offset],
      );
      return { rows: rows.map(toTransferRow), total };
    },

    async insertTransfer(ctx: TenancyContext, input: NewCashTransfer): Promise<void> {
      await select(
        ctx,
        `INSERT INTO "CashTransfer"
           ("id","tenantId","kind","fromCashAccountId","toCashAccountId","amount","feesRecognizedAmount","occurredOn","reference",
            "idempotencyKey","requestHash","transactionId","createdBy")
         VALUES ($1,$2,$3,$4,$5,$6::bigint,$7::bigint,$8::date,$9,$10,$11,$12,$13)`,
        [
          input.id,
          tenantOf(ctx),
          input.kind,
          input.fromCashAccountId,
          input.toCashAccountId,
          input.amount.toString(),
          input.feesRecognizedAmount.toString(),
          input.occurredOn,
          input.reference,
          input.idempotencyKey,
          input.requestHash,
          input.transactionId,
          input.createdBy,
        ],
      );
    },

    /** `posted -> reversed` con los campos de reversa (lo unico que el disparador admite). `false` si ya no estaba `posted`. */
    async markReversed(
      ctx: TenancyContext,
      id: string,
      input: { reversalTransactionId: string; reasonCode: ReversalReasonCode; at: Date },
    ): Promise<boolean> {
      const rows = await select<{ id: string }>(
        ctx,
        `UPDATE "CashTransfer"
            SET "status" = 'reversed', "reversedAt" = $3::timestamptz, "reversalTransactionId" = $4,
                "reversalReasonCode" = $5, "updatedAt" = now()
          WHERE "tenantId" = $1 AND "id" = $2 AND "status" = 'posted'
          RETURNING "id"`,
        [tenantOf(ctx), id, input.at, input.reversalTransactionId, input.reasonCode],
      );
      return rows.length > 0;
    },

    // --- cobertura de terceros (INV-07) -------------------------------------------------------------------------------

    /**
     * Saldos de la cobertura, por moneda (o de una sola con `currency`), en UNA sola consulta (una sola foto): cada caja de custodia
     * `third_party` (incluidas las inactivas, que pueden tener saldo tras una reversa) y cada sub-cuenta de `2.1`, `2.3`, `2.4` y `2.7`.
     * Lee la vista de saldos DENTRO de la capa de datos (la unica que puede, N3). Quien decide con estos saldos debe haber tomado antes
     * el bloqueo por moneda del libro (`LedgerService.cashAccountBalances` con `lockCurrency`).
     */
    async readCoverage(
      ctx: TenancyContext,
      currency: ManagementCurrency | null = null,
    ): Promise<CoverageSnapshot[]> {
      const rows = await select<{
        type: "cash" | "liability";
        currency: ManagementCurrency;
        id: string | null;
        name: string | null;
        kind: CashAccountKind | null;
        code: CoverageLiabilityCode | null;
        balance: string;
      }>(
        ctx,
        `SELECT 'cash' AS "type", c."currency", c."id", c."name", c."kind", NULL::text AS "code",
                COALESCE(sum(b."balance"), 0)::text AS "balance"
           FROM "CashAccount" c
           LEFT JOIN "LedgerAccount" a ON a."cashAccountId" = c."id" AND a."tenantId" = c."tenantId"
           LEFT JOIN "LedgerBalance" b ON b."accountId" = a."id" AND b."tenantId" = a."tenantId"
          WHERE c."tenantId" = $1 AND c."custody" = 'third_party' AND ($2::text IS NULL OR c."currency" = $2::text)
          GROUP BY c."id"
         UNION ALL
         SELECT 'liability', b."currency", NULL::uuid, NULL::text, NULL::text, a."code", b."balance"::text
           FROM "LedgerBalance" b
           JOIN "LedgerAccount" a ON a."id" = b."accountId" AND a."tenantId" = b."tenantId"
          WHERE b."tenantId" = $1 AND a."code" IN ('2.1', '2.3', '2.4', '2.7')
            AND ($2::text IS NULL OR b."currency" = $2::text)`,
        [tenantOf(ctx), currency],
      );
      const byCurrency = new Map<ManagementCurrency, CoverageSnapshot>();
      const snapshotOf = (c: ManagementCurrency): CoverageSnapshot => {
        let snapshot = byCurrency.get(c);
        if (!snapshot) {
          snapshot = {
            currency: c,
            cashAccounts: [],
            liabilities: { "2.1": [], "2.3": [], "2.4": [], "2.7": [] },
          };
          byCurrency.set(c, snapshot);
        }
        return snapshot;
      };
      for (const row of rows) {
        const snapshot = snapshotOf(row.currency);
        if (row.type === "cash" && row.id && row.name && row.kind) {
          snapshot.cashAccounts.push({
            id: row.id,
            name: row.name,
            kind: row.kind,
            balance: BigInt(row.balance),
          });
        } else if (row.type === "liability" && row.code) {
          snapshot.liabilities[row.code].push(BigInt(row.balance));
        }
      }
      // Con `currency` pedida, siempre vuelve su foto aunque este vacia (cobertura 0).
      if (currency !== null) snapshotOf(currency);
      for (const snapshot of byCurrency.values()) {
        snapshot.cashAccounts.sort(
          (x, y) =>
            x.name.toLowerCase().localeCompare(y.name.toLowerCase()) || x.id.localeCompare(y.id),
        );
      }
      return [...byCurrency.values()];
    },
  };
}

export type CashTransfersRepository = ReturnType<typeof createCashTransfersRepository>;
