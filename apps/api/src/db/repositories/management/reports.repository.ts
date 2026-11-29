import type {
  InstallmentLineKind,
  LeaseIndexType,
  LedgerAccountCode,
  LedgerDirection,
  LedgerSourceType,
  LedgerTransactionKind,
  ManagementCurrency,
  ReversalReasonCode,
} from "@smartprop/shared";
import { QueryTypes, type Sequelize } from "sequelize";
import { TenancyError, type TenancyContext } from "../../../shared/tenancy/index.js";

/**
 * Lecturas de los reportes de la gestion (D47, GM5-06; arquitectura «Gestion» §Reportes, FUN-31). SQL crudo permitido solo aca.
 * Es SOLO LECTURA: ninguna consulta escribe. Todo corre en la transaccion del contexto que recibe (la del request: este
 * repositorio NUNCA abre ni cierra una) y lleva `tenantId = $1` explicito con el del contexto, ademas de RLS. Nada del usuario se
 * interpola: los valores viajan como parametros. Los dias salen como `YYYY-MM-DD` y los montos como `bigint` exacto (`::text`).
 *
 * Los nombres (personas, direcciones, cajas) salen de un JOIN al leer, bajo RLS: el libro y las cuotas solo guardan IDs.
 */

/** Cuota abierta y vencida (candidata a la morosidad) con el contrato, el inmueble y el inquilino resueltos. */
export interface OverdueReportInstallmentRow {
  installmentId: string;
  contractId: string;
  contractNumber: number;
  currency: ManagementCurrency;
  lateFeeDailyBp: number;
  propertyId: string;
  propertyAddress: string;
  lesseeId: string;
  lesseeName: string;
  periodMonth: string;
  dueDate: string;
  interestFromDate: string;
  lateFeeUnpaid: bigint;
}

/** Linea de una cuota con lo ya imputado por cobros vigentes (misma definicion que la deuda del contrato). */
export interface ReportDebtLineRow {
  id: string;
  installmentId: string;
  position: number;
  kind: InstallmentLineKind;
  /** Con signo (un descuento es negativo). */
  amount: bigint;
  paidAmount: bigint;
}

export interface ActiveContractReportRow {
  contractId: string;
  contractNumber: number;
  propertyId: string;
  propertyAddress: string;
  lesseeId: string;
  lesseeName: string;
  startDate: string;
  endDate: string;
  currency: ManagementCurrency;
  currentRentAmount: bigint;
  indexType: LeaseIndexType;
  adminFeeBp: number;
}

export interface ActiveContractOwnerReportRow {
  contractId: string;
  personId: string;
  personName: string;
  shareBp: number;
}

/** Un movimiento del libro con su asiento y la cuenta resuelta (el texto de la cuenta lo arma el servicio). */
export interface LedgerExportRow {
  occurredOn: string;
  transactionId: string;
  lineNo: number;
  kind: LedgerTransactionKind;
  sourceType: LedgerSourceType;
  sourceId: string;
  accountCode: LedgerAccountCode;
  /** Nombre de la persona, numero de contrato o nombre de la caja de la sub-cuenta; `null` si la cuenta no tiene. */
  subAccount: string | null;
  currency: ManagementCurrency;
  direction: LedgerDirection;
  /** Entero en la unidad minima, como texto (`bigint`). */
  amount: string;
  reversesTransactionId: string | null;
  reasonCode: ReversalReasonCode | null;
}

/** Posicion del ultimo movimiento ya leido: la siguiente tanda empieza despues de el (paginacion por clave, sin OFFSET). */
export interface LedgerCursor {
  occurredOn: string;
  /** `createdAt` del asiento como texto de Postgres: un `Date` de JS perderia los microsegundos y repetiria filas. */
  createdAt: string;
  transactionId: string;
  lineNo: number;
}

export interface LedgerExportPage {
  rows: LedgerExportRow[];
  /** Cursor del ultimo movimiento de la tanda; `null` si no hubo filas. */
  next: LedgerCursor | null;
}

/** Tenant del contexto: este repositorio solo trabaja con el contexto de un tenant (jamas `system` ni `superadmin`). */
function tenantOf(ctx: TenancyContext): string {
  if (ctx.kind !== "tenant" || !ctx.tenantId) {
    throw new TenancyError("Los reportes solo se usan desde el contexto de un tenant");
  }
  return ctx.tenantId;
}

