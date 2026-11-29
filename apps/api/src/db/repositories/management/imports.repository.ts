import {
  IMPORT_SHEETS,
  type ImportCreatedEntityType,
  type ImportFailureCode,
  type ImportFormat,
  type ImportRowStatus,
  type ImportSheet,
  type ImportStatus,
  type ImportSummary,
} from "@smartprop/shared";
import { Op, QueryTypes, Sequelize } from "sequelize";
import { ImportJobModel } from "../../models/import-job.model.js";
import { ImportRowModel, type ImportRowErrorEntry } from "../../models/import-row.model.js";
import { sqlList } from "../../sql.js";
import { TenancyError, type TenancyContext } from "../../../shared/tenancy/index.js";

/**
 * Acceso a la importacion de gestion (D47, GM6-03; modelo-datos §8.3.8, L20). Todo corre en la transaccion del contexto que recibe (la
 * del request o la del job de UN tenant) y lleva el `tenantId` del contexto en cada `where` (guard del ORM), ademas de RLS. SQL crudo
 * solo para las busquedas de lo que ya existe (personas, cajas, tipos de inmueble, zona horaria), con parametros. `ImportRow.data`
 * lleva datos personales: las lecturas de filas NUNCA lo traen (lo lee solo el worker al aplicar, GM6-04); lo unico que se hace con
 * el es escribirlo al subir y vaciarlo al cancelar o vencer.
 */

