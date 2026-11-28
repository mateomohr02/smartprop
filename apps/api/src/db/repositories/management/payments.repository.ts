import type {
  FeeBase,
  InstallmentLineKind,
  InstallmentStatus,
  LateFeeDestination,
  LeasePaymentStatus,
  LeaseStatus,
  ManagementCurrency,
  OwnerShareKind,
  PaymentAllocationKind,
  PaymentMethod,
  ReversalReasonCode,
  CashAccountKind,
  CashCustody,
} from "@smartprop/shared";
import { QueryTypes, type Sequelize } from "sequelize";
import { TenancyError, type TenancyContext } from "../../../shared/tenancy/index.js";

/**
 * Acceso SQL de los cobros (D47, GM4-04; modelo-datos §8.3.6, L17 y L22). SQL crudo permitido solo aca. Todo corre en la transaccion
 * del contexto que recibe (la del request: este repositorio NUNCA abre ni cierra una) y lleva `tenantId = $1` explicito con el del
 * contexto, ademas de RLS. Nada del usuario se interpola: los valores viajan como parametros. Los dias salen como `YYYY-MM-DD`
 * (`to_char`) y los montos como `bigint` exacto (`::text` -> `BigInt`); el servicio opera con `bigint` y solo el DTO usa `number`.
 *
 * ORDEN DE BLOQUEOS (O-40): clave de idempotencia (advisory, solo cobros) -> contrato -> cuotas de la mas vieja a la mas nueva ->
 * moneda del libro (dentro de `LedgerService`) -> fila de la secuencia `receipt`. Emitir una cuota, aplicar un ajuste y revertir un
 * cobro toman primero el contrato; nadie toma una cuota sin tener el contrato, asi no hay ciclos.
 */

export interface PaymentContractRow {
  id: string;
  number: number;
  status: LeaseStatus;
  currency: ManagementCurrency;
  lateFeeDailyBp: number;
  lateFeeDestination: LateFeeDestination;
  adminFeeBp: number;
  adminFeeBase: FeeBase;
}

export interface PaymentCashAccountRow {
  id: string;
  name: string;
  currency: ManagementCurrency;
  kind: CashAccountKind;
  custody: CashCustody;
  isActive: boolean;
}

export interface ContractOwnerRow {
  personId: string;
  shareBp: number;
}

export interface OpenInstallmentRow {
  id: string;
  periodMonth: string;
  dueDate: string;
  status: InstallmentStatus;
  interestFromDate: string;
  lateFeeUnpaid: bigint;
  paidAmount: bigint;
  totalAmount: bigint;
}

export interface InstallmentLineWithPaidRow {
  id: string;
  installmentId: string;
  position: number;
  kind: InstallmentLineKind;
  /** Con signo (un descuento es negativo). */
  amount: bigint;
  /** Capital ya imputado a la linea por cobros vigentes. */
  paidAmount: bigint;
}

export interface PostedAllocationRow {
  installmentId: string;
  installmentLineId: string | null;
  lineKind: InstallmentLineKind | null;
  kind: PaymentAllocationKind;
  amount: bigint;
  paymentId: string;
  receivedOn: string;
  paymentCreatedAt: Date;
}

export interface NewPayment {
  id: string;
  contractId: string;
  cashAccountId: string;
  amount: bigint;
  principalAmount: bigint;
  lateFeeAmount: bigint;
  receivedOn: string;
  method: PaymentMethod;
  reference: string | null;
  idempotencyKey: string;
  requestHash: string;
  transactionId: string;
  createdBy: string;
}

export interface NewAllocation {
  installmentId: string;
  installmentLineId: string | null;
  kind: PaymentAllocationKind;
  amount: bigint;
}

export interface NewOwnerShare {
  ownerPersonId: string;
  kind: OwnerShareKind;
  grossAmount: bigint;
  lateFeeAmount: bigint;
  feeAmount: bigint;
}

export interface InstallmentStateChange {
  status: Extract<InstallmentStatus, "issued" | "partial" | "paid">;
  paidAmount: bigint;
  lateFeeUnpaid: bigint;
  interestFromDate: string;
}

