import type {
  CashAccountKind,
  CashCustody,
  ManagementCurrency,
  OwnerShareKind,
  SettlementLineKind,
  SettlementLineReferenceType,
  SettlementStatus,
} from "@smartprop/shared";
import { QueryTypes, type Sequelize } from "sequelize";
import { TenancyError, type TenancyContext } from "../../../shared/tenancy/index.js";

/**
 * Acceso SQL de las liquidaciones a propietarios (D47, GM5-04; modelo-datos §8.3.7, L18, L22-07). SQL crudo permitido solo aca. Todo
 * corre en la transaccion del contexto que recibe (la del request: este repositorio NUNCA abre ni cierra una) y lleva `tenantId = $1`
 * explicito con el del contexto, ademas de RLS. Nada del usuario se interpola: los valores viajan como parametros. Los dias salen como
 * `YYYY-MM-DD` (`to_char`) y los montos como `bigint` exacto (`::text` -> `BigInt`).
 *
 * ORDEN DE BLOQUEOS (O-40, el mismo de toda la gestion): [clave advisory del propietario y moneda, solo al crear un borrador] ->
 * liquidacion (`FOR UPDATE`) -> cobros que aportan partes (`FOR SHARE`) con sus partes (`FOR UPDATE`, por id) -> gastos con sus
 * partes (idem) -> liquidaciones anteriores que se arrastran (`FOR UPDATE`, por id) -> caja (`FOR SHARE`) -> moneda del libro
 * (dentro de `LedgerService`) -> fila de la secuencia `settlement`. Un cobro se revierte tomando contrato -> cuotas -> cobro
 * (`FOR UPDATE`) -> liquidaciones de sus partes (`FOR SHARE`): quien emite espera al cobro que se esta revirtiendo (y al reves), y
 * ninguno toma una parte sin tener antes su cobro o su liquidacion, asi que no hay ciclos con cobros, reversas, gastos ni traspasos.
 */

export interface SettlementRow {
  id: string;
  ownerPersonId: string;
  ownerName: string;
  ownerHasEmail: boolean;
  ownerHasCbu: boolean;
  currency: ManagementCurrency;
  status: SettlementStatus;
  cutoffDate: string;
  number: number | null;
  excludedItems: {
    referenceType: "payment_owner_share" | "expense_owner_share";
    referenceId: string;
  }[];
  grossAmount: bigint;
  lateFeeAmount: bigint;
  feeAmount: bigint;
  expenseAmount: bigint;
  carryoverAmount: bigint;
  netAmount: bigint;
  carriedIntoSettlementId: string | null;
  carriedIntoNumber: number | null;
  emailedAt: Date | null;
  issuedOn: string | null;
  paidOn: string | null;
  paidCashAccountId: string | null;
  paidCashAccountName: string | null;
  paymentReference: string | null;
  payTransactionId: string | null;
  payAttempt: number;
  documentId: string | null;
  voidedAt: Date | null;
  createdAt: Date;
}

export interface SettlementOwnerRow {
  id: string;
  name: string;
  roles: string[];
  hasEmail: boolean;
  hasCbu: boolean;
}

export interface SettlementTenantRow {
  /** `legalName` y, si no esta cargada, el slug. */
  agencyName: string;
  agencyCuit: string | null;
  timezone: string;
}

export interface SettlementCashAccountRow {
  id: string;
  name: string;
  currency: ManagementCurrency;
  kind: CashAccountKind;
  custody: CashCustody;
  isActive: boolean;
}

/** Parte de un cobro sin liquidar, con lo que el panel y el PDF necesitan para rotularla. */
export interface PendingPaymentShareRow {
  id: string;
  paymentId: string;
  kind: OwnerShareKind;
  currency: ManagementCurrency;
  contractId: string;
  contractNumber: number;
  propertyId: string;
  propertyAddress: string;
  /** Mes de la cuota a la que se imputo (nulo si el cobro abarca varias). */
  periodMonth: string | null;
  receivedOn: string;
  grossAmount: bigint;
  lateFeeAmount: bigint;
  feeAmount: bigint;
}

export interface PendingExpenseShareRow {
  id: string;
  expenseId: string;
  currency: ManagementCurrency;
  contractId: string | null;
  propertyId: string | null;
  propertyAddress: string | null;
  description: string;
  incurredOn: string;
  amount: bigint;
}

/** Liquidacion anterior cerrada sin transferencia (neto <= 0) cuyo resultado todavia no se arrastro. */
export interface PendingCarryoverRow {
  settlementId: string;
  number: number | null;
  currency: ManagementCurrency;
  netAmount: bigint;
}

export interface PendingItems {
  payments: PendingPaymentShareRow[];
  expenses: PendingExpenseShareRow[];
  carryovers: PendingCarryoverRow[];
}

export interface NewSettlementLine {
  position: number;
  kind: SettlementLineKind;
  referenceType: SettlementLineReferenceType;
  referenceId: string;
  contractId: string | null;
  propertyId: string | null;
  periodMonth: string | null;
  amount: bigint;
}