export function createReportsRepository(sequelize: Sequelize) {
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

    // -----------------------------------------------------------------------------------------------------------------
    // Morosidad
    // -----------------------------------------------------------------------------------------------------------------

    /**
     * Cuotas `issued` o `partial` con vencimiento ANTERIOR a `asOf` (al menos un dia de atraso), de cualquier contrato: la deuda
     * de un contrato rescindido o terminado sigue en mora (D48 O-55). `currency` filtra por la moneda del contrato.
     */
    async listOverdueInstallments(
      ctx: TenancyContext,
      asOf: string,
      currency: ManagementCurrency | null,
    ): Promise<OverdueReportInstallmentRow[]> {
      const rows = await select<
        Omit<OverdueReportInstallmentRow, "lateFeeUnpaid"> & { lateFeeUnpaid: string }
      >(
        ctx,
        `SELECT i."id" AS "installmentId", i."contractId", c."number" AS "contractNumber", c."currency", c."lateFeeDailyBp",
                c."propertyId", pr."address" AS "propertyAddress", c."lesseeId", le."name" AS "lesseeName",
                to_char(i."periodMonth", 'YYYY-MM-DD') AS "periodMonth", to_char(i."dueDate", 'YYYY-MM-DD') AS "dueDate",
                to_char(COALESCE(i."interestFromDate", i."dueDate"), 'YYYY-MM-DD') AS "interestFromDate",
                i."lateFeeUnpaid"::text AS "lateFeeUnpaid"
           FROM "Installment" i
           JOIN "LeaseContract" c ON c."id" = i."contractId" AND c."tenantId" = i."tenantId"
           JOIN "Property" pr ON pr."id" = c."propertyId" AND pr."tenantId" = c."tenantId"
           JOIN "Person" le ON le."id" = c."lesseeId" AND le."tenantId" = c."tenantId"
          WHERE i."tenantId" = $1 AND i."status" IN ('issued', 'partial') AND i."dueDate" < $2::date
            AND ($3::text IS NULL OR c."currency" = $3::text)
          ORDER BY c."number", i."periodMonth", i."id"`,
        [tenantOf(ctx), asOf, currency],
      );
      return rows.map((row) => ({ ...row, lateFeeUnpaid: BigInt(row.lateFeeUnpaid) }));
    },

    /** Lineas de esas cuotas con el capital ya imputado por cobros vigentes (`posted`); mismo criterio que `GET /contracts/:id/debt`. */
    async listDebtLines(
      ctx: TenancyContext,
      installmentIds: readonly string[],
    ): Promise<ReportDebtLineRow[]> {
      if (installmentIds.length === 0) return [];
      const rows = await select<
        Omit<ReportDebtLineRow, "amount" | "paidAmount"> & { amount: string; paidAmount: string }
      >(
        ctx,
        `SELECT l."id", l."installmentId", l."position", l."kind", l."amount"::text AS "amount",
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

    /** Dia del ultimo cobro vigente de cada contrato (los que nunca cobraron no figuran). */
    async listLastPaymentDays(
      ctx: TenancyContext,
      contractIds: readonly string[],
    ): Promise<Map<string, string>> {
      if (contractIds.length === 0) return new Map();
      const rows = await select<{ contractId: string; receivedOn: string }>(
        ctx,
        `SELECT p."contractId", to_char(max(p."receivedOn"), 'YYYY-MM-DD') AS "receivedOn"
           FROM "LeasePayment" p
          WHERE p."tenantId" = $1 AND p."contractId" = ANY($2::uuid[]) AND p."status" = 'posted'
          GROUP BY p."contractId"`,
        [tenantOf(ctx), [...contractIds]],
      );
      return new Map(rows.map((row) => [row.contractId, row.receivedOn]));
    },

    // -----------------------------------------------------------------------------------------------------------------
    // Contratos vigentes
    // -----------------------------------------------------------------------------------------------------------------

    async listActiveContracts(
      ctx: TenancyContext,
      currency: ManagementCurrency | null,
    ): Promise<ActiveContractReportRow[]> {
      const rows = await select<
        Omit<ActiveContractReportRow, "currentRentAmount"> & { currentRentAmount: string }
      >(
        ctx,
        `SELECT c."id" AS "contractId", c."number" AS "contractNumber", c."propertyId", pr."address" AS "propertyAddress",
                c."lesseeId", le."name" AS "lesseeName", to_char(c."startDate", 'YYYY-MM-DD') AS "startDate",
                to_char(c."endDate", 'YYYY-MM-DD') AS "endDate", c."currency", c."currentRentAmount"::text AS "currentRentAmount",
                c."indexType", c."adminFeeBp"
           FROM "LeaseContract" c
           JOIN "Property" pr ON pr."id" = c."propertyId" AND pr."tenantId" = c."tenantId"
           JOIN "Person" le ON le."id" = c."lesseeId" AND le."tenantId" = c."tenantId"
          WHERE c."tenantId" = $1 AND c."status" = 'active' AND ($2::text IS NULL OR c."currency" = $2::text)
          ORDER BY c."number"`,
        [tenantOf(ctx), currency],
      );
      return rows.map((row) => ({ ...row, currentRentAmount: BigInt(row.currentRentAmount) }));
    },

    async listActiveContractOwners(
      ctx: TenancyContext,
      contractIds: readonly string[],
    ): Promise<ActiveContractOwnerReportRow[]> {
      if (contractIds.length === 0) return [];
      return select<ActiveContractOwnerReportRow>(
        ctx,
        `SELECT o."contractId", o."personId", pe."name" AS "personName", o."shareBp"
           FROM "LeaseContractOwner" o
           JOIN "Person" pe ON pe."id" = o."personId" AND pe."tenantId" = o."tenantId"
          WHERE o."tenantId" = $1 AND o."contractId" = ANY($2::uuid[])
          ORDER BY o."contractId", o."shareBp" DESC, pe."name", o."personId"`,
        [tenantOf(ctx), [...contractIds]],
      );
    },

    // -----------------------------------------------------------------------------------------------------------------
    // Libro diario
    // -----------------------------------------------------------------------------------------------------------------

    /**
     * Una tanda de hasta `limit` movimientos del rango `[from, to]`, ordenados por dia, asiento (hora de alta e id) y numero de
     * linea, DESPUES del cursor. Paginacion por clave (el servicio la repite hasta agotarla): la memoria no depende del rango.
     */
    async listLedgerRows(
      ctx: TenancyContext,
      range: { from: string; to: string },
      after: LedgerCursor | null,
      limit: number,
    ): Promise<LedgerExportPage> {
      const rows = await select<LedgerExportRow & { cursorAt: string }>(
        ctx,
        `SELECT to_char(e."occurredOn", 'YYYY-MM-DD') AS "occurredOn", e."transactionId", e."lineNo"::int AS "lineNo", t."kind",
                t."sourceType", t."sourceId", a."code" AS "accountCode",
                CASE WHEN a."personId" IS NOT NULL THEN pe."name"
                     WHEN a."contractId" IS NOT NULL THEN 'Contrato ' || c."number"::text
                     WHEN a."cashAccountId" IS NOT NULL THEN ca."name" END AS "subAccount",
                e."currency", e."direction", e."amount"::text AS "amount", t."reversesTransactionId", t."reasonCode",
                t."createdAt"::text AS "cursorAt"
           FROM "LedgerEntry" e
           JOIN "LedgerTransaction" t ON t."id" = e."transactionId" AND t."tenantId" = e."tenantId"
           JOIN "LedgerAccount" a ON a."id" = e."accountId" AND a."tenantId" = e."tenantId"
           LEFT JOIN "Person" pe ON pe."id" = a."personId" AND pe."tenantId" = a."tenantId"
           LEFT JOIN "LeaseContract" c ON c."id" = a."contractId" AND c."tenantId" = a."tenantId"
           LEFT JOIN "CashAccount" ca ON ca."id" = a."cashAccountId" AND ca."tenantId" = a."tenantId"
          WHERE e."tenantId" = $1 AND e."occurredOn" BETWEEN $2::date AND $3::date
            AND ($4::date IS NULL
                 OR (e."occurredOn", t."createdAt", t."id", e."lineNo") > ($4::date, $5::timestamptz, $6::uuid, $7::int))
          ORDER BY e."occurredOn", t."createdAt", t."id", e."lineNo"
          LIMIT $8::int`,
        [
          tenantOf(ctx),
          range.from,
          range.to,
          after?.occurredOn ?? null,
          after?.createdAt ?? null,
          after?.transactionId ?? null,
          after?.lineNo ?? null,
          limit,
        ],
      );
      const last = rows[rows.length - 1];
      return {
        rows: rows.map((row) => ({
          occurredOn: row.occurredOn,
          transactionId: row.transactionId,
          lineNo: row.lineNo,
          kind: row.kind,
          sourceType: row.sourceType,
          sourceId: row.sourceId,
          accountCode: row.accountCode,
          subAccount: row.subAccount,
          currency: row.currency,
          direction: row.direction,
          amount: row.amount,
          reversesTransactionId: row.reversesTransactionId,
          reasonCode: row.reasonCode,
        })),
        next: last
          ? {
              occurredOn: last.occurredOn,
              createdAt: last.cursorAt,
              transactionId: last.transactionId,
              lineNo: last.lineNo,
            }
          : null,
      };
    },
  };
}

export type ReportsRepository = ReturnType<typeof createReportsRepository>;
