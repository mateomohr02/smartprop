import type {
  CashAccountKind,
  CashCustody,
  LedgerAccountCode,
  LedgerAccountType,
  LedgerDirection,
  LedgerNormalBalance,
  LedgerSourceType,
  LedgerTransactionKind,
  ManagementCurrency,
  ReversalReasonCode,
} from "@smartprop/shared";
import { QueryTypes, type Sequelize } from "sequelize";
import { TenancyError, type TenancyContext } from "../../../shared/tenancy/index.js";

/**
 * Acceso SQL del libro de la gestion (D47, modelo-datos §8). SQL crudo permitido solo aca. Todo corre en la transaccion del
 * contexto que recibe (la del llamador: este repositorio NUNCA abre ni cierra una) y lleva `tenantId = $1` explicito con el del
 * contexto, ademas de RLS. Nada del usuario se interpola: los valores viajan como parametros y lo unico que se compone son
 * fragmentos fijos. Los montos viajan como texto y vuelven como texto (`bigint` de Postgres), nunca como `number`.
 *
 * Solo el servicio `ledger` lo usa: es el UNICO que inserta en `LedgerTransaction` y `LedgerEntry`.
 */

export interface LedgerAccountRow {
  id: string;
  code: LedgerAccountCode;
  type: LedgerAccountType;
  normalBalance: LedgerNormalBalance;
  currency: ManagementCurrency;
  personId: string | null;
  contractId: string | null;
  cashAccountId: string | null;
  isActive: boolean;
}

export interface LedgerTransactionRow {
  id: string;
  kind: LedgerTransactionKind;
  /** `YYYY-MM-DD`. */
  occurredOn: string;
  sourceType: LedgerSourceType;
  sourceId: string;
  idempotencyKey: string;
  reversesTransactionId: string | null;
  reasonCode: ReversalReasonCode | null;
  createdBy: string | null;
  createdAt: Date;
}

export interface LedgerEntryRow {
  transactionId: string;
  lineNo: number;
  accountId: string;
  direction: LedgerDirection;
  /** Entero en la unidad minima, como texto (`bigint`). */
  amount: string;
  currency: ManagementCurrency;
}

export interface CashAccountRow {
  id: string;
  name: string;
  kind: CashAccountKind;
  custody: CashCustody;
  currency: ManagementCurrency;
  isActive: boolean;
}

export interface NewTransaction {
  kind: LedgerTransactionKind;
  occurredOn: string;
  sourceType: LedgerSourceType;
  sourceId: string;
  idempotencyKey: string;
  reversesTransactionId: string | null;
  reasonCode: ReversalReasonCode | null;
  createdBy: string | null;
}

export interface NewEntry {
  accountId: string;
  direction: LedgerDirection;
  amount: bigint;
  currency: ManagementCurrency;
}

export interface AccountKey {
  code: LedgerAccountCode;
  currency: ManagementCurrency;
  personId: string | null;
  contractId: string | null;
  cashAccountId: string | null;
}

export interface NewAccount extends AccountKey {
  type: LedgerAccountType;
  normalBalance: LedgerNormalBalance;
}

/** Totales de una cuenta (`bigint` como texto). */
export interface AccountTotalsRow {
  accountId: string;
  currency: ManagementCurrency;
  debitTotal: string;
  creditTotal: string;
  balance: string;
}

export interface LedgerLineRow {
  accountId: string;
  transactionId: string;
  lineNo: number;
  occurredOn: string;
  kind: LedgerTransactionKind;
  sourceType: LedgerSourceType;
  sourceId: string;
  direction: LedgerDirection;
  amount: string;
  currency: ManagementCurrency;
  createdAt: Date;
}

export interface TransactionListPlan {
  from?: string | undefined;
  to?: string | undefined;
  kind?: LedgerTransactionKind | undefined;
  order: "asc" | "desc";
  limit: number;
  offset: number;
}

export interface LineListPlan {
  from?: string | undefined;
  to?: string | undefined;
  order: "asc" | "desc";
  limit: number;
  offset: number;
}