/** Linea guardada, con el texto que el DTO y el PDF resuelven al leer (la linea no guarda nombres ni textos). */
export interface SettlementLineRow {
  id: string;
  position: number;
  kind: SettlementLineKind;
  referenceType: SettlementLineReferenceType;
  referenceId: string;
  contractId: string | null;
  contractNumber: number | null;
  propertyId: string | null;
  propertyAddress: string | null;
  periodMonth: string | null;
  amount: bigint;
  /** Descripcion del gasto (`expense`) o numero de la liquidacion arrastrada (`carryover`), si la hay. */
  expenseDescription: string | null;
  carriedNumber: number | null;
}

export interface SettlementTotalsInput {
  grossAmount: bigint;
  lateFeeAmount: bigint;
  feeAmount: bigint;
  expenseAmount: bigint;
  carryoverAmount: bigint;
  netAmount: bigint;
}

export interface SettlementListPlan {
  ownerPersonId?: string | undefined;
  status?: SettlementStatus | undefined;
  limit: number;
  offset: number;
}

export interface SettlementPayInput {
  paidOn: string;
  paidBy: string;
  cashAccountId: string | null;
  reference: string | null;
  transactionId: string | null;
  payAttempt: number;
}

export interface SettlementDocumentRow {
  id: string;
  storageKey: string;
  mimeType: string;
}

type Raw<T, K extends keyof T> = Omit<T, K> & { [P in K]: string };

const SETTLEMENT_COLUMNS = `s."id", s."ownerPersonId", p."name" AS "ownerName", (p."emailNorm" IS NOT NULL) AS "ownerHasEmail",
  (p."cbu" IS NOT NULL) AS "ownerHasCbu", s."currency", s."status", to_char(s."cutoffDate", 'YYYY-MM-DD') AS "cutoffDate", s."number",
  s."excludedItems", s."grossAmount"::text AS "grossAmount", s."lateFeeAmount"::text AS "lateFeeAmount",
  s."feeAmount"::text AS "feeAmount", s."expenseAmount"::text AS "expenseAmount", s."carryoverAmount"::text AS "carryoverAmount",
  s."netAmount"::text AS "netAmount", s."carriedIntoSettlementId", ci."number" AS "carriedIntoNumber", s."emailedAt",
  to_char(s."issuedOn", 'YYYY-MM-DD') AS "issuedOn", to_char(s."paidOn", 'YYYY-MM-DD') AS "paidOn", s."paidCashAccountId",
  ca."name" AS "paidCashAccountName", s."paymentReference", s."payTransactionId", s."payAttempt", s."documentId", s."voidedAt",
  s."createdAt"`;

const SETTLEMENT_FROM = `"OwnerSettlement" s
  JOIN "Person" p ON p."id" = s."ownerPersonId" AND p."tenantId" = s."tenantId"
  LEFT JOIN "CashAccount" ca ON ca."id" = s."paidCashAccountId" AND ca."tenantId" = s."tenantId"
  LEFT JOIN "OwnerSettlement" ci ON ci."id" = s."carriedIntoSettlementId" AND ci."tenantId" = s."tenantId"`;

type RawSettlementRow = Omit<
  SettlementRow,
  "grossAmount" | "lateFeeAmount" | "feeAmount" | "expenseAmount" | "carryoverAmount" | "netAmount"
> &
  Record<
    | "grossAmount"
    | "lateFeeAmount"
    | "feeAmount"
    | "expenseAmount"
    | "carryoverAmount"
    | "netAmount",
    string
  >;

function toSettlementRow(raw: RawSettlementRow): SettlementRow {
  return {
    ...raw,
    grossAmount: BigInt(raw.grossAmount),
    lateFeeAmount: BigInt(raw.lateFeeAmount),
    feeAmount: BigInt(raw.feeAmount),
    expenseAmount: BigInt(raw.expenseAmount),
    carryoverAmount: BigInt(raw.carryoverAmount),
    netAmount: BigInt(raw.netAmount),
  };
}

/** Tenant del contexto: este repositorio solo trabaja con el contexto de un tenant (jamas `system` ni `superadmin`). */
function tenantOf(ctx: TenancyContext): string {
  if (ctx.kind !== "tenant" || !ctx.tenantId) {
    throw new TenancyError("Las liquidaciones solo se usan desde el contexto de un tenant");
  }
  return ctx.tenantId;
}

