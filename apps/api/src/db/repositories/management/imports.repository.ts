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
// --- GM6-04 ---
import { PropertyModel } from "../../models/property.model.js";
import { databaseErrorInfo } from "../../../shared/errorlog/db-error.js";
// --- fin GM6-04 ---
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

// --- GM6-04 ---
/** Lo que el worker necesita de la importacion para aplicarla (con el bloqueo de la fila tomado). */
export interface ImportJobApplyRow {
  id: string;
  status: ImportStatus;
  skipInvalidRows: boolean;
  confirmedBy: string | null;
  confirmedAt: Date | null;
  summary: ImportSummary;
}

/** Una fila CON su dato personal: solo la lee el worker al aplicar. */
export interface ImportApplyRowRecord {
  id: string;
  sheet: ImportSheet;
  rowNo: number;
  status: ImportRowStatus;
  data: Record<string, unknown> | null;
}

/**
 * `confirmJob`: `confirmed` si paso a confirmada; `duplicate` si otro trabajo con el mismo SHA-256 ya esta confirmado; `not_validated`
 * si ya no estaba `validated`.
 */
export type ConfirmJobResult = "confirmed" | "duplicate" | "not_validated";
// --- fin GM6-04 ---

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

/** Tope de espera del bloqueo de la fila al aplicar (ms): una ejecucion duplicada sale limpia y se reintenta. */
export const IMPORT_LOCK_TIMEOUT_MS = 10_000;

