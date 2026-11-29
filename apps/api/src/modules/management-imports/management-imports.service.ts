import { createHash } from "node:crypto";
import {
  IMPORT_EXPIRES_AFTER_DAYS,
  IMPORT_PREVIEW_ERROR_SAMPLE_SIZE,
  ImportPreviewDtoSchema,
  // --- GM6-04 ---
  type ImportConfirm,
  // --- fin GM6-04 ---
  type ImportJobDto,
  type ImportPreviewDto,
  type ImportRowDto,
  type ImportRowListQuery,
  type Paginated,
} from "@smartprop/shared";
import type {
  ImportJobRow,
  ImportsRepository,
} from "../../db/repositories/management/imports.repository.js";
import { localDay, type Clock } from "../../shared/clock/index.js";
import { notFound } from "../../shared/http/errors.js";
import type { TenancyContext } from "../../shared/tenancy/index.js";
// --- GM6-04 ---
import { enqueue } from "../../shared/outbox/index.js";
// --- fin GM6-04 ---
import { MANAGEMENT_AUDIT_ACTIONS, writeManagementAudit } from "../management/management.audit.js";
import {
  ImportFileError,
  importDuplicateFile,
  // --- GM6-04 ---
  importExpired,
  importHasErrors,
  // --- fin GM6-04 ---
  importInvalidTransition,
  toImportHttpError,
} from "./management-imports.errors.js";
import { parseImportFileOffThread } from "./management-imports.parse-runner.js";
import {
  computeImportOpening,
  summarizeRows,
  toImportJobDto,
  toImportRowDto,
} from "./management-imports.preview.js";
import {
  cashNameKey,
  collectCashNames,
  collectPersonKeys,
  crossValidateRows,
  personKey,
  propertyTypeKey,
  validateRowsLocal,
  type ExistingLookups,
} from "./management-imports.validate.js";

/** Quien actua: sale de la sesion (nunca del body). */
export interface ImportActor {
  userId: string;
}

export interface ManagementImportsService {
  /**
   * `POST /imports` (L20-A..G): lee el archivo en memoria (CSV o `.xlsx` sin formulas), valida cada fila y guarda la importacion
   * `validated` con sus filas (`valid` o `error`). El archivo NO se guarda. 413, 422 o 409 sin escribir nada.
   */
  upload(ctx: TenancyContext, actor: ImportActor, file: Uint8Array): Promise<ImportPreviewDto>;
  /** `GET /imports/:id`. Una de otro tenant: 404. Si ya vencio sin confirmarse, la vence y la devuelve `expired`. */
  get(ctx: TenancyContext, id: string): Promise<ImportJobDto>;
  /** `GET /imports/:id/rows`: filas SIN su dato, con sus errores (campo + codigo + texto fijo). */
  listRows(
    ctx: TenancyContext,
    id: string,
    query: ImportRowListQuery,
  ): Promise<Paginated<ImportRowDto>>;
  /** `POST /imports/:id/cancel` (L20-17): `validated -> cancelled` y vacia el dato de las filas al instante. Otro estado: 409. */
  cancel(ctx: TenancyContext, actor: ImportActor, id: string): Promise<ImportJobDto>;
  // --- GM6-04 ---
  /**
   * `POST /imports/:id/confirm` (L20-10..12): `validated -> confirmed` y el `OutboxJob` `management_import` (solo el id del trabajo) en
   * la MISMA transaccion; lo aplica el worker, todo o nada. Con filas con error y sin `skipInvalidRows`: 409 `IMPORT_HAS_ERRORS`; vencida:
   * 409 `IMPORT_EXPIRED`; ya confirmada, en curso o completada, o con el mismo archivo ya confirmado en otro trabajo: 409
   * `IMPORT_DUPLICATE_FILE`; cancelada o fallida: 409 `INVALID_TRANSITION`. Dos confirmaciones del mismo trabajo se serializan por el
   * bloqueo de la fila: una sola encola, la otra ve el estado nuevo. Otro tenant: 404.
   */
  confirm(
    ctx: TenancyContext,
    actor: ImportActor,
    id: string,
    input: ImportConfirm,
  ): Promise<ImportJobDto>;
  // --- fin GM6-04 ---
  /**
   * Vencimiento (L20-17, O-73): las importaciones `validated` del tenant del contexto cuyo plazo (7 dias) paso pasan a `expired` y su
   * dato personal se vacia en la misma transaccion (`dataCleared` = filas vaciadas). Lo ejecuta el barrido `management-sweep` (GM6-05,
   * unificado en GM6-04: UNA sola logica de vencimiento), una transaccion por tenant.
   * Idempotente: sin importaciones vencidas no hace nada.
   */
  expireDue(ctx: TenancyContext): Promise<{ expired: number; dataCleared: number }>;
}