export interface ImportJobRow {
  id: string;
  status: ImportStatus;
  fileFormat: ImportFormat;
  sizeBytes: number;
  rowsTotal: number;
  rowsError: number;
  skipInvalidRows: boolean;
  summary: ImportSummary;
  failureCode: ImportFailureCode | null;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

/** Una fila SIN su dato personal. */
export interface ImportRowRecord {
  id: string;
  sheet: ImportSheet;
  rowNo: number;
  status: ImportRowStatus;
  errors: ImportRowErrorEntry[];
  createdEntityType: ImportCreatedEntityType | null;
  createdEntityId: string | null;
}

export interface NewImportJob {
  fileFormat: ImportFormat;
  sizeBytes: number;
  fileSha256: string;
  rowsTotal: number;
  rowsError: number;
  summary: ImportSummary;
  expiresAt: Date;
  createdBy: string;
  now: Date;
}

export interface NewImportRow {
  sheet: ImportSheet;
  rowNo: number;
  status: "valid" | "error";
  data: Record<string, unknown> | null;
  errors: ImportRowErrorEntry[];
}

export interface ImportRowFilter {
  status?: ImportRowStatus;
  sheet?: ImportSheet;
  limit: number;
  offset: number;
}

/** Estados en que un mismo archivo (SHA-256) cuenta como ya importado (el indice unico parcial de la base). */
const SHA_BLOCKING_STATUSES = ["confirmed", "running", "completed"] as const;

/** Filas que se insertan por consulta: una fila de planilla pesa pocos cientos de bytes. */
const INSERT_CHUNK = 500;

const ROW_ATTRIBUTES = [
  "id",
  "sheet",
  "rowNo",
  "status",
  "errors",
  "createdEntityType",
  "createdEntityId",
] as const;

function tenantOf(ctx: TenancyContext): string {
  if (ctx.kind !== "tenant" || !ctx.tenantId) {
    throw new TenancyError("La importacion solo se usa desde el contexto de un tenant");
  }
  return ctx.tenantId;
}

function toJobRow(model: ImportJobModel): ImportJobRow {
  return {
    id: model.id,
    status: model.status,
    fileFormat: model.fileFormat,
    sizeBytes: model.sizeBytes,
    rowsTotal: model.rowsTotal,
    rowsError: model.rowsError,
    skipInvalidRows: model.skipInvalidRows,
    summary: model.summary,
    failureCode: model.failureCode,
    expiresAt: model.expiresAt,
    createdAt: model.createdAt,
    updatedAt: model.updatedAt,
  };
}

function toRowRecord(model: ImportRowModel): ImportRowRecord {
  return {
    id: model.id,
    sheet: model.sheet,
    rowNo: model.rowNo,
    status: model.status,
    errors: model.errors,
    createdEntityType: model.createdEntityType,
    createdEntityId: model.createdEntityId,
  };
}

/** Orden de aplicacion de las hojas (no el alfabetico del texto). */
const SHEET_ORDER = Sequelize.literal(
  `array_position(ARRAY[${sqlList(IMPORT_SHEETS)}]::text[], "sheet")`,
);

export function createImportsRepository(sequelize: Sequelize) {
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

    /** Personas del tenant por `(tipo, documento)`; `usable` es falso si estan archivadas o anonimizadas. */
    async findPeopleByDocuments(
      ctx: TenancyContext,
      documents: readonly { documentType: string; documentNumber: string }[],
    ): Promise<{ documentType: string; documentNumber: string; usable: boolean }[]> {
      if (documents.length === 0) return [];
      return select(
        ctx,
        `SELECT p."documentType", p."documentNumber",
                (p."archivedAt" IS NULL AND p."anonymizedAt" IS NULL) AS "usable"
           FROM "Person" p
           JOIN unnest($2::text[], $3::text[]) AS k("t", "n")
             ON p."documentType" = k."t" AND p."documentNumber" = k."n"
          WHERE p."tenantId" = $1`,
        [
          tenantOf(ctx),
          documents.map((d) => d.documentType),
          documents.map((d) => d.documentNumber),
        ],
      );
    },

    /** Catalogo global de tipos de inmueble. */
    async listPropertyTypes(
      ctx: TenancyContext,
    ): Promise<{ id: string; slug: string; name: string }[]> {
      tenantOf(ctx);
      return select(ctx, `SELECT "id", "slug", "name" FROM "PropertyType"`, []);
    },

    /** Nombres de las cajas ACTIVAS del tenant (recortados y en minusculas). */
    async listActiveCashNames(ctx: TenancyContext, names: readonly string[]): Promise<string[]> {
      if (names.length === 0) return [];
      const rows = await select<{ name: string }>(
        ctx,
        `SELECT lower(btrim("name")) AS "name" FROM "CashAccount"
          WHERE "tenantId" = $1 AND "isActive" AND lower(btrim("name")) = ANY($2::text[])`,
        [tenantOf(ctx), [...names]],
      );
      return rows.map((r) => r.name);
    },

    /** Una importacion del tenant ya confirmada, en curso o completada con el mismo SHA-256 (L20-04). */
    async existsBlockingSha(ctx: TenancyContext, fileSha256: string): Promise<boolean> {
      const found = await ImportJobModel.findOne({
        where: {
          tenantId: tenantOf(ctx),
          fileSha256,
          status: { [Op.in]: [...SHA_BLOCKING_STATUSES] },
        },
        attributes: ["id"],
        transaction: ctx.transaction,
      });
      return found !== null;
    },

    async insertJob(ctx: TenancyContext, input: NewImportJob): Promise<ImportJobRow> {
      const created = await ImportJobModel.create(
        {
          tenantId: tenantOf(ctx),
          status: "validated",
          fileFormat: input.fileFormat,
          sizeBytes: input.sizeBytes,
          fileSha256: input.fileSha256,
          rowsTotal: input.rowsTotal,
          rowsError: input.rowsError,
          summary: input.summary,
          expiresAt: input.expiresAt,
          createdBy: input.createdBy,
          createdAt: input.now,
          updatedAt: input.now,
        },
        { transaction: ctx.transaction },
      );
      return toJobRow(created);
    },

    async insertRows(
      ctx: TenancyContext,
      jobId: string,
      rows: readonly NewImportRow[],
      now: Date,
    ): Promise<void> {
      const tenantId = tenantOf(ctx);
      for (let at = 0; at < rows.length; at += INSERT_CHUNK) {
        await ImportRowModel.bulkCreate(
          rows.slice(at, at + INSERT_CHUNK).map((row) => ({
            tenantId,
            jobId,
            sheet: row.sheet,
            rowNo: row.rowNo,
            status: row.status,
            data: row.data,
            errors: row.errors,
            createdAt: now,
            updatedAt: now,
          })),
          { transaction: ctx.transaction, returning: false },
        );
      }
    },

    async findJob(
      ctx: TenancyContext,
      id: string,
      options: { lock?: boolean } = {},
    ): Promise<ImportJobRow | null> {
      const model = await ImportJobModel.findOne({
        where: { id, tenantId: tenantOf(ctx) },
        transaction: ctx.transaction,
        ...(options.lock ? { lock: ctx.transaction.LOCK.UPDATE } : {}),
      });
      return model ? toJobRow(model) : null;
    },

    /** Filas de una importacion SIN su dato, en el orden de aplicacion de las hojas. */
    async listRows(
      ctx: TenancyContext,
      jobId: string,
      filter: ImportRowFilter,
    ): Promise<{ rows: ImportRowRecord[]; total: number }> {
      const where = {
        tenantId: tenantOf(ctx),
        jobId,
        ...(filter.status ? { status: filter.status } : {}),
        ...(filter.sheet ? { sheet: filter.sheet } : {}),
      };
      const total = await ImportRowModel.count({ where, transaction: ctx.transaction });
      const models = await ImportRowModel.findAll({
        where,
        attributes: [...ROW_ATTRIBUTES],
        order: [
          [SHEET_ORDER, "ASC"],
          ["rowNo", "ASC"],
        ],
        limit: filter.limit,
        offset: filter.offset,
        transaction: ctx.transaction,
      });
      return { rows: models.map(toRowRecord), total };
    },

    /** `validated -> cancelled|expired`. `false` si ya no estaba `validated` (otro pedido la movio). */
    async finishUnconfirmed(
      ctx: TenancyContext,
      id: string,
      status: "cancelled" | "expired",
      now: Date,
    ): Promise<boolean> {
      const [count] = await ImportJobModel.update(
        { status, finishedAt: now, updatedAt: now },
        {
          where: { id, tenantId: tenantOf(ctx), status: "validated" },
          transaction: ctx.transaction,
        },
      );
      return count > 0;
    },

    /** Vence las importaciones `validated` cuyo plazo paso. Devuelve los ids vencidos. */
    async expireDue(ctx: TenancyContext, now: Date): Promise<string[]> {
      const [, updated] = await ImportJobModel.update(
        { status: "expired", finishedAt: now, updatedAt: now },
        {
          where: {
            tenantId: tenantOf(ctx),
            status: "validated",
            expiresAt: { [Op.lte]: now },
          },
          returning: ["id"],
          transaction: ctx.transaction,
        },
      );
      return updated.map((job) => job.id);
    },

    /** Vacia el dato personal de las filas de las importaciones (queda `NULL`; la fila y sus errores se conservan). */
    async clearRowData(ctx: TenancyContext, jobIds: readonly string[], now: Date): Promise<void> {
      if (jobIds.length === 0) return;
      await ImportRowModel.update(
        { data: null, updatedAt: now },
        {
          where: {
            tenantId: tenantOf(ctx),
            jobId: { [Op.in]: [...jobIds] },
            data: { [Op.not]: null },
          },
          transaction: ctx.transaction,
        },
      );
    },
  };
}

export type ImportsRepository = ReturnType<typeof createImportsRepository>;