const TX_COLUMNS = `t."id", t."kind", to_char(t."occurredOn", 'YYYY-MM-DD') AS "occurredOn", t."sourceType", t."sourceId",
  t."idempotencyKey", t."reversesTransactionId", t."reasonCode", t."createdBy", t."createdAt"`;

const ACCOUNT_COLUMNS = `a."id", a."code", a."type", a."normalBalance", a."currency", a."personId", a."contractId",
  a."cashAccountId", a."isActive"`;

/** Tenant del contexto: este repositorio solo trabaja con el contexto de un tenant (jamas `system` ni `superadmin`). */
function tenantOf(ctx: TenancyContext): string {
  if (ctx.kind !== "tenant" || !ctx.tenantId) {
    throw new TenancyError("El libro solo se usa desde el contexto de un tenant");
  }
  return ctx.tenantId;
}

export function createLedgerRepository(sequelize: Sequelize) {
  async function select<T extends object>(
    ctx: TenancyContext,
    sql: string,
    bind: unknown[],
  ): Promise<T[]> {
    return sequelize.query<T>(sql, {
      bind,
      transaction: ctx.transaction,
      type: QueryTypes.SELECT,
    });
  }

  /** Dia `YYYY-MM-DD` del `Tenant.timezone`. `null` si el tenant no se ve (no deberia pasar con RLS). */
  async function findTimezone(ctx: TenancyContext): Promise<string | null> {
    const rows = await select<{ timezone: string }>(
      ctx,
      `SELECT "timezone" FROM "Tenant" WHERE "id" = $1`,
      [tenantOf(ctx)],
    );
    return rows[0]?.timezone ?? null;
  }

  return {
    findTimezone,

    // --- asientos -----------------------------------------------------------------------------------------------------

    async findTransactionByKey(
      ctx: TenancyContext,
      idempotencyKey: string,
    ): Promise<LedgerTransactionRow | null> {
      const rows = await select<LedgerTransactionRow>(
        ctx,
        `SELECT ${TX_COLUMNS} FROM "LedgerTransaction" t WHERE t."tenantId" = $1 AND t."idempotencyKey" = $2`,
        [tenantOf(ctx), idempotencyKey],
      );
      return rows[0] ?? null;
    },

    async findTransactionById(
      ctx: TenancyContext,
      id: string,
    ): Promise<LedgerTransactionRow | null> {
      const rows = await select<LedgerTransactionRow>(
        ctx,
        `SELECT ${TX_COLUMNS} FROM "LedgerTransaction" t WHERE t."tenantId" = $1 AND t."id" = $2`,
        [tenantOf(ctx), id],
      );
      return rows[0] ?? null;
    },

    /** La reversa de una transaccion (a lo sumo una, INV-03). */
    async findReversalOf(
      ctx: TenancyContext,
      transactionId: string,
    ): Promise<LedgerTransactionRow | null> {
      const rows = await select<LedgerTransactionRow>(
        ctx,
        `SELECT ${TX_COLUMNS} FROM "LedgerTransaction" t
          WHERE t."tenantId" = $1 AND t."reversesTransactionId" = $2`,
        [tenantOf(ctx), transactionId],
      );
      return rows[0] ?? null;
    },

    /** Para cada transaccion de `ids` que tiene reversa, el ID de esa reversa. */
    async findReversalIds(
      ctx: TenancyContext,
      ids: readonly string[],
    ): Promise<Map<string, string>> {
      if (ids.length === 0) return new Map();
      const rows = await select<{ original: string; reversal: string }>(
        ctx,
        `SELECT t."reversesTransactionId" AS "original", t."id" AS "reversal" FROM "LedgerTransaction" t
          WHERE t."tenantId" = $1 AND t."reversesTransactionId" = ANY($2::uuid[])`,
        [tenantOf(ctx), [...ids]],
      );
      return new Map(rows.map((row) => [row.original, row.reversal]));
    },

    async findEntries(ctx: TenancyContext, ids: readonly string[]): Promise<LedgerEntryRow[]> {
      if (ids.length === 0) return [];
      return select<LedgerEntryRow>(
        ctx,
        `SELECT e."transactionId", e."lineNo", e."accountId", e."direction", e."amount"::text AS "amount", e."currency"
           FROM "LedgerEntry" e
          WHERE e."tenantId" = $1 AND e."transactionId" = ANY($2::uuid[])
          ORDER BY e."transactionId", e."lineNo"`,
        [tenantOf(ctx), [...ids]],
      );
    },

    /**
     * Inserta el encabezado. Con una clave ya usada, o con una reversa de una transaccion que ya tiene la suya, NO falla ni
     * aborta la transaccion: devuelve `null` (si otra transaccion en curso choca, espera a que confirme o revierta; asi dos
     * reintentos en paralelo dan un solo asiento). El llamador distingue los dos casos buscando la clave.
     */
    async insertTransaction(ctx: TenancyContext, tx: NewTransaction): Promise<string | null> {
      const rows = await select<{ id: string }>(
        ctx,
        `INSERT INTO "LedgerTransaction"
           ("tenantId","kind","occurredOn","sourceType","sourceId","idempotencyKey","reversesTransactionId","reasonCode","createdBy")
         VALUES ($1,$2,$3::date,$4,$5,$6,$7,$8,$9)
         ON CONFLICT DO NOTHING
         RETURNING "id"`,
        [
          tenantOf(ctx),
          tx.kind,
          tx.occurredOn,
          tx.sourceType,
          tx.sourceId,
          tx.idempotencyKey,
          tx.reversesTransactionId,
          tx.reasonCode,
          tx.createdBy,
        ],
      );
      return rows[0]?.id ?? null;
    },

    /**
     * Serializa a los que registran asientos de la misma moneda en este tenant (`pg_advisory_xact_lock`, se libera al terminar
     * la transaccion del llamador). Sin esto, dos asientos en paralelo podrian pasar juntos el tope acumulado.
     */
    async lockCurrency(ctx: TenancyContext, currency: ManagementCurrency): Promise<void> {
      await select(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))`, [
        `ledger:${tenantOf(ctx)}:${currency}`,
      ]);
    },

    /**
     * Suma de los debitos del tenant en `currency` de los asientos que NO son reversa (= la de los creditos, INV-01), como
     * texto. Es el volumen bruto que acota cualquier saldo, total o balance de comprobacion (ver `LEDGER_VOLUME_LIMIT`).
     */
    async debitVolume(ctx: TenancyContext, currency: ManagementCurrency): Promise<string> {
      const rows = await select<{ total: string }>(
        ctx,
        `SELECT COALESCE(sum(e."amount"), 0)::text AS "total"
           FROM "LedgerEntry" e
           JOIN "LedgerTransaction" t ON t."id" = e."transactionId" AND t."tenantId" = e."tenantId"
          WHERE e."tenantId" = $1 AND e."currency" = $2 AND e."direction" = 'debit' AND t."kind" <> 'reversal'`,
        [tenantOf(ctx), currency],
      );
      return rows[0]?.total ?? "0";
    },

    /** Inserta todos los movimientos del asiento (numerados desde 1, en el orden recibido) en una sola sentencia. */
    async insertEntries(
      ctx: TenancyContext,
      transactionId: string,
      entries: readonly NewEntry[],
    ): Promise<void> {
      await select(
        ctx,
        `INSERT INTO "LedgerEntry" ("tenantId","transactionId","lineNo","accountId","direction","amount","currency")
         SELECT $1, $2, u.n, u.a, u.d, u.m::bigint, u.c
           FROM unnest($3::int[], $4::uuid[], $5::text[], $6::text[], $7::text[]) AS u(n, a, d, m, c)`,
        [
          tenantOf(ctx),
          transactionId,
          entries.map((_, index) => index + 1),
          entries.map((entry) => entry.accountId),
          entries.map((entry) => entry.direction),
          entries.map((entry) => entry.amount.toString()),
          entries.map((entry) => entry.currency),
        ],
      );
    },

    // --- cuentas ------------------------------------------------------------------------------------------------------

    async findAccountsByIds(
      ctx: TenancyContext,
      ids: readonly string[],
    ): Promise<LedgerAccountRow[]> {
      if (ids.length === 0) return [];
      return select<LedgerAccountRow>(
        ctx,
        `SELECT ${ACCOUNT_COLUMNS} FROM "LedgerAccount" a WHERE a."tenantId" = $1 AND a."id" = ANY($2::uuid[])`,
        [tenantOf(ctx), [...ids]],
      );
    },

    /** La sub-cuenta exacta (`IS NOT DISTINCT FROM`: los nulos cuentan, como en el indice unico `NULLS NOT DISTINCT`). */
    async findAccount(ctx: TenancyContext, key: AccountKey): Promise<LedgerAccountRow | null> {
      const rows = await select<LedgerAccountRow>(
        ctx,
        `SELECT ${ACCOUNT_COLUMNS} FROM "LedgerAccount" a
          WHERE a."tenantId" = $1 AND a."code" = $2 AND a."currency" = $3
            AND a."personId" IS NOT DISTINCT FROM $4::uuid
            AND a."contractId" IS NOT DISTINCT FROM $5::uuid
            AND a."cashAccountId" IS NOT DISTINCT FROM $6::uuid`,
        [tenantOf(ctx), key.code, key.currency, key.personId, key.contractId, key.cashAccountId],
      );
      return rows[0] ?? null;
    },

    /** Crea la sub-cuenta; si ya existe (tambien si otra transaccion la crea a la vez) no hace nada y devuelve `null`. */
    async insertAccount(ctx: TenancyContext, account: NewAccount): Promise<string | null> {
      const rows = await select<{ id: string }>(
        ctx,
        `INSERT INTO "LedgerAccount"
           ("tenantId","code","type","normalBalance","currency","personId","contractId","cashAccountId")
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT DO NOTHING
         RETURNING "id"`,
        [
          tenantOf(ctx),
          account.code,
          account.type,
          account.normalBalance,
          account.currency,
          account.personId,
          account.contractId,
          account.cashAccountId,
        ],
      );
      return rows[0]?.id ?? null;
    },

    async findCashAccount(ctx: TenancyContext, id: string): Promise<CashAccountRow | null> {
      const rows = await select<CashAccountRow>(
        ctx,
        `SELECT c."id", c."name", c."kind", c."custody", c."currency", c."isActive" FROM "CashAccount" c
          WHERE c."tenantId" = $1 AND c."id" = $2`,
        [tenantOf(ctx), id],
      );
      return rows[0] ?? null;
    },

    /** Cajas de `ids` que estan inactivas (las que no se ven, por otro tenant, no aparecen). */
    async findInactiveCashAccountIds(
      ctx: TenancyContext,
      ids: readonly string[],
    ): Promise<Set<string>> {
      if (ids.length === 0) return new Set();
      const rows = await select<{ id: string }>(
        ctx,
        `SELECT c."id" FROM "CashAccount" c
          WHERE c."tenantId" = $1 AND c."id" = ANY($2::uuid[]) AND NOT c."isActive"`,
        [tenantOf(ctx), [...ids]],
      );
      return new Set(rows.map((row) => row.id));
    },

    async findCashAccountNames(
      ctx: TenancyContext,
      ids: readonly string[],
    ): Promise<Map<string, string>> {
      if (ids.length === 0) return new Map();
      const rows = await select<{ id: string; name: string }>(
        ctx,
        `SELECT c."id", c."name" FROM "CashAccount" c WHERE c."tenantId" = $1 AND c."id" = ANY($2::uuid[])`,
        [tenantOf(ctx), [...ids]],
      );
      return new Map(rows.map((row) => [row.id, row.name]));
    },

    /** Cuentas de un contrato (`1.4`, `2.3`) o de una persona (`2.1`, `2.2`, ...), en `currency` si se indica. */
    async findAccountsBySubject(
      ctx: TenancyContext,
      subject: { contractId: string } | { personId: string },
      filter: { codes: readonly LedgerAccountCode[]; currency?: ManagementCurrency | undefined },
    ): Promise<LedgerAccountRow[]> {
      const column = "contractId" in subject ? "contractId" : "personId";
      const id = "contractId" in subject ? subject.contractId : subject.personId;
      return select<LedgerAccountRow>(
        ctx,
        `SELECT ${ACCOUNT_COLUMNS} FROM "LedgerAccount" a
          WHERE a."tenantId" = $1 AND a."${column}" = $2 AND a."code" = ANY($3::text[])
            AND ($4::text IS NULL OR a."currency" = $4::text)
          ORDER BY a."code", a."currency"`,
        [tenantOf(ctx), id, [...filter.codes], filter.currency ?? null],
      );
    },

    // --- saldos -------------------------------------------------------------------------------------------------------

    /** Saldos actuales desde la vista `LedgerBalance` (INV-04). Sin `accountIds`, todas las cuentas del tenant. */
    async balances(
      ctx: TenancyContext,
      accountIds?: readonly string[],
    ): Promise<AccountTotalsRow[]> {
      return select<AccountTotalsRow>(
        ctx,
        `SELECT b."accountId", b."currency", b."debitTotal"::text AS "debitTotal", b."creditTotal"::text AS "creditTotal",
                b."balance"::text AS "balance"
           FROM "LedgerBalance" b
          WHERE b."tenantId" = $1 AND ($2::uuid[] IS NULL OR b."accountId" = ANY($2::uuid[]))
          ORDER BY b."accountId"`,
        [tenantOf(ctx), accountIds ? [...accountIds] : null],
      );
    },

    /** Saldo actual de cada caja de `cashAccountIds` (vista `LedgerBalance`, INV-04). Una caja sin cuenta del libro no aparece. */
    async balancesByCashAccount(
      ctx: TenancyContext,
      cashAccountIds: readonly string[],
    ): Promise<Array<{ cashAccountId: string; balance: string }>> {
      if (cashAccountIds.length === 0) return [];
      return select<{ cashAccountId: string; balance: string }>(
        ctx,
        `SELECT a."cashAccountId", COALESCE(sum(b."balance"), 0)::text AS "balance"
           FROM "LedgerAccount" a
           JOIN "LedgerBalance" b ON b."accountId" = a."id" AND b."tenantId" = a."tenantId"
          WHERE a."tenantId" = $1 AND a."cashAccountId" = ANY($2::uuid[])
          GROUP BY a."cashAccountId"`,
        [tenantOf(ctx), [...cashAccountIds]],
      );
    },

    /** Cuentas del libro de una caja (una por caja desde que `cash` la crea; las sembradas a mano pueden no tenerla). */
    async findLedgerAccountIdsOfCash(
      ctx: TenancyContext,
      cashAccountId: string,
    ): Promise<string[]> {
      const rows = await select<{ id: string }>(
        ctx,
        `SELECT a."id" FROM "LedgerAccount" a WHERE a."tenantId" = $1 AND a."cashAccountId" = $2 ORDER BY a."createdAt", a."id"`,
        [tenantOf(ctx), cashAccountId],
      );
      return rows.map((row) => row.id);
    },

    /**
     * Totales de cada cuenta hasta el cierre de `asOf` inclusive (`occurredOn <= asOf`), o antes de `before` (exclusive).
     * Suma los movimientos: es la misma cuenta que la vista, con corte de fecha. `onlyWithMovements` omite las cuentas sin
     * movimientos en el rango (el balance de comprobacion no lista cuentas vacias).
     */
    async totalsUntil(
      ctx: TenancyContext,
      cut: { asOf: string } | { before: string },
      options: { accountIds?: readonly string[]; onlyWithMovements?: boolean } = {},
    ): Promise<AccountTotalsRow[]> {
      const inclusive = "asOf" in cut;
      const day = inclusive ? cut.asOf : cut.before;
      const comparison = inclusive ? `e."occurredOn" <= $2::date` : `e."occurredOn" < $2::date`;
      return select<AccountTotalsRow>(
        ctx,
        `SELECT a."id" AS "accountId", a."currency",
                COALESCE(sum(e."amount") FILTER (WHERE e."direction" = 'debit'), 0)::text AS "debitTotal",
                COALESCE(sum(e."amount") FILTER (WHERE e."direction" = 'credit'), 0)::text AS "creditTotal",
                (CASE WHEN a."normalBalance" = 'debit'
                      THEN COALESCE(sum(e."amount") FILTER (WHERE e."direction" = 'debit'), 0)
                         - COALESCE(sum(e."amount") FILTER (WHERE e."direction" = 'credit'), 0)
                      ELSE COALESCE(sum(e."amount") FILTER (WHERE e."direction" = 'credit'), 0)
                         - COALESCE(sum(e."amount") FILTER (WHERE e."direction" = 'debit'), 0)
                 END)::text AS "balance"
           FROM "LedgerAccount" a
           LEFT JOIN "LedgerEntry" e
             ON e."accountId" = a."id" AND e."tenantId" = a."tenantId" AND ${comparison}
          WHERE a."tenantId" = $1 AND ($3::uuid[] IS NULL OR a."id" = ANY($3::uuid[]))
          GROUP BY a."id", a."currency", a."normalBalance"
         HAVING ($4::boolean IS NOT TRUE OR count(e."id") > 0)
          ORDER BY a."id"`,
        [
          tenantOf(ctx),
          day,
          options.accountIds ? [...options.accountIds] : null,
          options.onlyWithMovements ?? false,
        ],
      );
    },

    /** Cuentas con al menos un movimiento hasta `asOf` (para el balance de comprobacion), ordenadas por codigo. */
    async findAccountsWithMovements(
      ctx: TenancyContext,
      asOf: string,
    ): Promise<LedgerAccountRow[]> {
      return select<LedgerAccountRow>(
        ctx,
        `SELECT ${ACCOUNT_COLUMNS} FROM "LedgerAccount" a
          WHERE a."tenantId" = $1
            AND EXISTS (SELECT 1 FROM "LedgerEntry" e
                         WHERE e."tenantId" = a."tenantId" AND e."accountId" = a."id" AND e."occurredOn" <= $2::date)
          ORDER BY a."currency", a."code", a."id"`,
        [tenantOf(ctx), asOf],
      );
    },

    // --- listados -----------------------------------------------------------------------------------------------------

    /** Libro diario: encabezados paginados (sin movimientos; el servicio los une con `findEntries`). */
    async listTransactions(
      ctx: TenancyContext,
      plan: TransactionListPlan,
    ): Promise<{ rows: LedgerTransactionRow[]; total: number }> {
      const direction = plan.order === "asc" ? "ASC" : "DESC";
      const where = `t."tenantId" = $1
          AND ($2::date IS NULL OR t."occurredOn" >= $2::date)
          AND ($3::date IS NULL OR t."occurredOn" <= $3::date)
          AND ($4::text IS NULL OR t."kind" = $4::text)`;
      const filters = [tenantOf(ctx), plan.from ?? null, plan.to ?? null, plan.kind ?? null];
      const [rows, counts] = await Promise.all([
        select<LedgerTransactionRow>(
          ctx,
          `SELECT ${TX_COLUMNS} FROM "LedgerTransaction" t WHERE ${where}
            ORDER BY t."occurredOn" ${direction}, t."createdAt" ${direction}, t."id" ${direction}
            LIMIT $5 OFFSET $6`,
          [...filters, plan.limit, plan.offset],
        ),
        select<{ total: string }>(
          ctx,
          `SELECT count(*)::text AS "total" FROM "LedgerTransaction" t WHERE ${where}`,
          filters,
        ),
      ]);
      return { rows, total: Number(counts[0]?.total ?? "0") };
    },

    /** Movimientos de las cuentas indicadas, en orden cronologico (cuenta corriente). */
    async linesOf(
      ctx: TenancyContext,
      accountIds: readonly string[],
      range: { from?: string | undefined; to?: string | undefined },
    ): Promise<LedgerLineRow[]> {
      if (accountIds.length === 0) return [];
      return select<LedgerLineRow>(
        ctx,
        `SELECT e."accountId", e."transactionId", e."lineNo", to_char(e."occurredOn", 'YYYY-MM-DD') AS "occurredOn",
                t."kind", t."sourceType", t."sourceId", e."direction", e."amount"::text AS "amount", e."currency",
                t."createdAt"
           FROM "LedgerEntry" e
           JOIN "LedgerTransaction" t ON t."id" = e."transactionId" AND t."tenantId" = e."tenantId"
          WHERE e."tenantId" = $1 AND e."accountId" = ANY($2::uuid[])
            AND ($3::date IS NULL OR e."occurredOn" >= $3::date)
            AND ($4::date IS NULL OR e."occurredOn" <= $4::date)
          ORDER BY e."occurredOn", t."createdAt", t."id", e."lineNo"`,
        [tenantOf(ctx), [...accountIds], range.from ?? null, range.to ?? null],
      );
    },

    /** Dia del primer movimiento de las cuentas, o `null` si no tienen. */
    async firstMovementDay(
      ctx: TenancyContext,
      accountIds: readonly string[],
    ): Promise<string | null> {
      if (accountIds.length === 0) return null;
      const rows = await select<{ day: string | null }>(
        ctx,
        `SELECT to_char(min(e."occurredOn"), 'YYYY-MM-DD') AS "day" FROM "LedgerEntry" e
          WHERE e."tenantId" = $1 AND e."accountId" = ANY($2::uuid[])`,
        [tenantOf(ctx), [...accountIds]],
      );
      return rows[0]?.day ?? null;
    },

    /** Movimientos de UNA cuenta, paginados (extracto de una caja). */
    async listAccountLines(
      ctx: TenancyContext,
      accountId: string,
      plan: LineListPlan,
    ): Promise<{ rows: LedgerLineRow[]; total: number }> {
      const direction = plan.order === "asc" ? "ASC" : "DESC";
      const where = `e."tenantId" = $1 AND e."accountId" = $2
          AND ($3::date IS NULL OR e."occurredOn" >= $3::date)
          AND ($4::date IS NULL OR e."occurredOn" <= $4::date)`;
      const filters = [tenantOf(ctx), accountId, plan.from ?? null, plan.to ?? null];
      const [rows, counts] = await Promise.all([
        select<LedgerLineRow>(
          ctx,
          `SELECT e."accountId", e."transactionId", e."lineNo", to_char(e."occurredOn", 'YYYY-MM-DD') AS "occurredOn",
                  t."kind", t."sourceType", t."sourceId", e."direction", e."amount"::text AS "amount", e."currency",
                  t."createdAt"
             FROM "LedgerEntry" e
             JOIN "LedgerTransaction" t ON t."id" = e."transactionId" AND t."tenantId" = e."tenantId"
            WHERE ${where}
            ORDER BY e."occurredOn" ${direction}, t."createdAt" ${direction}, t."id" ${direction}, e."lineNo" ${direction}
            LIMIT $5 OFFSET $6`,
          [...filters, plan.limit, plan.offset],
        ),
        select<{ total: string }>(
          ctx,
          `SELECT count(*)::text AS "total" FROM "LedgerEntry" e WHERE ${where}`,
          filters,
        ),
      ]);
      return { rows, total: Number(counts[0]?.total ?? "0") };
    },
  };
}

export type LedgerRepository = ReturnType<typeof createLedgerRepository>;