const PAYMENT_ITEM_SELECT = `SELECT s."id", s."paymentId", s."kind", c."currency", c."id" AS "contractId", c."number" AS "contractNumber",
       c."propertyId", pr."address" AS "propertyAddress",
       (SELECT CASE WHEN count(DISTINCT i."periodMonth") = 1 THEN to_char(min(i."periodMonth"), 'YYYY-MM-DD') END
          FROM "PaymentAllocation" a
          JOIN "Installment" i ON i."id" = a."installmentId" AND i."tenantId" = a."tenantId"
         WHERE a."paymentId" = lp."id" AND a."tenantId" = s."tenantId") AS "periodMonth",
       to_char(lp."receivedOn", 'YYYY-MM-DD') AS "receivedOn", s."grossAmount"::text AS "grossAmount",
       s."lateFeeAmount"::text AS "lateFeeAmount", s."feeAmount"::text AS "feeAmount"
  FROM "PaymentOwnerShare" s
  JOIN "LeasePayment" lp ON lp."id" = s."paymentId" AND lp."tenantId" = s."tenantId"
  JOIN "LeaseContract" c ON c."id" = lp."contractId" AND c."tenantId" = lp."tenantId"
  JOIN "Property" pr ON pr."id" = c."propertyId" AND pr."tenantId" = c."tenantId"`;

const EXPENSE_ITEM_SELECT = `SELECT x."id", x."expenseId", e."currency", e."contractId", e."propertyId", pr."address" AS "propertyAddress",
       e."description", to_char(e."incurredOn", 'YYYY-MM-DD') AS "incurredOn", x."amount"::text AS "amount"
  FROM "ExpenseOwnerShare" x
  JOIN "Expense" e ON e."id" = x."expenseId" AND e."tenantId" = x."tenantId"
  LEFT JOIN "Property" pr ON pr."id" = e."propertyId" AND pr."tenantId" = e."tenantId"`;

