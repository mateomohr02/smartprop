import type {
  CashAccountKind,
  CashCustody,
  ExpenseCategory,
  ExpenseChargedTo,
  ExpenseStatus,
  LeaseStatus,
  ManagementCurrency,
  ReversalReasonCode,
} from "@smartprop/shared";
import { QueryTypes, type Sequelize } from "sequelize";
import { TenancyError, type TenancyContext } from "../../../shared/tenancy/index.js";

/**
 * Acceso SQL de los gastos (D47, GM5-03; modelo-datos §8.3.7, L19 y L22). SQL crudo permitido solo aca. Todo corre en la transaccion
 * del contexto que recibe (la del request: este repositorio NUNCA abre ni cierra una) y lleva `tenantId = $1` explicito con el del
 * contexto, ademas de RLS. Nada del usuario se interpola: los valores viajan como parametros. Los dias salen como `YYYY-MM-DD`
 * (`to_char`) y los montos como `bigint` exacto (`::text` -> `BigInt`).
 *
 * ORDEN DE BLOQUEOS (O-40): clave de idempotencia (advisory, solo el alta) -> contrato (`FOR UPDATE`) -> gasto (`FOR UPDATE`) -> cuotas
 * del contrato (solo al anular un gasto de inquilino) -> caja (`FOR SHARE`) -> moneda del libro (dentro de `LedgerService`). Nadie toma
 * una cuota sin tener antes su contrato, ni una caja sin tener antes el gasto.
 */

export interface ExpenseContractRow {
  id: string;
  number: number;
  status: LeaseStatus;
  currency: ManagementCurrency;
  propertyId: string;
  /** Primer periodo con cuota; nulo mientras el contrato no se activo. */
  firstInstallmentPeriod: string | null;
  endDate: string;
  terminatedOn: string | null;
}

export interface ExpenseCashAccountRow {
  id: string;
  name: string;
  currency: ManagementCurrency;
  kind: CashAccountKind;
  custody: CashCustody;
  isActive: boolean;
}

export interface ExpenseSupplierRow {
  id: string;
  roles: string[];
}

export interface ExpenseOwnerRow {
  personId: string;
  shareBp: number;
}

export interface NewExpense {
  id: string;
  chargedTo: ExpenseChargedTo;
  propertyId: string | null;
  contractId: string | null;
  supplierId: string | null;
  category: ExpenseCategory;
  description: string;
  amount: bigint;
  currency: ManagementCurrency;
  incurredOn: string;
  registerTransactionId: string;
  idempotencyKey: string;
  requestHash: string;
  createdBy: string;
}

export interface NewExpenseShare {
  ownerPersonId: string;
  amount: bigint;
}

export interface NewReimbursementTemplate {
  contractId: string;
  expenseId: string;
  description: string;
  amount: bigint;
  periodMonth: string;
}

export interface ExpenseRow {
  id: string;
  chargedTo: ExpenseChargedTo;
  category: ExpenseCategory;
  description: string;
  amount: bigint;
  currency: ManagementCurrency;
  incurredOn: string;
  status: ExpenseStatus;
  propertyId: string | null;
  propertyAddress: string | null;
  contractId: string | null;
  contractNumber: number | null;
  supplierId: string | null;
  supplierName: string | null;
  paidOn: string | null;
  paidCashAccountId: string | null;
  paidCashAccountName: string | null;
  registerTransactionId: string;
  payTransactionId: string | null;
  requestHash: string;
  voidedAt: Date | null;
  voidReasonCode: ReversalReasonCode | null;
  createdAt: Date;
}

export interface ExpenseShareRow {
  id: string;
  expenseId: string;
  ownerPersonId: string;
  ownerName: string;
  amount: bigint;
  settlementId: string | null;
  voidedAt: Date | null;
}

export interface ExpenseReimbursementRow {
  expenseId: string;
  templateId: string;
  periodMonth: string;
  amount: bigint;
}

/** Una linea de cuota que reintegra el gasto, con el estado de su cuota. */
export interface ReimbursementLineRow {
  lineId: string;
  installmentId: string;
  installmentStatus: string;
}

export interface ExpenseListPlan {
  propertyId?: string | undefined;
  contractId?: string | undefined;
  supplierId?: string | undefined;
  status?: ExpenseStatus | undefined;
  limit: number;
  offset: number;
}

