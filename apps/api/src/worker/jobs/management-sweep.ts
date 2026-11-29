import {
  DOCUMENT_DELETED_RETENTION_DAYS,
  DOCUMENT_PENDING_MAX_AGE_MINUTES,
  // --- GM6-05 ---
  IMPORT_ROW_DATA_RETENTION_DAYS,
  IMPORT_ROW_DELETE_AFTER_DAYS,
  // --- fin GM6-05 ---
} from "@smartprop/shared";
import type { Sequelize } from "sequelize";
import { createDocumentsRepository } from "../../db/repositories/management/documents.repository.js";
// --- GM6-05 ---
import { createImportSweepRepository } from "../../db/repositories/management/import-sweep.repository.js";
// --- fin GM6-05 ---
// --- GM6-04 ---
import { createImportsRepository } from "../../db/repositories/management/imports.repository.js";
import { createManagementImportsService } from "../../modules/management-imports/management-imports.service.js";
// --- fin GM6-04 ---
import {
  MANAGEMENT_AUDIT_ACTIONS,
  writeManagementAudit,
} from "../../modules/management/management.audit.js";
import { TenantModel } from "../../db/models/tenant.model.js";
import {
  DocumentStorageError,
  type DocumentStorage,
} from "../../integrations/document-storage/index.js";
import type { Clock } from "../../shared/clock/index.js";
import type { RunnerLogger } from "../../shared/outbox/index.js";
import { sanitizeError } from "../../shared/outbox/index.js";
import { withSystemContext, withTenantContext } from "../../shared/tenancy/index.js";

export interface ManagementSweepDeps {
  sequelize: Sequelize;
  storage: DocumentStorage;
  logger?: RunnerLogger;
  /** Tope de objetos que se borran por tenant y pasada (acota el trabajo; el resto sigue en la proxima). */
  purgeBatchSize?: number;
}

export interface ManagementSweepSummary {
  /** Tenants recorridos. */
  tenants: number;
  documents: {
    /** `pending` de mas de `DOCUMENT_PENDING_MAX_AGE_MINUTES` que pasaron a `deleted`. */
    pendingDiscarded: number;
    /** Objetos borrados del almacen (y marcados con `purgedAt`). */
    purged: number;
    /** Borrados del almacen que fallaron: se reintentan en la proxima pasada. */
    purgeFailed: number;
  };
  // --- GM6-05 ---
  imports: {
    /** `validated` vencidas que pasaron a `expired` (L20-17). */
    expired: number;
    /** Filas a las que se les vacio `data` (datos personales; O-73). */
    dataCleared: number;
    /** Filas borradas (trabajo terminado hace 30 dias o mas). */
    rowsDeleted: number;
    /** `confirmed`/`running` sin progreso por mas de `IMPORT_STUCK_AFTER_MINUTES`: pasaron a `failed` (`INTERNAL_ERROR`). */
    failedStuck: number;
  };
  // --- fin GM6-05 ---
  /** El almacen no esta configurado: se descartan los `pending` pero no se purga ningun objeto. */
  storageNotConfigured: boolean;
  tenantErrors: number;
}

/**
 * Una importacion `confirmed`/`running` que lleva tanto sin cambiar esta abandonada: el job del outbox perdio su reserva o agoto sus
 * intentos sin cerrarla. Tiene que superar lo mas que puede durar una aplicacion viva (`MANAGEMENT_IMPORT_MAX_RUNTIME_MS` = 15 min, con la
 * reserva renovandose) mas los reintentos con backoff (unos 8 min con los valores por defecto).
 */
export const IMPORT_STUCK_AFTER_MINUTES = 60;
const DEFAULT_PURGE_BATCH = 200;
const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;

/**
 * BARRIDO DE LA GESTION (cron `management-sweep`, D47; arquitectura «Jobs»). Hoy trabaja los documentos (GM2-06); las demas partes
 * (importaciones, GM6) se suman aca. Recorre los tenants con `app.role = 'system'` SOLO para listarlos y trabaja cada uno en su
 * propia transaccion con su `app.tenant_id` (SEC-12). Recorre TODO tenant, tenga o no la feature `management`: uno que la pierde no puede quedar con objetos borrados sin purgar en R2 (privacidad). `system` no lee `Document`, asi que no hay forma de listar solo los tenants con pendientes sin una funcion nueva. Por tenant:
 *  1. `pending` de mas de 1 hora (la subida no termino) -> `deleted`;
 *  2. `deleted` desde hace 7 dias o mas, con el objeto sin borrar (`purgedAt` nulo): se borra el objeto del almacen FUERA de toda
 *     transaccion (es red) y despues se fija `purgedAt`.
 * IDEMPOTENTE: una segunda pasada no encuentra nada que hacer; un borrado que fallo, o un cierre entre el borrado del objeto y la
 * marca, se resuelve en la pasada siguiente (borrar un objeto que ya no existe no es un error). El reloj se inyecta. Los logs llevan
 * solo conteos y codigos: nunca claves de objeto, nombres de archivo ni ids de documentos.
 */