export interface PaymentRow {
  id: string;
  contractId: string;
  contractNumber: number;
  propertyId: string;
  propertyAddress: string;
  lesseeId: string;
  lesseeName: string;
  lateFeeDestination: LateFeeDestination;
  cashAccountId: string;
  cashAccountName: string;
  currency: ManagementCurrency;
  amount: bigint;
  principalAmount: bigint;
  lateFeeAmount: bigint;
  receivedOn: string;
  method: PaymentMethod;
  reference: string | null;
  status: LeasePaymentStatus;
  requestHash: string;
  transactionId: string;
  reversedAt: Date | null;
  reversalReasonCode: ReversalReasonCode | null;
  reversalNote: string | null;
  createdAt: Date;
  receiptId: string | null;
  receiptPointOfSale: number | null;
  receiptNumber: number | null;
  receiptVoidedAt: Date | null;
}

export interface PaymentListPlan {
  contractId?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  status?: LeasePaymentStatus | undefined;
  limit: number;
  offset: number;
}

export interface AllocationDetailRow {
  id: string;
  paymentId: string;
  installmentId: string;
  periodMonth: string;
  installmentLineId: string | null;
  lineKind: InstallmentLineKind | null;
  kind: PaymentAllocationKind;
  amount: bigint;
}

export interface OwnerShareRow {
  id: string;
  paymentId: string;
  ownerPersonId: string;
  ownerName: string;
  kind: OwnerShareKind;
  grossAmount: bigint;
  lateFeeAmount: bigint;
  feeAmount: bigint;
  settlementId: string | null;
  voidedAt: Date | null;
}

/** Saldo negativo de una cuenta de pasivo del libro (cobertura de terceros). */
export interface NegativeLiabilityRow {
  accountId: string;
  code: string;
  /** Lo que falta (> 0). */
  shortfall: bigint;
}

const PAYMENT_COLUMNS = `p."id", p."contractId", c."number" AS "contractNumber", c."propertyId", pr."address" AS "propertyAddress",
  c."lesseeId", l."name" AS "lesseeName", c."lateFeeDestination", p."cashAccountId", ca."name" AS "cashAccountName", c."currency",
  p."amount"::text AS "amount", p."principalAmount"::text AS "principalAmount", p."lateFeeAmount"::text AS "lateFeeAmount",
  to_char(p."receivedOn", 'YYYY-MM-DD') AS "receivedOn", p."method", p."reference", p."status", p."requestHash", p."transactionId",
  p."reversedAt", p."reversalReasonCode", p."reversalNote", p."createdAt",
  r."id" AS "receiptId", r."pointOfSale" AS "receiptPointOfSale", r."number" AS "receiptNumber", r."voidedAt" AS "receiptVoidedAt"`;

const PAYMENT_FROM = `"LeasePayment" p
  JOIN "LeaseContract" c ON c."id" = p."contractId" AND c."tenantId" = p."tenantId"
  JOIN "Property" pr ON pr."id" = c."propertyId" AND pr."tenantId" = c."tenantId"
  JOIN "Person" l ON l."id" = c."lesseeId" AND l."tenantId" = c."tenantId"
  JOIN "CashAccount" ca ON ca."id" = p."cashAccountId" AND ca."tenantId" = p."tenantId"
  LEFT JOIN "Receipt" r ON r."paymentId" = p."id" AND r."tenantId" = p."tenantId"`;

type RawPaymentRow = Omit<
  PaymentRow,
  "amount" | "principalAmount" | "lateFeeAmount" | "receiptPointOfSale"
> & {
  amount: string;
  principalAmount: string;
  lateFeeAmount: string;
  receiptPointOfSale: number | null;
};

function toPaymentRow(raw: RawPaymentRow): PaymentRow {
  return {
    ...raw,
    amount: BigInt(raw.amount),
    principalAmount: BigInt(raw.principalAmount),
    lateFeeAmount: BigInt(raw.lateFeeAmount),
  };
}

/** Tenant del contexto: este repositorio solo trabaja con el contexto de un tenant (jamas `system` ni `superadmin`). */
function tenantOf(ctx: TenancyContext): string {
  if (ctx.kind !== "tenant" || !ctx.tenantId) {
    throw new TenancyError("Los cobros solo se usan desde el contexto de un tenant");
  }
  return ctx.tenantId;
}