export function createImportsRepository(sequelize: Sequelize) {
  async function select<T extends object>(
    ctx: TenancyContext,
    sql: string,
    bind: unknown[],
  ): Promise<T[]> {
    return sequelize.query<T>(sql, { bind, transaction: ctx.transaction, type: QueryTypes.SELECT });
  }

  return {
    /** Estado del tenant (la «suscripcion» de `validateSubscription` hasta M8): lo que decide si el panel esta abierto. */
    async findTenantStatus(ctx: TenancyContext): Promise<string | null> {
      const rows = await select<{ status: string }>(
        ctx,
        `SELECT "status" FROM "Tenant" WHERE "id" = $1`,
        [tenantOf(ctx)],
      );
      return rows[0]?.status ?? null;
    },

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
    ): Promise<{ id: string; documentType: string; documentNumber: string; usable: boolean }[]> {
      if (documents.length === 0) return [];
      return select(
        ctx,
        `SELECT p."id", p."documentType", p."documentNumber",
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

    // --- GM6-04 ---------------------------------------------------------------------------------------------------------

    /** Otra importacion del tenant (no esta) confirmada, en curso o completada con el MISMO SHA-256 que esta (L20-04, L20-12). */
    async existsOtherBlockingSha(ctx: TenancyContext, jobId: string): Promise<boolean> {
      const rows = await select<{ id: string }>(
        ctx,
        `SELECT o."id" FROM "ImportJob" j
           JOIN "ImportJob" o ON o."tenantId" = j."tenantId" AND o."fileSha256" = j."fileSha256" AND o."id" <> j."id"
          WHERE j."tenantId" = $1 AND j."id" = $2 AND o."status" IN (${sqlList(SHA_BLOCKING_STATUSES)})
          LIMIT 1`,
        [tenantOf(ctx), jobId],
      );
      return rows.length > 0;
    },

    /**
     * `validated -> confirmed` (L20-10..12): fija quien confirma, cuando y si se omiten las filas con error. Una sola sentencia con
     * `status = 'validated'` en el `WHERE`: de dos confirmaciones concurrentes gana una y la otra ve `not_validated`. Si el indice unico
     * del SHA-256 salta (otro trabajo con el mismo archivo se confirmo en el medio) devuelve `duplicate`: la transaccion queda abortada y
     * el llamador debe terminar con el error (el pedido hace rollback).
     */
    async confirmJob(
      ctx: TenancyContext,
      id: string,
      input: { skipInvalidRows: boolean; confirmedBy: string; now: Date },
    ): Promise<ConfirmJobResult> {
      try {
        const rows = await select<{ id: string }>(
          ctx,
          `UPDATE "ImportJob"
              SET "status" = 'confirmed', "skipInvalidRows" = $3, "confirmedBy" = $4, "confirmedAt" = $5, "updatedAt" = $5
            WHERE "tenantId" = $1 AND "id" = $2 AND "status" = 'validated'
            RETURNING "id"`,
          [tenantOf(ctx), id, input.skipInvalidRows, input.confirmedBy, input.now],
        );
        return rows.length > 0 ? "confirmed" : "not_validated";
      } catch (error) {
        if (databaseErrorInfo(error)?.constraint === "ImportJob_fileSha256_key") return "duplicate";
        throw error;
      }
    },

    /**
     * La importacion con su fila BLOQUEADA (`FOR UPDATE`): dos ejecuciones del mismo job se serializan y la segunda ve el estado final.
     * La espera tiene tope (`lock_timeout`, SQLSTATE `55P03`, error transitorio: el job se reintenta con backoff): una ejecucion
     * duplicada nunca retiene una conexion del pool del worker detras de otra mas larga. El tope vale solo para este bloqueo.
     */
    async lockJobForApply(
      ctx: TenancyContext,
      id: string,
      lockTimeoutMs = IMPORT_LOCK_TIMEOUT_MS,
    ): Promise<ImportJobApplyRow | null> {
      const timeout = Math.max(1, Math.floor(lockTimeoutMs));
      await sequelize.query(`SET LOCAL lock_timeout = ${String(timeout)}`, {
        transaction: ctx.transaction,
      });
      const model = await ImportJobModel.findOne({
        where: { id, tenantId: tenantOf(ctx) },
        transaction: ctx.transaction,
        lock: ctx.transaction.LOCK.UPDATE,
      });
      await sequelize.query(`SET LOCAL lock_timeout = 0`, { transaction: ctx.transaction });
      return model
        ? {
            id: model.id,
            status: model.status,
            skipInvalidRows: model.skipInvalidRows,
            confirmedBy: model.confirmedBy,
            confirmedAt: model.confirmedAt,
            summary: model.summary,
          }
        : null;
    },

    /** `confirmed -> running`. `false` si ya no estaba confirmada. */
    async markRunning(ctx: TenancyContext, id: string, now: Date): Promise<boolean> {
      const [count] = await ImportJobModel.update(
        { status: "running", updatedAt: now },
        {
          where: { id, tenantId: tenantOf(ctx), status: "confirmed" },
          transaction: ctx.transaction,
        },
      );
      return count > 0;
    },

    /** `running -> completed` con los conteos finales por hoja. */
    async markCompleted(
      ctx: TenancyContext,
      id: string,
      input: { summary: ImportSummary; now: Date },
    ): Promise<boolean> {
      const [count] = await ImportJobModel.update(
        {
          status: "completed",
          summary: input.summary,
          finishedAt: input.now,
          updatedAt: input.now,
        },
        {
          where: { id, tenantId: tenantOf(ctx), status: "running" },
          transaction: ctx.transaction,
        },
      );
      return count > 0;
    },

    /** `confirmed|running -> failed` con el codigo (sin datos personales). Va en una transaccion APARTE de la que hizo rollback. */
    async markFailed(
      ctx: TenancyContext,
      id: string,
      input: { failureCode: ImportFailureCode; now: Date },
    ): Promise<boolean> {
      const [count] = await ImportJobModel.update(
        {
          status: "failed",
          failureCode: input.failureCode,
          finishedAt: input.now,
          updatedAt: input.now,
        },
        {
          where: { id, tenantId: tenantOf(ctx), status: { [Op.in]: ["confirmed", "running"] } },
          transaction: ctx.transaction,
        },
      );
      return count > 0;
    },

    /** Las filas de la importacion CON su dato, en el orden de aplicacion de las hojas. Solo las lee el worker. */
    async readRowsForApply(ctx: TenancyContext, jobId: string): Promise<ImportApplyRowRecord[]> {
      const models = await ImportRowModel.findAll({
        where: { tenantId: tenantOf(ctx), jobId },
        attributes: ["id", "sheet", "rowNo", "status", "data"],
        order: [
          [SHEET_ORDER, "ASC"],
          ["rowNo", "ASC"],
        ],
        transaction: ctx.transaction,
      });
      return models.map((m) => ({
        id: m.id,
        sheet: m.sheet,
        rowNo: m.rowNo,
        status: m.status,
        data: m.data,
      }));
    },

    /** `valid -> applied` de varias filas, con la entidad que cada una creo (o ninguna). */
    async markRowsApplied(
      ctx: TenancyContext,
      jobId: string,
      items: readonly {
        id: string;
        entityType: ImportCreatedEntityType | null;
        entityId: string | null;
      }[],
      now: Date,
    ): Promise<number> {
      if (items.length === 0) return 0;
      const rows = await select<{ id: string }>(
        ctx,
        `UPDATE "ImportRow" r
            SET "status" = 'applied', "createdEntityType" = t."entityType", "createdEntityId" = t."entityId", "updatedAt" = $3
           FROM unnest($4::uuid[], $5::text[], $6::uuid[]) AS t("id", "entityType", "entityId")
          WHERE r."tenantId" = $1 AND r."jobId" = $2 AND r."id" = t."id" AND r."status" = 'valid'
          RETURNING r."id"`,
        [
          tenantOf(ctx),
          jobId,
          now,
          items.map((i) => i.id),
          items.map((i) => i.entityType),
          items.map((i) => i.entityId),
        ],
      );
      return rows.length;
    },

    /** `error -> skipped` de todas las filas con error de la importacion (se confirmo omitiendolas). */
    async markErrorRowsSkipped(ctx: TenancyContext, jobId: string, now: Date): Promise<number> {
      const rows = await select<{ id: string }>(
        ctx,
        `UPDATE "ImportRow" SET "status" = 'skipped', "updatedAt" = $3
          WHERE "tenantId" = $1 AND "jobId" = $2 AND "status" = 'error' RETURNING "id"`,
        [tenantOf(ctx), jobId, now],
      );
      return rows.length;
    },

    /** Inmueble minimo (tipo y direccion; la localidad y el resto se completan despues). La RLS y el guard del ORM lo ligan al tenant. */
    async insertMinimalProperty(
      ctx: TenancyContext,
      input: { propertyTypeId: string; address: string },
    ): Promise<string> {
      const created = await PropertyModel.create(
        { tenantId: tenantOf(ctx), propertyTypeId: input.propertyTypeId, address: input.address },
        { transaction: ctx.transaction },
      );
      return created.id;
    },

    /**
     * Despues de `PeopleRepository.replaceOwners` (que hace `SET CONSTRAINTS ALL IMMEDIATE` para validar los titulares en el acto): vuelve
     * a diferir los disparadores de la base hasta el commit. Sin esto, el balance del libro (diferido) se evaluaria sentencia a sentencia
     * y el asiento fallaria entre el encabezado y sus movimientos.
     */
    async deferConstraints(ctx: TenancyContext): Promise<void> {
      await sequelize.query(`SET CONSTRAINTS ALL DEFERRED`, { transaction: ctx.transaction });
    },
    // --- fin GM6-04 -----------------------------------------------------------------------------------------------------

    /**
     * Vacia el dato personal de las filas de las importaciones (queda `NULL`; la fila y sus errores se conservan). Devuelve cuantas filas
     * vacio (GM6-04: el barrido las suma a su resumen).
     */
    async clearRowData(ctx: TenancyContext, jobIds: readonly string[], now: Date): Promise<number> {
      if (jobIds.length === 0) return 0;
      const [cleared] = await ImportRowModel.update(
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
      return cleared;
    },
  };
}

export type ImportsRepository = ReturnType<typeof createImportsRepository>;