const EXPENSE_COLUMNS = `e."id", e."chargedTo", e."category", e."description", e."amount"::text AS "amount", e."currency",
  to_char(e."incurredOn", 'YYYY-MM-DD') AS "incurredOn", e."status", e."propertyId", pr."address" AS "propertyAddress",
  e."contractId", c."number" AS "contractNumber", e."supplierId", s."name" AS "supplierName",
  to_char(e."paidOn", 'YYYY-MM-DD') AS "paidOn", e."paidCashAccountId", ca."name" AS "paidCashAccountName",
  e."registerTransactionId", e."payTransactionId", e."requestHash", e."voidedAt", e."voidReasonCode", e."createdAt"`;

const EXPENSE_FROM = `"Expense" e
  LEFT JOIN "Property" pr ON pr."id" = e."propertyId" AND pr."tenantId" = e."tenantId"
  LEFT JOIN "LeaseContract" c ON c."id" = e."contractId" AND c."tenantId" = e."tenantId"
  LEFT JOIN "Person" s ON s."id" = e."supplierId" AND s."tenantId" = e."tenantId"
  LEFT JOIN "CashAccount" ca ON ca."id" = e."paidCashAccountId" AND ca."tenantId" = e."tenantId"`;

type RawExpenseRow = Omit<ExpenseRow, "amount"> & { amount: string };

function toExpenseRow(raw: RawExpenseRow): ExpenseRow {
  return { ...raw, amount: BigInt(raw.amount) };
}

/** Tenant del contexto: este repositorio solo trabaja con el contexto de un tenant (jamas `system` ni `superadmin`). */
function tenantOf(ctx: TenancyContext): string {
  if (ctx.kind !== "tenant" || !ctx.tenantId) {
    throw new TenancyError("Los gastos solo se usan desde el contexto de un tenant");
  }
  return ctx.tenantId;
}