export async function sweepManagementDocuments(
  deps: ManagementSweepDeps,
  clock: Clock,
  options: { tenantIds?: readonly string[] } = {},
): Promise<ManagementSweepSummary> {
  const { sequelize, storage, logger } = deps;
  const batch = deps.purgeBatchSize ?? DEFAULT_PURGE_BATCH;
  const summary: ManagementSweepSummary = {
    tenants: 0,
    documents: { pendingDiscarded: 0, purged: 0, purgeFailed: 0 },
    // --- GM6-05 ---
    imports: { expired: 0, dataCleared: 0, rowsDeleted: 0, failedStuck: 0 },
    // --- fin GM6-05 ---
    storageNotConfigured: false,
    tenantErrors: 0,
  };
  const all = await withSystemContext(sequelize, async () => {
    const tenants = await TenantModel.findAll({ attributes: ["id"], order: [["id", "ASC"]] });
    return tenants.map((tenant) => tenant.id);
  });
  const only = options.tenantIds ? new Set(options.tenantIds) : undefined;
  const tenantIds = only ? all.filter((id) => only.has(id)) : all;
  const repository = createDocumentsRepository();
  // --- GM6-05 ---
  const importSweep = createImportSweepRepository(sequelize);
  // --- fin GM6-05 ---
  // --- GM6-04 ---
  // UNA sola logica de vencimiento (L20-17): la del servicio de importaciones, con el reloj de esta pasada.
  const importsService = createManagementImportsService({
    repository: createImportsRepository(sequelize),
    clock,
  });
  // --- fin GM6-04 ---

  for (const tenantId of tenantIds) {
    // --- GM6-05 ---
    // Importaciones (L20-16..19, O-73): vence las `validated` pasadas de su expiracion (vaciando `data` al instante), vacia `data` de
    // las `completed`/`failed` a los 7 dias y borra las filas a los 30. Una transaccion propia: un fallo aca no frena a los documentos.
    try {
      const at = clock.now();
      const counts = await withTenantContext(sequelize, tenantId, async (ctx) => {
        // --- GM6-04 --- vence con `expireDue` (vacia el dato al instante) y despues corre la retencion de las ya terminadas
        const due = await importsService.expireDue(ctx);
        // --- fin GM6-04 ---
        const swept = await importSweep.sweep(ctx, {
          now: at,
          dataCutoff: new Date(at.getTime() - IMPORT_ROW_DATA_RETENTION_DAYS * MS_PER_DAY),
          deleteCutoff: new Date(at.getTime() - IMPORT_ROW_DELETE_AFTER_DAYS * MS_PER_DAY),
        });
        // Abandonadas (M2 de la revision GM6-11): se cierran como `failed` y el archivo puede volver a subirse.
        const stuck = await importSweep.failStuck(ctx, {
          cutoff: new Date(at.getTime() - IMPORT_STUCK_AFTER_MINUTES * MS_PER_MINUTE),
          now: at,
        });
        for (const job of stuck) {
          if (job.confirmedBy === null) continue;
          await writeManagementAudit({
            action: MANAGEMENT_AUDIT_ACTIONS.importFailed,
            userId: job.confirmedBy,
            entity: "ImportJob",
            entityId: job.id,
            after: { status: "failed", failureCode: "INTERNAL_ERROR", reason: "abandoned" },
          });
        }
        return {
          expired: due.expired,
          dataCleared: due.dataCleared + swept.dataCleared,
          rowsDeleted: swept.rowsDeleted,
          failedStuck: stuck.length,
        };
      });
      summary.imports.failedStuck += counts.failedStuck;
      summary.imports.expired += counts.expired;
      summary.imports.dataCleared += counts.dataCleared;
      summary.imports.rowsDeleted += counts.rowsDeleted;
    } catch (error) {
      summary.tenantErrors += 1;
      logger?.error({ tenantId, error: sanitizeError(error) }, "management-sweep imports failed");
    }
    // --- fin GM6-05 ---
    try {
      const now = clock.now();
      const pendingCutoff = new Date(
        now.getTime() - DOCUMENT_PENDING_MAX_AGE_MINUTES * MS_PER_MINUTE,
      );
      const deletedCutoff = new Date(now.getTime() - DOCUMENT_DELETED_RETENTION_DAYS * MS_PER_DAY);

      // Transaccion 1: descarte de `pending` viejos y claves a purgar.
      const plan = await withTenantContext(sequelize, tenantId, async () => {
        const discarded = await repository.discardStalePending(pendingCutoff, now);
        const candidates = summary.storageNotConfigured
          ? []
          : await repository.purgeCandidates(deletedCutoff, batch);
        return { discarded, candidates };
      });
      summary.tenants += 1;
      summary.documents.pendingDiscarded += plan.discarded;

      // Fuera de la transaccion: borrar los objetos (red).
      const purged: string[] = [];
      for (const candidate of plan.candidates) {
        try {
          await storage.delete(tenantId, candidate.storageKey);
          purged.push(candidate.id);
        } catch (error) {
          if (error instanceof DocumentStorageError && error.code === "not_configured") {
            summary.storageNotConfigured = true;
            break;
          }
          summary.documents.purgeFailed += 1;
          logger?.warn(
            {
              op: "document-purge",
              errorCode: error instanceof DocumentStorageError ? error.code : undefined,
            },
            "document purge failed",
          );
        }
      }

      // Transaccion 2: marcar los objetos ya borrados.
      if (purged.length > 0) {
        summary.documents.purged += await withTenantContext(sequelize, tenantId, () =>
          repository.markPurged(purged, clock.now()),
        );
      }
    } catch (error) {
      summary.tenantErrors += 1;
      logger?.error({ tenantId, error: sanitizeError(error) }, "management-sweep tenant failed");
    }
  }
  return summary;
}

/** Punto de entrada del cron: corre todas las partes del barrido de gestion. */
export function runManagementSweep(
  deps: ManagementSweepDeps,
  clock: Clock,
  options: { tenantIds?: readonly string[] } = {},
): Promise<ManagementSweepSummary> {
  return sweepManagementDocuments(deps, clock, options);
}
