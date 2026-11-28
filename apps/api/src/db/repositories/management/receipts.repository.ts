import type {
  InstallmentLineKind,
  ManagementCurrency,
  PaymentAllocationKind,
  PaymentMethod,
} from "@smartprop/shared";
import { QueryTypes, type Sequelize } from "sequelize";
import { TenancyError, type TenancyContext } from "../../../shared/tenancy/index.js";

/**
 * Acceso SQL de los recibos (D47, GM4-05; modelo-datos §8.3.6). SQL crudo permitido solo aca. Todo corre en la transaccion del
 * contexto que recibe (la del request: este repositorio NUNCA abre ni cierra una) y lleva `tenantId = $1` explicito con el del
 * contexto, ademas de RLS. Nada del usuario se interpola. Los dias salen como `YYYY-MM-DD` (`to_char`) y los montos como entero
 * (`bigint::text` -> `Number`; la gestion los acota a `MAX_MANAGEMENT_AMOUNT`, que cabe en un entero seguro).
 *
 * NO lee `PaymentOwnerShare` ni honorarios: el recibo es para el inquilino (D48 O-46).
 */

export interface ReceiptAllocationRow {
  id: string;
  installmentId: string;
  periodMonth: string;
  installmentLineId: string | null;
  lineKind: InstallmentLineKind | null;
  kind: PaymentAllocationKind;
  amount: number;
}

export interface ReceiptRow {
  id: string;
  paymentId: string;
  pointOfSale: number;
  number: number;
  issuedOn: string;
  voidedAt: Date | null;
  documentId: string | null;
  createdAt: Date;
  contractNumber: number;
  propertyId: string;
  propertyAddress: string;
  lesseeId: string;
  lesseeName: string;
  currency: ManagementCurrency;
  amount: number;
  principalAmount: number;
  lateFeeAmount: number;
  receivedOn: string;
  method: PaymentMethod;
  reference: string | null;
}

export interface ReceiptTenantRow {
  /** `legalName` y, si no esta cargada, el slug. */
  agencyName: string;
  agencyCuit: string | null;
  timezone: string;
}

/** Documento `available` del recibo (el PDF guardado). `storageKey` nunca sale de la API. */
export interface ReceiptDocumentRow {
  id: string;
  storageKey: string;
  mimeType: string;
}

type RawReceiptRow = Omit<
  ReceiptRow,
  "amount" | "principalAmount" | "lateFeeAmount" | "number" | "pointOfSale" | "contractNumber"
> & {
  amount: string;
  principalAmount: string;
  lateFeeAmount: string;
  number: number | string;
  pointOfSale: number | string;
  contractNumber: number | string;
};

type RawAllocationRow = Omit<ReceiptAllocationRow, "amount"> & { amount: string };

const RECEIPT_SELECT = `SELECT r."id", r."paymentId", r."pointOfSale", r."number", to_char(r."issuedOn", 'YYYY-MM-DD') AS "issuedOn",
  r."voidedAt", r."documentId", r."createdAt",
  c."number" AS "contractNumber", p."id" AS "propertyId", p."address" AS "propertyAddress",
  l."id" AS "lesseeId", l."name" AS "lesseeName", c."currency",
  lp."amount"::text AS "amount", lp."principalAmount"::text AS "principalAmount", lp."lateFeeAmount"::text AS "lateFeeAmount",
  to_char(lp."receivedOn", 'YYYY-MM-DD') AS "receivedOn", lp."method", lp."reference"
  FROM "Receipt" r
  JOIN "LeasePayment" lp ON lp."id" = r."paymentId" AND lp."tenantId" = r."tenantId"
  JOIN "LeaseContract" c ON c."id" = lp."contractId" AND c."tenantId" = lp."tenantId"
  JOIN "Property" p ON p."id" = c."propertyId" AND p."tenantId" = c."tenantId"
  JOIN "Person" l ON l."id" = c."lesseeId" AND l."tenantId" = c."tenantId"`;

function toReceiptRow(raw: RawReceiptRow): ReceiptRow {
  return {
    ...raw,
    number: Number(raw.number),
    pointOfSale: Number(raw.pointOfSale),
    contractNumber: Number(raw.contractNumber),
    amount: Number(raw.amount),
    principalAmount: Number(raw.principalAmount),
    lateFeeAmount: Number(raw.lateFeeAmount),
  };
}

/** Tenant del contexto: este repositorio solo trabaja con el contexto de un tenant (jamas `system` ni `superadmin`). */
function tenantOf(ctx: TenancyContext): string {
  if (ctx.kind !== "tenant" || !ctx.tenantId) {
    throw new TenancyError("Los recibos solo se usan desde el contexto de un tenant");
  }
  return ctx.tenantId;
}