export interface ManagementImportsServiceDeps {
  repository: ImportsRepository;
  /** Reloj inyectado: el vencimiento y el dia local de «hoy» salen de aca. */
  clock: Clock;
}

const DAY_MS = 86_400_000;

const paginate = <T>(items: T[], total: number, page: number, pageSize: number): Paginated<T> => ({
  items,
  page,
  pageSize,
  total,
  totalPages: Math.ceil(total / pageSize),
});

export function createManagementImportsService(
  deps: ManagementImportsServiceDeps,
): ManagementImportsService {
  const { repository, clock } = deps;

  /** Si la importacion sin confirmar ya paso su plazo, la vence (y vacia sus datos) y devuelve la version vigente. */
  async function settleExpiry(ctx: TenancyContext, job: ImportJobRow): Promise<ImportJobRow> {
    const now = clock.now();
    if (job.status !== "validated" || job.expiresAt.getTime() > now.getTime()) return job;
    if (await repository.finishUnconfirmed(ctx, job.id, "expired", now)) {
      await repository.clearRowData(ctx, [job.id], now);
    }
    return (await repository.findJob(ctx, job.id)) ?? job;
  }

  async function loadLookups(
    ctx: TenancyContext,
    local: ReturnType<typeof validateRowsLocal>,
  ): Promise<ExistingLookups> {
    const timezone = await repository.findTimezone(ctx);
    if (timezone === null) throw notFound();
    const documents = [...collectPersonKeys(local)].map((key) => {
      const at = key.indexOf(":");
      return { documentType: key.slice(0, at), documentNumber: key.slice(at + 1) };
    });
    const [people, types, cashNames] = await Promise.all([
      repository.findPeopleByDocuments(ctx, documents),
      repository.listPropertyTypes(ctx),
      repository.listActiveCashNames(ctx, collectCashNames(local)),
    ]);
    return {
      today: localDay(clock.now(), timezone),
      people: new Map(
        people.map((p) => [personKey(p.documentType, p.documentNumber), { usable: p.usable }]),
      ),
      propertyTypes: new Set(
        types.flatMap((t) => [
          propertyTypeKey(t.slug),
          propertyTypeKey(t.name),
          propertyTypeKey(t.id),
        ]),
      ),
      cashNames: new Set(cashNames.map(cashNameKey)),
    };
  }

  return {
    async upload(ctx, actor, file) {
      const sha256 = createHash("sha256").update(file).digest("hex");
      if (await repository.existsBlockingSha(ctx, sha256)) throw importDuplicateFile();

      let parsed: Awaited<ReturnType<typeof parseImportFileOffThread>>;
      try {
        parsed = await parseImportFileOffThread(file);
      } catch (error) {
        throw error instanceof ImportFileError ? toImportHttpError(error) : error;
      }

      const local = validateRowsLocal(parsed.sheets);
      const validated = crossValidateRows(local, await loadLookups(ctx, local));
      const rowsError = validated.filter((row) => row.status === "error").length;

      const now = clock.now();
      const job = await repository.insertJob(ctx, {
        fileFormat: parsed.format,
        sizeBytes: file.length,
        fileSha256: sha256,
        rowsTotal: validated.length,
        rowsError,
        summary: summarizeRows(validated),
        expiresAt: new Date(now.getTime() + IMPORT_EXPIRES_AFTER_DAYS * DAY_MS),
        createdBy: actor.userId,
        now,
      });
      await repository.insertRows(
        ctx,
        job.id,
        validated.map((row) => ({
          sheet: row.sheet,
          rowNo: row.rowNo,
          status: row.status,
          data: row.data,
          errors: row.errors,
        })),
        now,
      );
      await writeManagementAudit({
        action: MANAGEMENT_AUDIT_ACTIONS.importUploaded,
        userId: actor.userId,
        entity: "ImportJob",
        entityId: job.id,
        after: {
          fileFormat: parsed.format,
          sizeBytes: file.length,
          rowsTotal: validated.length,
          rowsError,
        },
      });

      const sample = await repository.listRows(ctx, job.id, {
        status: "error",
        limit: IMPORT_PREVIEW_ERROR_SAMPLE_SIZE,
        offset: 0,
      });
      return ImportPreviewDtoSchema.parse({
        job: toImportJobDto(job),
        errorSample: sample.rows.map(toImportRowDto),
        opening: computeImportOpening(validated),
      });
    },

    async get(ctx, id) {
      const job = await repository.findJob(ctx, id);
      if (!job) throw notFound();
      return toImportJobDto(await settleExpiry(ctx, job));
    },

    async listRows(ctx, id, query) {
      const job = await repository.findJob(ctx, id);
      if (!job) throw notFound();
      await settleExpiry(ctx, job);
      const { rows, total } = await repository.listRows(ctx, id, {
        status: query.status,
        sheet: query.sheet,
        limit: query.pageSize,
        offset: (query.page - 1) * query.pageSize,
      });
      return paginate(rows.map(toImportRowDto), total, query.page, query.pageSize);
    },

    async cancel(ctx, actor, id) {
      const found = await repository.findJob(ctx, id, { lock: true });
      if (!found) throw notFound();
      const job = await settleExpiry(ctx, found);
      if (job.status !== "validated") throw importInvalidTransition();
      const now = clock.now();
      if (!(await repository.finishUnconfirmed(ctx, id, "cancelled", now))) {
        throw importInvalidTransition();
      }
      await repository.clearRowData(ctx, [id], now);
      await writeManagementAudit({
        action: MANAGEMENT_AUDIT_ACTIONS.importCancelled,
        userId: actor.userId,
        entity: "ImportJob",
        entityId: id,
        before: { status: "validated" },
        after: { status: "cancelled", rowsTotal: job.rowsTotal, rowsError: job.rowsError },
      });
      const updated = await repository.findJob(ctx, id);
      if (!updated) throw notFound();
      return toImportJobDto(updated);
    },

    // --- GM6-04 ---
    async confirm(ctx, actor, id, input) {
      const found = await repository.findJob(ctx, id, { lock: true });
      if (!found) throw notFound();
      const job = await settleExpiry(ctx, found);
      if (job.status === "expired") throw importExpired();
      if (job.status === "confirmed" || job.status === "running" || job.status === "completed") {
        throw importDuplicateFile();
      }
      if (job.status !== "validated") throw importInvalidTransition();
      if (job.rowsError > 0 && !input.skipInvalidRows) throw importHasErrors();
      if (await repository.existsOtherBlockingSha(ctx, id)) throw importDuplicateFile();

      const now = clock.now();
      const result = await repository.confirmJob(ctx, id, {
        skipInvalidRows: input.skipInvalidRows,
        confirmedBy: actor.userId,
        now,
      });
      if (result === "duplicate") throw importDuplicateFile();
      if (result === "not_validated") throw importInvalidTransition();

      // El efecto va por outbox, en esta misma transaccion: confirmada y encolada, o ninguna. Solo el id del trabajo (SEC-30).
      await enqueue(
        {
          type: "management_import",
          idempotencyKey: `management-import:${id}`,
          payload: { importJobId: id },
        },
        clock,
      );
      await writeManagementAudit({
        action: MANAGEMENT_AUDIT_ACTIONS.importConfirmed,
        userId: actor.userId,
        entity: "ImportJob",
        entityId: id,
        before: { status: "validated" },
        after: {
          status: "confirmed",
          rowsTotal: job.rowsTotal,
          rowsError: job.rowsError,
          skipInvalidRows: input.skipInvalidRows,
        },
      });
      const updated = await repository.findJob(ctx, id);
      if (!updated) throw notFound();
      return toImportJobDto(updated);
    },
    // --- fin GM6-04 ---

    async expireDue(ctx) {
      const now = clock.now();
      const ids = await repository.expireDue(ctx, now);
      const dataCleared = await repository.clearRowData(ctx, ids, now);
      return { expired: ids.length, dataCleared };
    },
  };
}