export function createSettlementsRepository(sequelize: Sequelize) {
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

  /** Ejecuta un `UPDATE ... RETURNING "id"` y devuelve cuantas filas toco. */
  async function count(ctx: TenancyContext, sql: string, bind: unknown[]): Promise<number> {
    return (await select<{ id: string }>(ctx, sql, bind)).length;
  }

  function toPaymentItem(
    raw: Raw<PendingPaymentShareRow, "grossAmount" | "lateFeeAmount" | "feeAmount">,
  ): PendingPaymentShareRow {
    return {
      ...raw,
      grossAmount: BigInt(raw.grossAmount),
      lateFeeAmount: BigInt(raw.lateFeeAmount),
      feeAmount: BigInt(raw.feeAmount),
    };
  }

  return {
    async findTenant(ctx: TenancyContext): Promise<SettlementTenantRow | null> {
      const rows = await select<SettlementTenantRow>(
        ctx,
        `SELECT COALESCE("legalName", "slug") AS "agencyName", "cuit" AS "agencyCuit", "timezone" FROM "Tenant" WHERE "id" = $1`,
        [tenantOf(ctx)],
      );
      return rows[0] ?? null;
    },

    /** La persona del propietario (404 si no es del tenant). */
    async findOwner(ctx: TenancyContext, personId: string): Promise<SettlementOwnerRow | null> {
      const rows = await select<SettlementOwnerRow>(
        ctx,
        `SELECT "id", "name", "roles", ("emailNorm" IS NOT NULL) AS "hasEmail", ("cbu" IS NOT NULL) AS "hasCbu"
           FROM "Person" WHERE "tenantId" = $1 AND "id" = $2`,
        [tenantOf(ctx), personId],
      );
      return rows[0] ?? null;
    },

    /**
     * Serializa la creacion de borradores del MISMO propietario y moneda (`pg_advisory_xact_lock`, se libera al terminar la
     * transaccion). Es lo primero que toma `create`; los demas pedidos no lo usan.
     */
    async lockOwnerCurrency(
      ctx: TenancyContext,
      ownerPersonId: string,
      currency: ManagementCurrency,
    ): Promise<void> {
      await select(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))`, [
        `owner_settlement:${tenantOf(ctx)}:${ownerPersonId}:${currency}`,
      ]);
    },

    // --- liquidaciones ------------------------------------------------------------------------------------------------

    /** La liquidacion; con `lock`, `FOR UPDATE OF s` (serializa emision, pago, anulacion y reversa del pago). */
    async findById(
      ctx: TenancyContext,
      id: string,
      options: { lock?: boolean } = {},
    ): Promise<SettlementRow | null> {
      const rows = await select<RawSettlementRow>(
        ctx,
        `SELECT ${SETTLEMENT_COLUMNS} FROM ${SETTLEMENT_FROM}
          WHERE s."tenantId" = $1 AND s."id" = $2${options.lock ? ` FOR UPDATE OF s` : ""}`,
        [tenantOf(ctx), id],
      );
      return rows[0] ? toSettlementRow(rows[0]) : null;
    },

    async findDraft(
      ctx: TenancyContext,
      ownerPersonId: string,
      currency: ManagementCurrency,
      options: { lock?: boolean } = {},
    ): Promise<SettlementRow | null> {
      const rows = await select<RawSettlementRow>(
        ctx,
        `SELECT ${SETTLEMENT_COLUMNS} FROM ${SETTLEMENT_FROM}
          WHERE s."tenantId" = $1 AND s."ownerPersonId" = $2 AND s."currency" = $3 AND s."status" = 'draft'
          ${options.lock ? `FOR UPDATE OF s` : ""}`,
        [tenantOf(ctx), ownerPersonId, currency],
      );
      return rows[0] ? toSettlementRow(rows[0]) : null;
    },

    async list(
      ctx: TenancyContext,
      plan: SettlementListPlan,
    ): Promise<{ rows: SettlementRow[]; total: number }> {
      const where = [`s."tenantId" = $1`];
      const bind: unknown[] = [tenantOf(ctx)];
      if (plan.ownerPersonId) {
        bind.push(plan.ownerPersonId);
        where.push(`s."ownerPersonId" = $${String(bind.length)}`);
      }
      if (plan.status) {
        bind.push(plan.status);
        where.push(`s."status" = $${String(bind.length)}`);
      }
      const totalRows = await select<{ n: string }>(
        ctx,
        `SELECT count(*)::text AS "n" FROM "OwnerSettlement" s WHERE ${where.join(" AND ")}`,
        bind,
      );
      bind.push(plan.limit, plan.offset);
      const rows = await select<RawSettlementRow>(
        ctx,
        `SELECT ${SETTLEMENT_COLUMNS} FROM ${SETTLEMENT_FROM}
          WHERE ${where.join(" AND ")}
          ORDER BY s."createdAt" DESC, s."id"
          LIMIT $${String(bind.length - 1)} OFFSET $${String(bind.length)}`,
        bind,
      );
      return { rows: rows.map(toSettlementRow), total: Number(totalRows[0]?.n ?? "0") };
    },

    /** Crea el borrador. `null` si otro pedido ya creo uno del mismo propietario y moneda (indice unico parcial). */
    async insertDraft(
      ctx: TenancyContext,
      input: {
        ownerPersonId: string;
        currency: ManagementCurrency;
        cutoffDate: string;
        createdBy: string;
      },
    ): Promise<string | null> {
      const rows = await select<{ id: string }>(
        ctx,
        `INSERT INTO "OwnerSettlement" ("tenantId", "ownerPersonId", "currency", "cutoffDate", "createdBy")
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT DO NOTHING
         RETURNING "id"`,
        [tenantOf(ctx), input.ownerPersonId, input.currency, input.cutoffDate, input.createdBy],
      );
      return rows[0]?.id ?? null;
    },

    // --- lo pendiente de un propietario ------------------------------------------------------------------------------

    /**
     * Lo pendiente de liquidar (partes sin liquidar y no anuladas del propietario en la moneda, y los resultados negativos
     * anteriores sin arrastrar). Con `lock`, TOMA LOS BLOQUEOS del orden documentado arriba (cobros `FOR SHARE` y partes `FOR
     * UPDATE`, gastos y partes, liquidaciones anteriores): lo devuelto es exactamente lo bloqueado. Sin `lock`, una lectura comun
     * para el panel (`GET /owners/:personId/pending`).
     */
    async loadPendingItems(
      ctx: TenancyContext,
      ownerPersonId: string,
      currency: ManagementCurrency,
      options: { lock?: boolean } = {},
    ): Promise<PendingItems> {
      const tenantId = tenantOf(ctx);
      const payments = await select<
        Raw<PendingPaymentShareRow, "grossAmount" | "lateFeeAmount" | "feeAmount">
      >(
        ctx,
        `${PAYMENT_ITEM_SELECT}
          WHERE s."tenantId" = $1 AND s."ownerPersonId" = $2 AND c."currency" = $3
            AND s."settlementId" IS NULL AND s."voidedAt" IS NULL
          ORDER BY s."id"${options.lock ? ` FOR SHARE OF lp FOR UPDATE OF s` : ""}`,
        [tenantId, ownerPersonId, currency],
      );
      const expenses = await select<Raw<PendingExpenseShareRow, "amount">>(
        ctx,
        `${EXPENSE_ITEM_SELECT}
          WHERE x."tenantId" = $1 AND x."ownerPersonId" = $2 AND e."currency" = $3
            AND x."settlementId" IS NULL AND x."voidedAt" IS NULL AND e."status" <> 'void'
          ORDER BY x."id"${options.lock ? ` FOR SHARE OF e FOR UPDATE OF x` : ""}`,
        [tenantId, ownerPersonId, currency],
      );
      const carryovers = await select<Raw<PendingCarryoverRow, "netAmount">>(
        ctx,
        `SELECT s."id" AS "settlementId", s."number", s."currency", s."netAmount"::text AS "netAmount"
           FROM "OwnerSettlement" s
          WHERE s."tenantId" = $1 AND s."ownerPersonId" = $2 AND s."currency" = $3 AND s."status" = 'paid'
            AND s."netAmount" <= 0 AND s."carriedIntoSettlementId" IS NULL
          ORDER BY s."id"${options.lock ? ` FOR UPDATE OF s` : ""}`,
        [tenantId, ownerPersonId, currency],
      );
      return {
        payments: payments.map(toPaymentItem),
        expenses: expenses.map((e) => ({ ...e, amount: BigInt(e.amount) })),
        carryovers: carryovers.map((c) => ({ ...c, netAmount: BigInt(c.netAmount) })),
      };
    },

    /** Partes (de cobros y de gastos) por id, del propietario y la moneda, aunque ya no esten libres (para las exclusiones). */
    async loadItemsByIds(
      ctx: TenancyContext,
      ownerPersonId: string,
      currency: ManagementCurrency,
      ids: { paymentShareIds: readonly string[]; expenseShareIds: readonly string[] },
    ): Promise<{ payments: PendingPaymentShareRow[]; expenses: PendingExpenseShareRow[] }> {
      const tenantId = tenantOf(ctx);
      const payments =
        ids.paymentShareIds.length === 0
          ? []
          : await select<
              Raw<PendingPaymentShareRow, "grossAmount" | "lateFeeAmount" | "feeAmount">
            >(
              ctx,
              `${PAYMENT_ITEM_SELECT}
                WHERE s."tenantId" = $1 AND s."ownerPersonId" = $2 AND c."currency" = $3
                  AND s."settlementId" IS NULL AND s."voidedAt" IS NULL AND s."id" = ANY($4::uuid[])
                ORDER BY s."id"`,
              [tenantId, ownerPersonId, currency, [...ids.paymentShareIds]],
            );
      const expenses =
        ids.expenseShareIds.length === 0
          ? []
          : await select<Raw<PendingExpenseShareRow, "amount">>(
              ctx,
              `${EXPENSE_ITEM_SELECT}
                WHERE x."tenantId" = $1 AND x."ownerPersonId" = $2 AND e."currency" = $3
                  AND x."settlementId" IS NULL AND x."voidedAt" IS NULL AND x."id" = ANY($4::uuid[])
                ORDER BY x."id"`,
              [tenantId, ownerPersonId, currency, [...ids.expenseShareIds]],
            );
      return {
        payments: payments.map(toPaymentItem),
        expenses: expenses.map((e) => ({ ...e, amount: BigInt(e.amount) })),
      };
    },

    // --- lineas del borrador ------------------------------------------------------------------------------------------

    /**
     * Regenera el borrador completo (las lineas son una vista previa hasta emitir): borra las anteriores, inserta las nuevas y
     * actualiza las exclusiones y los totales en el mismo paso. Solo un `draft` (la base impide tocar las lineas de otro estado).
     */
    async replaceDraft(
      ctx: TenancyContext,
      settlementId: string,
      input: {
        cutoffDate: string;
        excluded: readonly { referenceType: string; referenceId: string }[];
        lines: readonly NewSettlementLine[];
        totals: SettlementTotalsInput;
      },
    ): Promise<void> {
      const tenantId = tenantOf(ctx);
      await run(ctx, `DELETE FROM "SettlementLine" WHERE "tenantId" = $1 AND "settlementId" = $2`, [
        tenantId,
        settlementId,
      ]);
      if (input.lines.length > 0) {
        await run(
          ctx,
          `INSERT INTO "SettlementLine"
             ("tenantId", "settlementId", "position", "kind", "referenceType", "referenceId", "contractId", "propertyId",
              "periodMonth", "amount")
           SELECT $1, $2, t."position", t."kind", t."referenceType", t."referenceId", t."contractId", t."propertyId",
                  t."periodMonth", t."amount"
             FROM unnest($3::int[], $4::text[], $5::text[], $6::uuid[], $7::uuid[], $8::uuid[], $9::date[], $10::bigint[])
               AS t("position", "kind", "referenceType", "referenceId", "contractId", "propertyId", "periodMonth", "amount")
            ORDER BY t."position"`,
          [
            tenantId,
            settlementId,
            input.lines.map((l) => l.position),
            input.lines.map((l) => l.kind),
            input.lines.map((l) => l.referenceType),
            input.lines.map((l) => l.referenceId),
            input.lines.map((l) => l.contractId),
            input.lines.map((l) => l.propertyId),
            input.lines.map((l) => l.periodMonth),
            input.lines.map((l) => l.amount.toString()),
          ],
        );
      }
      await run(
        ctx,
        `UPDATE "OwnerSettlement"
            SET "cutoffDate" = $3, "excludedItems" = $4::jsonb, "grossAmount" = $5, "lateFeeAmount" = $6, "feeAmount" = $7,
                "expenseAmount" = $8, "carryoverAmount" = $9, "netAmount" = $10, "updatedAt" = now()
          WHERE "tenantId" = $1 AND "id" = $2 AND "status" = 'draft'`,
        [
          tenantId,
          settlementId,
          input.cutoffDate,
          JSON.stringify(input.excluded),
          input.totals.grossAmount.toString(),
          input.totals.lateFeeAmount.toString(),
          input.totals.feeAmount.toString(),
          input.totals.expenseAmount.toString(),
          input.totals.carryoverAmount.toString(),
          input.totals.netAmount.toString(),
        ],
      );
    },

    async listLines(ctx: TenancyContext, settlementId: string): Promise<SettlementLineRow[]> {
      const rows = await select<Raw<SettlementLineRow, "amount">>(
        ctx,
        `SELECT l."id", l."position", l."kind", l."referenceType", l."referenceId", l."contractId", c."number" AS "contractNumber",
                l."propertyId", pr."address" AS "propertyAddress", to_char(l."periodMonth", 'YYYY-MM-DD') AS "periodMonth",
                l."amount"::text AS "amount", e."description" AS "expenseDescription", r."number" AS "carriedNumber"
           FROM "SettlementLine" l
           LEFT JOIN "LeaseContract" c ON c."id" = l."contractId" AND c."tenantId" = l."tenantId"
           LEFT JOIN "Property" pr ON pr."id" = l."propertyId" AND pr."tenantId" = l."tenantId"
           LEFT JOIN "ExpenseOwnerShare" x ON l."kind" = 'expense' AND x."id" = l."referenceId" AND x."tenantId" = l."tenantId"
           LEFT JOIN "Expense" e ON e."id" = x."expenseId" AND e."tenantId" = x."tenantId"
           LEFT JOIN "OwnerSettlement" r ON l."kind" = 'carryover' AND r."id" = l."referenceId" AND r."tenantId" = l."tenantId"
          WHERE l."tenantId" = $1 AND l."settlementId" = $2
          ORDER BY l."position"`,
        [tenantOf(ctx), settlementId],
      );
      return rows.map((row) => ({ ...row, amount: BigInt(row.amount) }));
    },

    // --- emision, anulacion y marcas ---------------------------------------------------------------------------------

    /** `draft -> issued` (PRIMERO la liquidacion, despues las partes: O-62). */
    async markIssued(
      ctx: TenancyContext,
      id: string,
      input: { number: number; issuedOn: string; issuedBy: string },
    ): Promise<boolean> {
      return (
        (await count(
          ctx,
          `UPDATE "OwnerSettlement"
              SET "status" = 'issued', "number" = $3, "issuedOn" = $4, "issuedBy" = $5, "updatedAt" = now()
            WHERE "tenantId" = $1 AND "id" = $2 AND "status" = 'draft'
            RETURNING "id"`,
          [tenantOf(ctx), id, input.number, input.issuedOn, input.issuedBy],
        )) === 1
      );
    },

    /** Marca las partes de cobros con la liquidacion. Devuelve cuantas marco (debe ser todas: estan bloqueadas y libres). */
    async markPaymentShares(
      ctx: TenancyContext,
      settlementId: string,
      shareIds: readonly string[],
    ): Promise<number> {
      if (shareIds.length === 0) return 0;
      return count(
        ctx,
        `UPDATE "PaymentOwnerShare" SET "settlementId" = $2, "updatedAt" = now()
          WHERE "tenantId" = $1 AND "id" = ANY($3::uuid[]) AND "settlementId" IS NULL AND "voidedAt" IS NULL
          RETURNING "id"`,
        [tenantOf(ctx), settlementId, [...shareIds]],
      );
    },

    async markExpenseShares(
      ctx: TenancyContext,
      settlementId: string,
      shareIds: readonly string[],
    ): Promise<number> {
      if (shareIds.length === 0) return 0;
      return count(
        ctx,
        `UPDATE "ExpenseOwnerShare" SET "settlementId" = $2, "updatedAt" = now()
          WHERE "tenantId" = $1 AND "id" = ANY($3::uuid[]) AND "settlementId" IS NULL AND "voidedAt" IS NULL
          RETURNING "id"`,
        [tenantOf(ctx), settlementId, [...shareIds]],
      );
    },

    /** Fija el arrastre en las liquidaciones anteriores (`paid -> paid`, solo las que siguen sin arrastrar). */
    async markCarried(
      ctx: TenancyContext,
      settlementId: string,
      carriedIds: readonly string[],
    ): Promise<number> {
      if (carriedIds.length === 0) return 0;
      return count(
        ctx,
        `UPDATE "OwnerSettlement" SET "carriedIntoSettlementId" = $2, "updatedAt" = now()
          WHERE "tenantId" = $1 AND "id" = ANY($3::uuid[]) AND "status" = 'paid' AND "carriedIntoSettlementId" IS NULL
          RETURNING "id"`,
        [tenantOf(ctx), settlementId, [...carriedIds]],
      );
    },

    /** `draft | issued -> void` (despues se liberan las marcas en la misma transaccion: O-62). */
    async markVoid(ctx: TenancyContext, id: string, at: Date): Promise<boolean> {
      return (
        (await count(
          ctx,
          `UPDATE "OwnerSettlement" SET "status" = 'void', "voidedAt" = $3::timestamptz, "updatedAt" = now()
            WHERE "tenantId" = $1 AND "id" = $2 AND "status" IN ('draft', 'issued')
            RETURNING "id"`,
          [tenantOf(ctx), id, at],
        )) === 1
      );
    },

    /** Libera las partes de cobros y de gastos y los resultados arrastrados que habia tomado la liquidacion. */
    async releaseMarks(ctx: TenancyContext, settlementId: string): Promise<void> {
      const bind = [tenantOf(ctx), settlementId];
      await run(
        ctx,
        `UPDATE "PaymentOwnerShare" SET "settlementId" = NULL, "updatedAt" = now()
          WHERE "tenantId" = $1 AND "settlementId" = $2`,
        bind,
      );
      await run(
        ctx,
        `UPDATE "ExpenseOwnerShare" SET "settlementId" = NULL, "updatedAt" = now()
          WHERE "tenantId" = $1 AND "settlementId" = $2`,
        bind,
      );
      await run(
        ctx,
        `UPDATE "OwnerSettlement" SET "carriedIntoSettlementId" = NULL, "updatedAt" = now()
          WHERE "tenantId" = $1 AND "carriedIntoSettlementId" = $2`,
        bind,
      );
    },

    // --- pago ---------------------------------------------------------------------------------------------------------

    /** `issued -> paid`. Con neto positivo lleva caja y asiento; con neto cero o negativo, no (cierre sin transferencia). */
    async markPaid(ctx: TenancyContext, id: string, input: SettlementPayInput): Promise<boolean> {
      return (
        (await count(
          ctx,
          `UPDATE "OwnerSettlement"
              SET "status" = 'paid', "paidOn" = $3, "paidBy" = $4, "paidCashAccountId" = $5, "paymentReference" = $6,
                  "payTransactionId" = $7, "payAttempt" = $8, "updatedAt" = now()
            WHERE "tenantId" = $1 AND "id" = $2 AND "status" = 'issued'
            RETURNING "id"`,
          [
            tenantOf(ctx),
            id,
            input.paidOn,
            input.paidBy,
            input.cashAccountId,
            input.reference,
            input.transactionId,
            input.payAttempt,
          ],
        )) === 1
      );
    },

    /** `paid -> issued` (reversa del pago): limpia el pago y conserva el intento (O-57). */
    async markPaymentReverted(ctx: TenancyContext, id: string): Promise<boolean> {
      return (
        (await count(
          ctx,
          `UPDATE "OwnerSettlement"
              SET "status" = 'issued', "paidOn" = NULL, "paidBy" = NULL, "paidCashAccountId" = NULL, "paymentReference" = NULL,
                  "payTransactionId" = NULL, "updatedAt" = now()
            WHERE "tenantId" = $1 AND "id" = $2 AND "status" = 'paid'
            RETURNING "id"`,
          [tenantOf(ctx), id],
        )) === 1
      );
    },

    /**
     * Guarda el PDF vigente de la liquidacion si no tenia. Con `replaceDeleted`, tambien reemplaza uno que ya esta `deleted` (O-68,
     * defensa: el puntero no queda colgando de un documento borrado). La migracion 068 relaja el disparador solo para ese caso.
     */
    async setDocumentIfEmpty(
      ctx: TenancyContext,
      settlementId: string,
      documentId: string,
      options: { replaceDeleted?: boolean } = {},
    ): Promise<boolean> {
      return (
        (await count(
          ctx,
          `UPDATE "OwnerSettlement" s SET "documentId" = $3, "updatedAt" = now()
            WHERE s."tenantId" = $1 AND s."id" = $2
              AND (s."documentId" IS NULL
                   OR ($4::boolean AND EXISTS (
                         SELECT 1 FROM "Document" d
                          WHERE d."id" = s."documentId" AND d."tenantId" = s."tenantId" AND d."status" = 'deleted')))
            RETURNING s."id"`,
          [tenantOf(ctx), settlementId, documentId, options.replaceDeleted === true],
        )) === 1
      );
    },

    // --- idempotencia del pago (O-67) -----------------------------------------------------------------------------------

    /**
     * Serializa los pedidos de pago con la MISMA clave en este tenant (`pg_advisory_xact_lock`, se libera al terminar la transaccion).
     * Es el PRIMER bloqueo de un pago: el segundo pedido espera al primero y despues ve su intento.
     */
    async lockPayKey(ctx: TenancyContext, key: string): Promise<void> {
      await select(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))`, [
        `settlement_pay_key:${tenantOf(ctx)}:${key}`,
      ]);
    },

    /** El intento de pago con esa clave (de cualquier liquidacion del tenant), vigente o ya revertido. */
    async findPayAttemptByKey(
      ctx: TenancyContext,
      key: string,
    ): Promise<{ settlementId: string; attempt: number; requestHash: string } | null> {
      const rows = await select<{ settlementId: string; attempt: number; requestHash: string }>(
        ctx,
        `SELECT "settlementId", "attempt", "requestHash" FROM "SettlementPayAttempt"
          WHERE "tenantId" = $1 AND "idempotencyKey" = $2`,
        [tenantOf(ctx), key],
      );
      return rows[0] ?? null;
    },

    async insertPayAttempt(
      ctx: TenancyContext,
      input: {
        settlementId: string;
        attempt: number;
        idempotencyKey: string;
        requestHash: string;
        createdBy: string;
      },
    ): Promise<void> {
      await run(
        ctx,
        `INSERT INTO "SettlementPayAttempt" ("tenantId", "settlementId", "attempt", "idempotencyKey", "requestHash", "createdBy")
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          tenantOf(ctx),
          input.settlementId,
          input.attempt,
          input.idempotencyKey,
          input.requestHash,
          input.createdBy,
        ],
      );
    },

    /** El PDF disponible mas reciente de una liquidacion con ese nombre (el nombre distingue la version vigente de la anulada). */
    async findAvailableDocument(
      ctx: TenancyContext,
      settlementId: string,
      fileName: string,
    ): Promise<SettlementDocumentRow | null> {
      const rows = await select<SettlementDocumentRow>(
        ctx,
        `SELECT "id", "storageKey", "mimeType" FROM "Document"
          WHERE "tenantId" = $1 AND "ownerType" = 'owner_settlement' AND "ownerId" = $2 AND "kind" = 'settlement'
            AND "fileName" = $3 AND "status" = 'available'
          ORDER BY "createdAt" DESC, "id" LIMIT 1`,
        [tenantOf(ctx), settlementId, fileName],
      );
      return rows[0] ?? null;
    },

    // --- caja y saldos ------------------------------------------------------------------------------------------------

    /** `lock: true` toma `FOR SHARE`: desactivar la caja (`FOR UPDATE`) espera a que este pago termine. */
    async findCashAccount(
      ctx: TenancyContext,
      id: string,
      options: { lock?: boolean } = {},
    ): Promise<SettlementCashAccountRow | null> {
      const rows = await select<SettlementCashAccountRow>(
        ctx,
        `SELECT "id", "name", "currency", "kind", "custody", "isActive" FROM "CashAccount"
          WHERE "tenantId" = $1 AND "id" = $2${options.lock ? ` FOR SHARE` : ""}`,
        [tenantOf(ctx), id],
      );
      return rows[0] ?? null;
    },

    /**
     * Saldo `2.1` del propietario en la moneda (lo que se le debe). Se lee DESPUES de tomar el bloqueo por moneda del libro
     * (`LedgerService.readThirdPartyFunds`), para que dos pagos concurrentes no lean el mismo saldo.
     */
    async readOwnerPayable(
      ctx: TenancyContext,
      ownerPersonId: string,
      currency: ManagementCurrency,
    ): Promise<bigint> {
      const rows = await select<{ balance: string }>(
        ctx,
        `SELECT COALESCE(sum(b."balance"), 0)::text AS "balance"
           FROM "LedgerBalance" b
           JOIN "LedgerAccount" a ON a."id" = b."accountId" AND a."tenantId" = b."tenantId"
          WHERE b."tenantId" = $1 AND b."currency" = $2 AND a."code" = '2.1' AND a."personId" = $3`,
        [tenantOf(ctx), currency, ownerPersonId],
      );
      return BigInt(rows[0]?.balance ?? "0");
    },

    /** Saldo de `2.7` (honorarios por retirar) del tenant en la moneda. */
    async readFeesToWithdraw(ctx: TenancyContext, currency: ManagementCurrency): Promise<bigint> {
      const rows = await select<{ balance: string }>(
        ctx,
        `SELECT COALESCE(sum(b."balance"), 0)::text AS "balance"
           FROM "LedgerBalance" b
           JOIN "LedgerAccount" a ON a."id" = b."accountId" AND a."tenantId" = b."tenantId"
          WHERE b."tenantId" = $1 AND b."currency" = $2 AND a."code" = '2.7'`,
        [tenantOf(ctx), currency],
      );
      return BigInt(rows[0]?.balance ?? "0");
    },

    // --- consulta para los cobros (L22-06, L22-07) -------------------------------------------------------------------

    /**
     * Estado de las liquidaciones `issued` o `paid` por id, tomando `FOR SHARE` sobre ellas (por id): la reversa de un cobro
     * espera a que termine quien pago, anulo o revirtio el pago de la liquidacion (y al reves). Una liquidacion anulada (sus
     * partes ya estan libres) o borrador no aparece.
     */
    async lockStatesOf(
      ctx: TenancyContext,
      settlementIds: readonly string[],
    ): Promise<{ id: string; status: "issued" | "paid" }[]> {
      if (settlementIds.length === 0) return [];
      return select<{ id: string; status: "issued" | "paid" }>(
        ctx,
        `SELECT s."id", s."status" FROM "OwnerSettlement" s
          WHERE s."tenantId" = $1 AND s."id" = ANY($2::uuid[]) AND s."status" IN ('issued', 'paid')
          ORDER BY s."id" FOR SHARE OF s`,
        [tenantOf(ctx), [...settlementIds]],
      );
    },
  };
}

export type SettlementsRepository = ReturnType<typeof createSettlementsRepository>;