export function createReceiptsRepository(sequelize: Sequelize) {
  async function select<T extends object>(
    ctx: TenancyContext,
    sql: string,
    bind: unknown[],
  ): Promise<T[]> {
    return sequelize.query<T>(sql, { bind, transaction: ctx.transaction, type: QueryTypes.SELECT });
  }

  return {
    /**
     * Recibo del cobro `paymentId`. `null` si el cobro no existe en el tenant (o no tiene recibo: no deberia pasar, el cobro y su
     * recibo nacen en la misma transaccion).
     */
    async findByPaymentId(ctx: TenancyContext, paymentId: string): Promise<ReceiptRow | null> {
      const rows = await select<RawReceiptRow>(
        ctx,
        `${RECEIPT_SELECT} WHERE r."tenantId" = $1 AND r."paymentId" = $2`,
        [tenantOf(ctx), paymentId],
      );
      return rows[0] ? toReceiptRow(rows[0]) : null;
    },

    /**
     * Recibo por id. Con `lock`: `FOR UPDATE OF r` serializa dos pedidos simultaneos del PDF del mismo recibo (el segundo espera y
     * encuentra el documento ya guardado) y una anulacion que corre en paralelo.
     */
    async findById(
      ctx: TenancyContext,
      id: string,
      options: { lock?: boolean } = {},
    ): Promise<ReceiptRow | null> {
      const rows = await select<RawReceiptRow>(
        ctx,
        `${RECEIPT_SELECT} WHERE r."tenantId" = $1 AND r."id" = $2${options.lock ? ` FOR UPDATE OF r` : ""}`,
        [tenantOf(ctx), id],
      );
      return rows[0] ? toReceiptRow(rows[0]) : null;
    },

    /** Imputaciones del cobro, en orden: por periodo, lineas por posicion y los punitorios al final de su periodo. */
    async listAllocations(ctx: TenancyContext, paymentId: string): Promise<ReceiptAllocationRow[]> {
      const rows = await select<RawAllocationRow>(
        ctx,
        `SELECT a."id", a."installmentId", to_char(i."periodMonth", 'YYYY-MM-DD') AS "periodMonth", a."installmentLineId",
                il."kind" AS "lineKind", a."kind", a."amount"::text AS "amount"
           FROM "PaymentAllocation" a
           JOIN "Installment" i ON i."id" = a."installmentId" AND i."tenantId" = a."tenantId"
           LEFT JOIN "InstallmentLine" il ON il."id" = a."installmentLineId" AND il."tenantId" = a."tenantId"
          WHERE a."tenantId" = $1 AND a."paymentId" = $2
          ORDER BY i."periodMonth", il."position" NULLS LAST, a."createdAt", a."id"`,
        [tenantOf(ctx), paymentId],
      );
      return rows.map((row) => ({ ...row, amount: Number(row.amount) }));
    },

    /** Nombre, CUIT y zona horaria de la inmobiliaria (la fila del tenant del contexto). */
    async findTenant(ctx: TenancyContext): Promise<ReceiptTenantRow | null> {
      const rows = await select<ReceiptTenantRow>(
        ctx,
        `SELECT COALESCE("legalName", "slug") AS "agencyName", "cuit" AS "agencyCuit", "timezone" FROM "Tenant" WHERE "id" = $1`,
        [tenantOf(ctx)],
      );
      return rows[0] ?? null;
    },

    /** `ManagementSettings.agentsCanCollect` (sin fila: el valor por defecto, `false`). */
    async agentsCanCollect(ctx: TenancyContext): Promise<boolean> {
      const rows = await select<{ agentsCanCollect: boolean }>(
        ctx,
        `SELECT "agentsCanCollect" FROM "ManagementSettings" WHERE "tenantId" = $1`,
        [tenantOf(ctx)],
      );
      return rows[0]?.agentsCanCollect ?? false;
    },

    /** El PDF disponible mas reciente de un recibo con ese nombre (el nombre distingue la version vigente de la anulada). */
    async findAvailableDocument(
      ctx: TenancyContext,
      receiptId: string,
      fileName: string,
    ): Promise<ReceiptDocumentRow | null> {
      const rows = await select<ReceiptDocumentRow>(
        ctx,
        `SELECT "id", "storageKey", "mimeType" FROM "Document"
          WHERE "tenantId" = $1 AND "ownerType" = 'receipt' AND "ownerId" = $2 AND "kind" = 'receipt'
            AND "fileName" = $3 AND "status" = 'available'
          ORDER BY "createdAt" DESC, "id" LIMIT 1`,
        [tenantOf(ctx), receiptId, fileName],
      );
      return rows[0] ?? null;
    },

    /**
     * Fija el documento del recibo. Solo pasa de nulo a un valor (lo impone tambien la migracion 066): `false` si ya tenia uno.
     */
    async setDocumentIfEmpty(
      ctx: TenancyContext,
      receiptId: string,
      documentId: string,
    ): Promise<boolean> {
      const [rows] = (await sequelize.query(
        `UPDATE "Receipt" SET "documentId" = $3, "updatedAt" = now()
          WHERE "tenantId" = $1 AND "id" = $2 AND "documentId" IS NULL RETURNING "id"`,
        { bind: [tenantOf(ctx), receiptId, documentId], transaction: ctx.transaction },
      )) as [unknown[], unknown];
      return rows.length > 0;
    },
  };
}

export type ReceiptsRepository = ReturnType<typeof createReceiptsRepository>;