export function createPaymentsRepository(sequelize: Sequelize) {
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
     * Serializa a los pedidos con la MISMA clave en este tenant (`pg_advisory_xact_lock`, se libera al terminar la transaccion):
     * el segundo espera al primero y despues ve su cobro. Es el PRIMER bloqueo de un cobro; pedidos con otra clave no se esperan.
     */
    async lockIdempotencyKey(ctx: TenancyContext, key: string): Promise<void> {
      await select(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))`, [
        `lease_payment_key:${tenantOf(ctx)}:${key}`,
      ]);
    },

    async findPaymentByKey(
      ctx: TenancyContext,
      key: string,
    ): Promise<{ id: string; requestHash: string } | null> {
      const rows = await select<{ id: string; requestHash: string }>(
        ctx,
        `SELECT "id", "requestHash" FROM "LeasePayment" WHERE "tenantId" = $1 AND "idempotencyKey" = $2`,
        [tenantOf(ctx), key],
      );
      return rows[0] ?? null;
    },

    // --- lectura de lo que el cobro necesita -------------------------------------------------------------------------

    /** El contrato; con `lock`, `FOR UPDATE` (serializa cobros, reversas, emisiones y la generacion del mismo contrato). */
    async findContract(
      ctx: TenancyContext,
      id: string,
      options: { lock?: boolean } = {},
    ): Promise<PaymentContractRow | null> {
      const rows = await select<PaymentContractRow>(
        ctx,
        `SELECT c."id", c."number", c."status", c."currency", c."lateFeeDailyBp", c."lateFeeDestination", c."adminFeeBp",
                c."adminFeeBase"
           FROM "LeaseContract" c
          WHERE c."tenantId" = $1 AND c."id" = $2${options.lock ? ` FOR UPDATE OF c` : ""}`,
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
    ): Promise<PaymentCashAccountRow | null> {
      const rows = await select<PaymentCashAccountRow>(
        ctx,
        `SELECT "id", "name", "currency", "kind", "custody", "isActive" FROM "CashAccount"
          WHERE "tenantId" = $1 AND "id" = $2${options.lock ? ` FOR SHARE` : ""}`,
        [tenantOf(ctx), id],
      );
      return rows[0] ?? null;
    },

    /** Propietarios al firmar, ordenados por `personId` (el orden del reparto). */
    async listContractOwners(ctx: TenancyContext, contractId: string): Promise<ContractOwnerRow[]> {
      return select<ContractOwnerRow>(
        ctx,
        `SELECT o."personId", o."shareBp" FROM "LeaseContractOwner" o
          WHERE o."tenantId" = $1 AND o."contractId" = $2 ORDER BY o."personId"`,
        [tenantOf(ctx), contractId],
      );
    },

    /**
     * Cuotas abiertas (`issued` o `partial`) del contrato BLOQUEADAS de la mas vieja a la mas nueva (`FOR UPDATE`; el `LockRows`
     * queda sobre el `Sort`: los bloqueos se toman en el orden devuelto). Dos cobros del mismo contrato ya se serializan por el
     * contrato; esto ademas frena a quien toque una cuota sin pasar por el.
     */
    async lockOpenInstallments(
      ctx: TenancyContext,
      contractId: string,
    ): Promise<OpenInstallmentRow[]> {
      const rows = await select<
        Omit<OpenInstallmentRow, "lateFeeUnpaid" | "paidAmount" | "totalAmount"> & {
          lateFeeUnpaid: string;
          paidAmount: string;
          totalAmount: string;
        }
      >(
        ctx,
        `SELECT i."id", to_char(i."periodMonth", 'YYYY-MM-DD') AS "periodMonth", to_char(i."dueDate", 'YYYY-MM-DD') AS "dueDate",
                i."status", to_char(COALESCE(i."interestFromDate", i."dueDate"), 'YYYY-MM-DD') AS "interestFromDate",
                i."lateFeeUnpaid"::text AS "lateFeeUnpaid", i."paidAmount"::text AS "paidAmount", i."totalAmount"::text AS "totalAmount"
           FROM "Installment" i
          WHERE i."tenantId" = $1 AND i."contractId" = $2 AND i."status" IN ('issued', 'partial')
          ORDER BY i."periodMonth", i."id"
            FOR UPDATE OF i`,
        [tenantOf(ctx), contractId],
      );
      return rows.map(toOpenInstallment);
    },

    /** Cuotas por id (cualquier estado emitido) BLOQUEADAS en el mismo orden: las que tocó un cobro que se revierte. */
    async lockInstallments(
      ctx: TenancyContext,
      installmentIds: readonly string[],
    ): Promise<OpenInstallmentRow[]> {
      if (installmentIds.length === 0) return [];
      const rows = await select<
        Omit<OpenInstallmentRow, "lateFeeUnpaid" | "paidAmount" | "totalAmount"> & {
          lateFeeUnpaid: string;
          paidAmount: string;
          totalAmount: string;
        }
      >(
        ctx,
        `SELECT i."id", to_char(i."periodMonth", 'YYYY-MM-DD') AS "periodMonth", to_char(i."dueDate", 'YYYY-MM-DD') AS "dueDate",
                i."status", to_char(COALESCE(i."interestFromDate", i."dueDate"), 'YYYY-MM-DD') AS "interestFromDate",
                i."lateFeeUnpaid"::text AS "lateFeeUnpaid", i."paidAmount"::text AS "paidAmount", i."totalAmount"::text AS "totalAmount"
           FROM "Installment" i
          WHERE i."tenantId" = $1 AND i."id" = ANY($2::uuid[])
          ORDER BY i."periodMonth", i."id"
            FOR UPDATE OF i`,
        [tenantOf(ctx), [...installmentIds]],
      );
      return rows.map(toOpenInstallment);
    },

    /** Lineas de las cuotas con lo ya imputado por cobros VIGENTES (`posted`); un cobro revertido no cuenta. */
    async listLinesWithPaid(
      ctx: TenancyContext,
      installmentIds: readonly string[],
    ): Promise<InstallmentLineWithPaidRow[]> {
      if (installmentIds.length === 0) return [];
      const rows = await select<
        Omit<InstallmentLineWithPaidRow, "amount" | "paidAmount"> & {
          amount: string;
          paidAmount: string;
        }
      >(
        ctx,
        `SELECT l."id", l."installmentId", l."position", l."kind", l."amount"::text AS "amount",
                COALESCE((SELECT sum(a."amount") FROM "PaymentAllocation" a
                            JOIN "LeasePayment" p ON p."id" = a."paymentId" AND p."tenantId" = a."tenantId"
                           WHERE a."tenantId" = l."tenantId" AND a."installmentLineId" = l."id" AND p."status" = 'posted'), 0)::text
                  AS "paidAmount"
           FROM "InstallmentLine" l
          WHERE l."tenantId" = $1 AND l."installmentId" = ANY($2::uuid[])
          ORDER BY l."installmentId", l."position"`,
        [tenantOf(ctx), [...installmentIds]],
      );
      return rows.map((row) => ({
        ...row,
        amount: BigInt(row.amount),
        paidAmount: BigInt(row.paidAmount),
      }));
    },

    /** Imputaciones de cobros vigentes sobre las cuotas, para recomponer su estado y repartir (orden: fecha de cobro y alta). */
    async listPostedAllocations(
      ctx: TenancyContext,
      installmentIds: readonly string[],
    ): Promise<PostedAllocationRow[]> {
      if (installmentIds.length === 0) return [];
      const rows = await select<Omit<PostedAllocationRow, "amount"> & { amount: string }>(
        ctx,
        `SELECT a."installmentId", a."installmentLineId", l."kind" AS "lineKind", a."kind", a."amount"::text AS "amount",
                p."id" AS "paymentId", to_char(p."receivedOn", 'YYYY-MM-DD') AS "receivedOn", p."createdAt" AS "paymentCreatedAt"
           FROM "PaymentAllocation" a
           JOIN "LeasePayment" p ON p."id" = a."paymentId" AND p."tenantId" = a."tenantId"
           LEFT JOIN "InstallmentLine" l ON l."id" = a."installmentLineId" AND l."tenantId" = a."tenantId"
          WHERE a."tenantId" = $1 AND a."installmentId" = ANY($2::uuid[]) AND p."status" = 'posted'
          ORDER BY p."receivedOn", p."createdAt", p."id", a."id"`,
        [tenantOf(ctx), [...installmentIds]],
      );
      return rows.map((row) => ({ ...row, amount: BigInt(row.amount) }));
    },

    /**
     * Capital imputado por cuota de cada cobro vigente del contrato, en el orden en que se registraron (numero de recibo: se toma al
     * final de la transaccion con el contador bloqueado, asi que es el orden real de commit). Base del reparto por propietario (O-43).
     */
    async listContractPaymentHistory(
      ctx: TenancyContext,
      contractId: string,
    ): Promise<
      { paymentId: string; installmentId: string; periodMonth: string; capital: bigint }[]
    > {
      const rows = await select<{
        paymentId: string;
        installmentId: string;
        periodMonth: string;
        capital: string;
      }>(
        ctx,
        `SELECT a."paymentId", a."installmentId", to_char(i."periodMonth", 'YYYY-MM-DD') AS "periodMonth", sum(a."amount")::text AS "capital"
           FROM "PaymentAllocation" a
           JOIN "LeasePayment" p ON p."id" = a."paymentId" AND p."tenantId" = a."tenantId"
           JOIN "Installment" i ON i."id" = a."installmentId" AND i."tenantId" = a."tenantId"
           JOIN "Receipt" r ON r."paymentId" = p."id" AND r."tenantId" = p."tenantId"
          WHERE a."tenantId" = $1 AND p."contractId" = $2 AND p."status" = 'posted' AND a."kind" = 'line'
          GROUP BY a."paymentId", a."installmentId", i."periodMonth", r."number"
          ORDER BY r."number", i."periodMonth", a."installmentId"`,
        [tenantOf(ctx), contractId],
      );
      return rows.map((row) => ({ ...row, capital: BigInt(row.capital) }));
    },

    /** Imputaciones a lineas de los cobros vigentes del CONTRATO (base acumulada de honorarios por propietario). */
    async listContractLineAllocations(
      ctx: TenancyContext,
      contractId: string,
    ): Promise<{ amount: bigint; lineKind: InstallmentLineKind }[]> {
      const rows = await select<{ amount: string; lineKind: InstallmentLineKind }>(
        ctx,
        `SELECT a."amount"::text AS "amount", l."kind" AS "lineKind"
           FROM "PaymentAllocation" a
           JOIN "LeasePayment" p ON p."id" = a."paymentId" AND p."tenantId" = a."tenantId"
           JOIN "InstallmentLine" l ON l."id" = a."installmentLineId" AND l."tenantId" = a."tenantId"
          WHERE a."tenantId" = $1 AND p."contractId" = $2 AND p."status" = 'posted' AND a."kind" = 'line'`,
        [tenantOf(ctx), contractId],
      );
      return rows.map((row) => ({ amount: BigInt(row.amount), lineKind: row.lineKind }));
    },

    /** Honorarios ya retenidos por propietario en cobros vigentes del contrato. */
    async listContractFeesWithheld(
      ctx: TenancyContext,
      contractId: string,
    ): Promise<Map<string, bigint>> {
      const rows = await select<{ ownerPersonId: string; fee: string }>(
        ctx,
        `SELECT s."ownerPersonId", sum(s."feeAmount")::text AS "fee"
           FROM "PaymentOwnerShare" s
           JOIN "LeasePayment" p ON p."id" = s."paymentId" AND p."tenantId" = s."tenantId"
          WHERE s."tenantId" = $1 AND p."contractId" = $2 AND p."status" = 'posted' AND s."kind" = 'collection'
          GROUP BY s."ownerPersonId"`,
        [tenantOf(ctx), contractId],
      );
      return new Map(rows.map((row) => [row.ownerPersonId, BigInt(row.fee)]));
    },

    // --- escritura del cobro -----------------------------------------------------------------------------------------

    async insertPayment(ctx: TenancyContext, input: NewPayment): Promise<void> {
      await run(
        ctx,
        `INSERT INTO "LeasePayment"
           ("id","tenantId","contractId","cashAccountId","amount","principalAmount","lateFeeAmount","receivedOn","method","reference",
            "idempotencyKey","requestHash","transactionId","createdBy")
         VALUES ($1,$2,$3,$4,$5::bigint,$6::bigint,$7::bigint,$8::date,$9,$10,$11,$12,$13,$14)`,
        [
          input.id,
          tenantOf(ctx),
          input.contractId,
          input.cashAccountId,
          input.amount.toString(),
          input.principalAmount.toString(),
          input.lateFeeAmount.toString(),
          input.receivedOn,
          input.method,
          input.reference,
          input.idempotencyKey,
          input.requestHash,
          input.transactionId,
          input.createdBy,
        ],
      );
    },

    async insertAllocations(
      ctx: TenancyContext,
      paymentId: string,
      items: readonly NewAllocation[],
    ): Promise<void> {
      if (items.length === 0) return;
      await run(
        ctx,
        `INSERT INTO "PaymentAllocation" ("tenantId","paymentId","installmentId","installmentLineId","kind","amount")
         SELECT $1, $2, t."installmentId", t."installmentLineId", t."kind", t."amount"
           FROM unnest($3::uuid[], $4::uuid[], $5::text[], $6::bigint[])
             AS t("installmentId", "installmentLineId", "kind", "amount")`,
        [
          tenantOf(ctx),
          paymentId,
          items.map((item) => item.installmentId),
          items.map((item) => item.installmentLineId),
          items.map((item) => item.kind),
          items.map((item) => item.amount.toString()),
        ],
      );
    },

    async insertOwnerShares(
      ctx: TenancyContext,
      paymentId: string,
      items: readonly NewOwnerShare[],
    ): Promise<void> {
      if (items.length === 0) return;
      await run(
        ctx,
        `INSERT INTO "PaymentOwnerShare" ("tenantId","paymentId","ownerPersonId","kind","grossAmount","lateFeeAmount","feeAmount")
         SELECT $1, $2, t."ownerPersonId", t."kind", t."grossAmount", t."lateFeeAmount", t."feeAmount"
           FROM unnest($3::uuid[], $4::text[], $5::bigint[], $6::bigint[], $7::bigint[])
             AS t("ownerPersonId", "kind", "grossAmount", "lateFeeAmount", "feeAmount")`,
        [
          tenantOf(ctx),
          paymentId,
          items.map((item) => item.ownerPersonId),
          items.map((item) => item.kind),
          items.map((item) => item.grossAmount.toString()),
          items.map((item) => item.lateFeeAmount.toString()),
          items.map((item) => item.feeAmount.toString()),
        ],
      );
    },

    async insertReceipt(
      ctx: TenancyContext,
      input: { paymentId: string; pointOfSale: number; number: number; issuedOn: string },
    ): Promise<string> {
      const rows = await select<{ id: string }>(
        ctx,
        `INSERT INTO "Receipt" ("tenantId","paymentId","pointOfSale","number","issuedOn")
         VALUES ($1,$2,$3,$4,$5::date) RETURNING "id"`,
        [tenantOf(ctx), input.paymentId, input.pointOfSale, input.number, input.issuedOn],
      );
      const id = rows[0]?.id;
      if (!id) throw new TenancyError("No se pudo crear el recibo");
      return id;
    },

    /** Estado derivado de la cuota despues de un cobro o de una reversa (INV-10). */
    async applyInstallmentState(
      ctx: TenancyContext,
      installmentId: string,
      change: InstallmentStateChange,
    ): Promise<void> {
      await run(
        ctx,
        `UPDATE "Installment"
            SET "status" = $3, "paidAmount" = $4::bigint, "lateFeeUnpaid" = $5::bigint, "interestFromDate" = $6::date,
                "updatedAt" = now()
          WHERE "tenantId" = $1 AND "id" = $2`,
        [
          tenantOf(ctx),
          installmentId,
          change.status,
          change.paidAmount.toString(),
          change.lateFeeUnpaid.toString(),
          change.interestFromDate,
        ],
      );
    },

    // --- lectura para la API -----------------------------------------------------------------------------------------

    async findPayment(
      ctx: TenancyContext,
      id: string,
      options: { lock?: boolean } = {},
    ): Promise<PaymentRow | null> {
      const rows = await select<RawPaymentRow>(
        ctx,
        `SELECT ${PAYMENT_COLUMNS} FROM ${PAYMENT_FROM} WHERE p."tenantId" = $1 AND p."id" = $2${
          options.lock ? ` FOR UPDATE OF p` : ""
        }`,
        [tenantOf(ctx), id],
      );
      const raw = rows[0];
      return raw ? toPaymentRow(raw) : null;
    },

    async listPayments(
      ctx: TenancyContext,
      plan: PaymentListPlan,
    ): Promise<{ rows: PaymentRow[]; total: number }> {
      const bind: unknown[] = [tenantOf(ctx)];
      const where = [`p."tenantId" = $1`];
      const add = (sql: (n: string) => string, value: unknown): void => {
        bind.push(value);
        where.push(sql(`$${bind.length}`));
      };
      if (plan.contractId !== undefined) add((n) => `p."contractId" = ${n}::uuid`, plan.contractId);
      if (plan.from !== undefined) add((n) => `p."receivedOn" >= ${n}::date`, plan.from);
      if (plan.to !== undefined) add((n) => `p."receivedOn" <= ${n}::date`, plan.to);
      if (plan.status !== undefined) add((n) => `p."status" = ${n}`, plan.status);
      const filter = where.join(" AND ");
      const total = Number(
        (
          await select<{ n: string }>(
            ctx,
            `SELECT count(*)::text AS n FROM "LeasePayment" p WHERE ${filter}`,
            bind,
          )
        )[0]?.n ?? 0,
      );
      const rows = await select<RawPaymentRow>(
        ctx,
        `SELECT ${PAYMENT_COLUMNS} FROM ${PAYMENT_FROM} WHERE ${filter}
          ORDER BY p."receivedOn" DESC, p."createdAt" DESC, p."id"
          LIMIT $${bind.length + 1} OFFSET $${bind.length + 2}`,
        [...bind, plan.limit, plan.offset],
      );
      return { rows: rows.map(toPaymentRow), total };
    },

    /** Imputaciones en el orden en que se imputaron: cuota mas vieja, punitorio primero y lineas por posicion. */
    async listAllocations(
      ctx: TenancyContext,
      paymentIds: readonly string[],
    ): Promise<AllocationDetailRow[]> {
      if (paymentIds.length === 0) return [];
      const rows = await select<Omit<AllocationDetailRow, "amount"> & { amount: string }>(
        ctx,
        `SELECT a."id", a."paymentId", a."installmentId", to_char(i."periodMonth", 'YYYY-MM-DD') AS "periodMonth",
                a."installmentLineId", l."kind" AS "lineKind", a."kind", a."amount"::text AS "amount"
           FROM "PaymentAllocation" a
           JOIN "Installment" i ON i."id" = a."installmentId" AND i."tenantId" = a."tenantId"
           LEFT JOIN "InstallmentLine" l ON l."id" = a."installmentLineId" AND l."tenantId" = a."tenantId"
          WHERE a."tenantId" = $1 AND a."paymentId" = ANY($2::uuid[])
          ORDER BY a."paymentId", i."periodMonth", (a."kind" = 'late_fee') DESC, l."position", a."id"`,
        [tenantOf(ctx), [...paymentIds]],
      );
      return rows.map((row) => ({ ...row, amount: BigInt(row.amount) }));
    },

    async listOwnerShares(
      ctx: TenancyContext,
      paymentIds: readonly string[],
    ): Promise<OwnerShareRow[]> {
      if (paymentIds.length === 0) return [];
      const rows = await select<
        Omit<OwnerShareRow, "grossAmount" | "lateFeeAmount" | "feeAmount"> & {
          grossAmount: string;
          lateFeeAmount: string;
          feeAmount: string;
        }
      >(
        ctx,
        `SELECT s."id", s."paymentId", s."ownerPersonId", pe."name" AS "ownerName", s."kind", s."grossAmount"::text AS "grossAmount",
                s."lateFeeAmount"::text AS "lateFeeAmount", s."feeAmount"::text AS "feeAmount", s."settlementId", s."voidedAt"
           FROM "PaymentOwnerShare" s
           JOIN "Person" pe ON pe."id" = s."ownerPersonId" AND pe."tenantId" = s."tenantId"
          WHERE s."tenantId" = $1 AND s."paymentId" = ANY($2::uuid[])
          ORDER BY s."paymentId", s."ownerPersonId", s."kind"`,
        [tenantOf(ctx), [...paymentIds]],
      );
      return rows.map((row) => ({
        ...row,
        grossAmount: BigInt(row.grossAmount),
        lateFeeAmount: BigInt(row.lateFeeAmount),
        feeAmount: BigInt(row.feeAmount),
      }));
    },

    // --- reversa (L22) -----------------------------------------------------------------------------------------------

    /** `posted -> reversed` con los campos de la reversa. `false` si ya no estaba vigente. */
    async markReversed(
      ctx: TenancyContext,
      id: string,
      input: {
        reversalTransactionId: string;
        reasonCode: ReversalReasonCode;
        note: string | null;
        at: Date;
      },
    ): Promise<boolean> {
      const rows = await select<{ id: string }>(
        ctx,
        `UPDATE "LeasePayment"
            SET "status" = 'reversed', "reversedAt" = $3::timestamptz, "reversalTransactionId" = $4,
                "reversalReasonCode" = $5, "reversalNote" = $6, "updatedAt" = now()
          WHERE "tenantId" = $1 AND "id" = $2 AND "status" = 'posted'
          RETURNING "id"`,
        [tenantOf(ctx), id, input.at, input.reversalTransactionId, input.reasonCode, input.note],
      );
      return rows.length > 0;
    },

    /** Anula el recibo del cobro (conserva su numero). */
    async voidReceipt(ctx: TenancyContext, paymentId: string, at: Date): Promise<void> {
      await run(
        ctx,
        `UPDATE "Receipt" SET "voidedAt" = $3::timestamptz, "updatedAt" = now()
          WHERE "tenantId" = $1 AND "paymentId" = $2 AND "voidedAt" IS NULL`,
        [tenantOf(ctx), paymentId, at],
      );
    },

    /** Marca `voided` una parte sin liquidar. */
    async voidOwnerShare(ctx: TenancyContext, shareId: string, at: Date): Promise<void> {
      await run(
        ctx,
        `UPDATE "PaymentOwnerShare" SET "voidedAt" = $3::timestamptz, "updatedAt" = now()
          WHERE "tenantId" = $1 AND "id" = $2 AND "voidedAt" IS NULL AND "settlementId" IS NULL`,
        [tenantOf(ctx), shareId, at],
      );
    },

    // --- cobertura de terceros (L22-08) ------------------------------------------------------------------------------

    /**
     * Cuentas de pasivo de la moneda que quedaron en negativo: `2.1` de los propietarios dados y `2.7` (honorarios por retirar).
     * Lee la vista de saldos DENTRO de la capa de datos (la unica que puede, N3); la caja de terceros la lee el servicio por
     * `LedgerService.readThirdPartyFunds`, que toma el bloqueo por moneda.
     */
    async listNegativeLiabilities(
      ctx: TenancyContext,
      currency: ManagementCurrency,
      ownerPersonIds: readonly string[],
    ): Promise<NegativeLiabilityRow[]> {
      const rows = await select<{ accountId: string; code: string; balance: string }>(
        ctx,
        `SELECT b."accountId", a."code", b."balance"::text AS "balance"
           FROM "LedgerBalance" b
           JOIN "LedgerAccount" a ON a."id" = b."accountId" AND a."tenantId" = b."tenantId"
          WHERE b."tenantId" = $1 AND b."currency" = $2 AND b."balance" < 0
            AND ((a."code" = '2.1' AND a."personId" = ANY($3::uuid[])) OR a."code" = '2.7')`,
        [tenantOf(ctx), currency, [...ownerPersonIds]],
      );
      return rows.map((row) => ({
        accountId: row.accountId,
        code: row.code,
        shortfall: -BigInt(row.balance),
      }));
    },

    /**
     * Cobertura de terceros de la moneda (INV-07): lo que hay en las cajas de custodia `third_party` (`1.1` y `1.2`) y la suma de los
     * saldos POSITIVOS de `2.1`, `2.3`, `2.4` y `2.7`. Lee la vista de saldos dentro de la capa de datos (la unica que puede, N3).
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
     * Levanta la alerta `coverage_deficit` de la moneda (critica, una por moneda: `dedupeKey` unico). Si ya esta abierta, actualiza
     * el faltante; si estaba resuelta, la reabre; si el usuario la descarto, no la toca (la base solo deja reabrir una descartada
     * si la severidad sube y ya es `critical`). `data` lleva solo el faltante y la moneda.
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
  };
}

function toOpenInstallment(
  raw: Omit<OpenInstallmentRow, "lateFeeUnpaid" | "paidAmount" | "totalAmount"> & {
    lateFeeUnpaid: string;
    paidAmount: string;
    totalAmount: string;
  },
): OpenInstallmentRow {
  return {
    ...raw,
    lateFeeUnpaid: BigInt(raw.lateFeeUnpaid),
    paidAmount: BigInt(raw.paidAmount),
    totalAmount: BigInt(raw.totalAmount),
  };
}

export type PaymentsRepository = ReturnType<typeof createPaymentsRepository>;