export function createExpensesRepository(sequelize: Sequelize) {
  async function select<T extends object>(
    ctx: TenancyContext,
    sql: string,
    bind: unknown[],
  ): Promise<T[]> {
    return sequelize.query<T>(sql, { bind, transaction: ctx.transaction, type: QueryTypes.SELECT });
  }

  async function run(ctx: TenancyContext, sql: string, bind: unknown[]): Promise<void> {
    await sequelize.query(sql, { bind, transaction: ctx.transaction });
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

    // --- idempotencia -------------------------------------------------------------------------------------------------

    /**
     * Serializa a los pedidos con la MISMA clave en este tenant (`pg_advisory_xact_lock`, se libera al terminar la transaccion): el
     * segundo espera al primero y despues ve su gasto. Es el PRIMER bloqueo del alta; pedidos con otra clave no se esperan.
     */
    async lockIdempotencyKey(ctx: TenancyContext, key: string): Promise<void> {
      await select(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))`, [
        `expense_key:${tenantOf(ctx)}:${key}`,
      ]);
    },

    async findExpenseByKey(
      ctx: TenancyContext,
      key: string,
    ): Promise<{ id: string; requestHash: string } | null> {
      const rows = await select<{ id: string; requestHash: string }>(
        ctx,
        `SELECT "id", "requestHash" FROM "Expense" WHERE "tenantId" = $1 AND "idempotencyKey" = $2`,
        [tenantOf(ctx), key],
      );
      return rows[0] ?? null;
    },

    // --- referencias del cuerpo (404 si no se ven bajo RLS) -----------------------------------------------------------

    async findProperty(ctx: TenancyContext, id: string): Promise<{ id: string } | null> {
      const rows = await select<{ id: string }>(
        ctx,
        `SELECT "id" FROM "Property" WHERE "tenantId" = $1 AND "id" = $2`,
        [tenantOf(ctx), id],
      );
      return rows[0] ?? null;
    },

    /** El contrato; con `lock`, `FOR UPDATE` (serializa cobros, emisiones y la generacion de cuotas del mismo contrato). */
    async findContract(
      ctx: TenancyContext,
      id: string,
      options: { lock?: boolean } = {},
    ): Promise<ExpenseContractRow | null> {
      const rows = await select<ExpenseContractRow>(
        ctx,
        `SELECT c."id", c."number", c."status", c."currency", c."propertyId",
                to_char(c."firstInstallmentPeriod", 'YYYY-MM-DD') AS "firstInstallmentPeriod",
                to_char(c."endDate", 'YYYY-MM-DD') AS "endDate", to_char(c."terminatedOn", 'YYYY-MM-DD') AS "terminatedOn"
           FROM "LeaseContract" c
          WHERE c."tenantId" = $1 AND c."id" = $2${options.lock ? ` FOR UPDATE OF c` : ""}`,
        [tenantOf(ctx), id],
      );
      return rows[0] ?? null;
    },

    async findSupplier(ctx: TenancyContext, id: string): Promise<ExpenseSupplierRow | null> {
      const rows = await select<ExpenseSupplierRow>(
        ctx,
        `SELECT "id", "roles" FROM "Person" WHERE "tenantId" = $1 AND "id" = $2`,
        [tenantOf(ctx), id],
      );
      return rows[0] ?? null;
    },

    /**
     * `lock: true` toma `FOR SHARE` sobre la caja: desactivarla (`FOR UPDATE`, D48 O-45) espera a que termine quien asienta contra
     * ella, y quien llega despues ve `isActive` ya vigente.
     */
    async findCashAccount(
      ctx: TenancyContext,
      id: string,
      options: { lock?: boolean } = {},
    ): Promise<ExpenseCashAccountRow | null> {
      const rows = await select<ExpenseCashAccountRow>(
        ctx,
        `SELECT "id", "name", "currency", "kind", "custody", "isActive" FROM "CashAccount"
          WHERE "tenantId" = $1 AND "id" = $2${options.lock ? ` FOR SHARE` : ""}`,
        [tenantOf(ctx), id],
      );
      return rows[0] ?? null;
    },

    // --- titulares ------------------------------------------------------------------------------------------------------

    /** Titulares al firmar del contrato, ordenados por `personId` (el orden del reparto). */
    async listContractOwners(ctx: TenancyContext, contractId: string): Promise<ExpenseOwnerRow[]> {
      return select<ExpenseOwnerRow>(
        ctx,
        `SELECT o."personId", o."shareBp" FROM "LeaseContractOwner" o
          WHERE o."tenantId" = $1 AND o."contractId" = $2 ORDER BY o."personId"`,
        [tenantOf(ctx), contractId],
      );
    },

    /** Titulares del inmueble, ordenados por `personId` (el orden del reparto). */
    async listPropertyOwners(ctx: TenancyContext, propertyId: string): Promise<ExpenseOwnerRow[]> {
      return select<ExpenseOwnerRow>(
        ctx,
        `SELECT o."personId", o."shareBp" FROM "PropertyOwner" o
          WHERE o."tenantId" = $1 AND o."propertyId" = $2 ORDER BY o."personId"`,
        [tenantOf(ctx), propertyId],
      );
    },

    /** Periodos del contrato con una cuota no anulada (una anulada se puede volver a generar). */
    async listExistingPeriods(ctx: TenancyContext, contractId: string): Promise<string[]> {
      const rows = await select<{ period: string }>(
        ctx,
        `SELECT to_char(i."periodMonth", 'YYYY-MM-DD') AS "period" FROM "Installment" i
          WHERE i."tenantId" = $1 AND i."contractId" = $2 AND i."status" <> 'void'
          ORDER BY i."periodMonth"`,
        [tenantOf(ctx), contractId],
      );
      return rows.map((row) => row.period);
    },

    // --- escritura -----------------------------------------------------------------------------------------------------

    async insertExpense(ctx: TenancyContext, input: NewExpense): Promise<void> {
      await run(
        ctx,
        `INSERT INTO "Expense"
           ("id","tenantId","chargedTo","propertyId","contractId","supplierId","category","description","amount","currency",
            "incurredOn","registerTransactionId","idempotencyKey","requestHash","createdBy")
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::bigint,$10,$11::date,$12,$13,$14,$15)`,
        [
          input.id,
          tenantOf(ctx),
          input.chargedTo,
          input.propertyId,
          input.contractId,
          input.supplierId,
          input.category,
          input.description,
          input.amount.toString(),
          input.currency,
          input.incurredOn,
          input.registerTransactionId,
          input.idempotencyKey,
          input.requestHash,
          input.createdBy,
        ],
      );
    },

    async insertShares(
      ctx: TenancyContext,
      expenseId: string,
      shares: readonly NewExpenseShare[],
    ): Promise<void> {
      if (shares.length === 0) return;
      await run(
        ctx,
        `INSERT INTO "ExpenseOwnerShare" ("tenantId","expenseId","ownerPersonId","amount")
         SELECT $1, $2, t."ownerPersonId", t."amount"
           FROM unnest($3::uuid[], $4::bigint[]) AS t("ownerPersonId", "amount")`,
        [
          tenantOf(ctx),
          expenseId,
          shares.map((s) => s.ownerPersonId),
          shares.map((s) => s.amount.toString()),
        ],
      );
    },

    /**
     * Cargo de reintegro de un gasto a cargo del inquilino (L19-03): un `ContractLineTemplate` `charge` de un solo mes con
     * `reimbursesExpenseId`. La generacion de cuotas (L15) lo convierte en la linea de la cuota de ese periodo.
     */
    async insertReimbursementTemplate(
      ctx: TenancyContext,
      input: NewReimbursementTemplate,
    ): Promise<string> {
      const rows = await select<{ id: string }>(
        ctx,
        `INSERT INTO "ContractLineTemplate"
           ("tenantId","contractId","kind","description","amount","fromPeriod","toPeriod","reimbursesExpenseId")
         VALUES ($1,$2,'charge',$3,$4::bigint,$5::date,$5::date,$6)
         RETURNING "id"`,
        [
          tenantOf(ctx),
          input.contractId,
          input.description,
          input.amount.toString(),
          input.periodMonth,
          input.expenseId,
        ],
      );
      const id = rows[0]?.id;
      if (!id) throw new Error("no se pudo crear el cargo de reintegro");
      return id;
    },

    /** `registered -> paid`. `false` si el gasto ya no estaba registrado. */
    async markPaid(
      ctx: TenancyContext,
      id: string,
      input: { paidOn: string; cashAccountId: string; payTransactionId: string },
    ): Promise<boolean> {
      const rows = await select<{ id: string }>(
        ctx,
        `UPDATE "Expense"
            SET "status" = 'paid', "paidOn" = $3::date, "paidCashAccountId" = $4, "payTransactionId" = $5, "updatedAt" = now()
          WHERE "tenantId" = $1 AND "id" = $2 AND "status" = 'registered'
          RETURNING "id"`,
        [tenantOf(ctx), id, input.paidOn, input.cashAccountId, input.payTransactionId],
      );
      return rows.length > 0;
    },

    /** `registered | paid -> void` con el motivo. `false` si el gasto ya estaba anulado. */
    async markVoid(
      ctx: TenancyContext,
      id: string,
      input: { reasonCode: ReversalReasonCode; at: Date },
    ): Promise<boolean> {
      const rows = await select<{ id: string }>(
        ctx,
        `UPDATE "Expense"
            SET "status" = 'void', "voidedAt" = $3::timestamptz, "voidReasonCode" = $4, "updatedAt" = now()
          WHERE "tenantId" = $1 AND "id" = $2 AND "status" IN ('registered', 'paid')
          RETURNING "id"`,
        [tenantOf(ctx), id, input.at, input.reasonCode],
      );
      return rows.length > 0;
    },

    /** Anula las partes del gasto (todas, en la misma transaccion que el gasto: lo exige el disparador diferido). */
    async voidShares(ctx: TenancyContext, expenseId: string, at: Date): Promise<void> {
      await run(
        ctx,
        `UPDATE "ExpenseOwnerShare" SET "voidedAt" = $3::timestamptz, "updatedAt" = now()
          WHERE "tenantId" = $1 AND "expenseId" = $2 AND "voidedAt" IS NULL`,
        [tenantOf(ctx), expenseId, at],
      );
    },

    // --- reintegro al anular -------------------------------------------------------------------------------------------

    /** Lineas de cuotas NO anuladas que reintegran el gasto, de la cuota mas vieja a la mas nueva (con el estado de la cuota). */
    async listReimbursementLines(
      ctx: TenancyContext,
      expenseId: string,
    ): Promise<ReimbursementLineRow[]> {
      return select<ReimbursementLineRow>(
        ctx,
        `SELECT l."id" AS "lineId", i."id" AS "installmentId", i."status" AS "installmentStatus"
           FROM "InstallmentLine" l
           JOIN "Installment" i ON i."id" = l."installmentId" AND i."tenantId" = l."tenantId"
          WHERE l."tenantId" = $1 AND l."reimbursesExpenseId" = $2 AND i."status" <> 'void'
          ORDER BY i."periodMonth", i."id"`,
        [tenantOf(ctx), expenseId],
      );
    },

    /**
     * Quita del borrador la linea que reintegraba el gasto y recalcula el total provisional (solo borradores; una cuota emitida es
     * inmutable). Bloquea la cuota antes de tocarla.
     */
    async removeReimbursementFromDraft(
      ctx: TenancyContext,
      installmentId: string,
      expenseId: string,
    ): Promise<void> {
      const tenantId = tenantOf(ctx);
      await select(
        ctx,
        `SELECT "id" FROM "Installment" WHERE "tenantId" = $1 AND "id" = $2 AND "status" = 'draft' FOR UPDATE`,
        [tenantId, installmentId],
      );
      await run(
        ctx,
        `DELETE FROM "InstallmentLine" WHERE "tenantId" = $1 AND "installmentId" = $2 AND "reimbursesExpenseId" = $3`,
        [tenantId, installmentId, expenseId],
      );
      await run(
        ctx,
        `UPDATE "Installment" i
            SET "totalAmount" = COALESCE(
                  (SELECT sum(l."amount") FROM "InstallmentLine" l WHERE l."tenantId" = i."tenantId" AND l."installmentId" = i."id"),
                  0),
                "updatedAt" = now()
          WHERE i."tenantId" = $1 AND i."id" = $2 AND i."status" = 'draft'`,
        [tenantId, installmentId],
      );
    },

    // --- lectura para la API -------------------------------------------------------------------------------------------

    async findExpense(
      ctx: TenancyContext,
      id: string,
      options: { lock?: boolean } = {},
    ): Promise<ExpenseRow | null> {
      const rows = await select<RawExpenseRow>(
        ctx,
        `SELECT ${EXPENSE_COLUMNS} FROM ${EXPENSE_FROM} WHERE e."tenantId" = $1 AND e."id" = $2${
          options.lock ? ` FOR UPDATE OF e` : ""
        }`,
        [tenantOf(ctx), id],
      );
      const raw = rows[0];
      return raw ? toExpenseRow(raw) : null;
    },

    async listExpenses(
      ctx: TenancyContext,
      plan: ExpenseListPlan,
    ): Promise<{ rows: ExpenseRow[]; total: number }> {
      const bind: unknown[] = [tenantOf(ctx)];
      const where = [`e."tenantId" = $1`];
      const add = (sql: (n: string) => string, value: unknown): void => {
        bind.push(value);
        where.push(sql(`$${String(bind.length)}`));
      };
      if (plan.propertyId !== undefined) add((n) => `e."propertyId" = ${n}::uuid`, plan.propertyId);
      if (plan.contractId !== undefined) add((n) => `e."contractId" = ${n}::uuid`, plan.contractId);
      if (plan.supplierId !== undefined) add((n) => `e."supplierId" = ${n}::uuid`, plan.supplierId);
      if (plan.status !== undefined) add((n) => `e."status" = ${n}`, plan.status);
      const filter = where.join(" AND ");
      const total = Number(
        (
          await select<{ n: string }>(
            ctx,
            `SELECT count(*)::text AS n FROM "Expense" e WHERE ${filter}`,
            bind,
          )
        )[0]?.n ?? 0,
      );
      const rows = await select<RawExpenseRow>(
        ctx,
        `SELECT ${EXPENSE_COLUMNS} FROM ${EXPENSE_FROM} WHERE ${filter}
          ORDER BY e."incurredOn" DESC, e."createdAt" DESC, e."id"
          LIMIT $${String(bind.length + 1)} OFFSET $${String(bind.length + 2)}`,
        [...bind, plan.limit, plan.offset],
      );
      return { rows: rows.map(toExpenseRow), total };
    },

    /** Partes por titular de un gasto (con el nombre del titular), ordenadas por `personId`. */
    async listShares(
      ctx: TenancyContext,
      expenseIds: readonly string[],
    ): Promise<ExpenseShareRow[]> {
      if (expenseIds.length === 0) return [];
      const rows = await select<Omit<ExpenseShareRow, "amount"> & { amount: string }>(
        ctx,
        `SELECT s."id", s."expenseId", s."ownerPersonId", p."name" AS "ownerName", s."amount"::text AS "amount",
                s."settlementId", s."voidedAt"
           FROM "ExpenseOwnerShare" s
           JOIN "Person" p ON p."id" = s."ownerPersonId" AND p."tenantId" = s."tenantId"
          WHERE s."tenantId" = $1 AND s."expenseId" = ANY($2::uuid[])
          ORDER BY s."expenseId", s."ownerPersonId"`,
        [tenantOf(ctx), [...expenseIds]],
      );
      return rows.map((row) => ({ ...row, amount: BigInt(row.amount) }));
    },

    /**
     * Cobertura de terceros de la moneda (INV-07): lo que hay en las cajas de custodia `third_party` (`1.1` y `1.2`) y la suma de los
     * saldos POSITIVOS de cada sub-cuenta de `2.1`, `2.3`, `2.4` y `2.7` (el saldo negativo de un propietario no libera fondos de otro).
     * Lee la vista de saldos dentro de la capa de datos (la unica que puede, N3); se llama con la moneda del libro ya bloqueada.
     */
    async readCoverage(
      ctx: TenancyContext,
      currency: ManagementCurrency,
    ): Promise<{ thirdPartyCash: bigint; liabilities: bigint }> {
      const rows = await select<{ cash: string; liabilities: string }>(
        ctx,
        `SELECT COALESCE(sum(b."balance") FILTER (
                  WHERE a."code" IN ('1.1', '1.2') AND ca."custody" = 'third_party'), 0)::text AS "cash",
                COALESCE(sum(GREATEST(b."balance", 0)) FILTER (
                  WHERE a."code" IN ('2.1', '2.3', '2.4', '2.7')), 0)::text AS "liabilities"
           FROM "LedgerBalance" b
           JOIN "LedgerAccount" a ON a."id" = b."accountId" AND a."tenantId" = b."tenantId"
           LEFT JOIN "CashAccount" ca ON ca."id" = a."cashAccountId" AND ca."tenantId" = a."tenantId"
          WHERE b."tenantId" = $1 AND b."currency" = $2`,
        [tenantOf(ctx), currency],
      );
      return {
        thirdPartyCash: BigInt(rows[0]?.cash ?? "0"),
        liabilities: BigInt(rows[0]?.liabilities ?? "0"),
      };
    },

    /**
     * Levanta la alerta `coverage_deficit` de la moneda (O-66; mismo mecanismo que la reversa del owner de O-49): critica, una por
     * moneda (`dedupeKey` unico). Abierta: actualiza el faltante; resuelta: la reabre; descartada: no la toca. `data` lleva solo el
     * faltante y la moneda.
     */
    async raiseCoverageDeficit(
      ctx: TenancyContext,
      input: { currency: ManagementCurrency; deficitAmount: bigint; at: Date },
    ): Promise<void> {
      await run(
        ctx,
        `INSERT INTO "Alert" ("tenantId","type","severity","status","dedupeKey","data","createdAt","updatedAt")
         VALUES ($1,'coverage_deficit','critical','open',$2,$3::jsonb,$4,$4)
         ON CONFLICT ("tenantId","dedupeKey") DO UPDATE
           SET "status" = 'open', "severity" = 'critical', "data" = EXCLUDED."data", "updatedAt" = EXCLUDED."updatedAt"
         WHERE "Alert"."status" <> 'dismissed'`,
        [
          tenantOf(ctx),
          `coverage_deficit:${input.currency}`,
          JSON.stringify({
            deficitAmount: Number(input.deficitAmount),
            currency: input.currency,
          }),
          input.at,
        ],
      );
    },

    /** Cargo de reintegro de cada gasto (el `ContractLineTemplate` con `reimbursesExpenseId`). */
    async listReimbursements(
      ctx: TenancyContext,
      expenseIds: readonly string[],
    ): Promise<ExpenseReimbursementRow[]> {
      if (expenseIds.length === 0) return [];
      const rows = await select<Omit<ExpenseReimbursementRow, "amount"> & { amount: string }>(
        ctx,
        `SELECT t."reimbursesExpenseId" AS "expenseId", t."id" AS "templateId",
                to_char(t."fromPeriod", 'YYYY-MM-DD') AS "periodMonth", t."amount"::text AS "amount"
           FROM "ContractLineTemplate" t
          WHERE t."tenantId" = $1 AND t."reimbursesExpenseId" = ANY($2::uuid[])
          ORDER BY t."createdAt", t."id"`,
        [tenantOf(ctx), [...expenseIds]],
      );
      return rows.map((row) => ({ ...row, amount: BigInt(row.amount) }));
    },
  };
}

export type ExpensesRepository = ReturnType<typeof createExpensesRepository>;
