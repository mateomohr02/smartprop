import {
  DOCUMENT_DELETED_RETENTION_DAYS,
  DOCUMENT_PENDING_MAX_AGE_MINUTES,
} from "@smartprop/shared";
import type { Sequelize } from "sequelize";
import { createDocumentsRepository } from "../../db/repositories/management/documents.repository.js";
import { TenantModel } from "../../db/models/tenant.model.js";
import {
  DocumentStorageError,
  type DocumentStorage,
} from "../../integrations/document-storage/index.js";
import { createEffectiveFeatureReader } from "../../modules/billing/billing.features.js";
import type { Clock } from "../../shared/clock/index.js";
import type { RunnerLogger } from "../../shared/outbox/index.js";
import { sanitizeError } from "../../shared/outbox/index.js";
import {
  requireTenantId,
  withSystemContext,
  withTenantContext,
} from "../../shared/tenancy/index.js";

export interface ManagementSweepDeps {
  sequelize: Sequelize;
  storage: DocumentStorage;
  logger?: RunnerLogger;
  /** Tope de objetos que se borran por tenant y pasada (acota el trabajo; el resto sigue en la proxima). */
  purgeBatchSize?: number;
}

export interface ManagementSweepSummary {
  /** Tenants con la feature `management` que se procesaron. */
  tenants: number;
  documents: {
    /** `pending` de mas de `DOCUMENT_PENDING_MAX_AGE_MINUTES` que pasaron a `deleted`. */
    pendingDiscarded: number;
    /** Objetos borrados del almacen (y marcados con `purgedAt`). */
    purged: number;
    /** Borrados del almacen que fallaron: se reintentan en la proxima pasada. */
    purgeFailed: number;
  };
  /** El almacen no esta configurado: se descartan los `pending` pero no se purga ningun objeto. */
  storageNotConfigured: boolean;
  tenantErrors: number;
}

const DEFAULT_PURGE_BATCH = 200;
const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;

/**
 * BARRIDO DE LA GESTION (cron `management-sweep`, D47; arquitectura «Jobs»). Hoy trabaja los documentos (GM2-06); las demas partes
 * (importaciones, GM6) se suman aca. Recorre los tenants con `app.role = 'system'` SOLO para listarlos y trabaja cada uno en su
 * propia transaccion con su `app.tenant_id` (SEC-12); un tenant sin la feature `management` no se toca. Por tenant:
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
    storageNotConfigured: false,
    tenantErrors: 0,
  };
  const all = await withSystemContext(sequelize, async () => {
    const tenants = await TenantModel.findAll({ attributes: ["id"], order: [["id", "ASC"]] });
    return tenants.map((tenant) => tenant.id);
  });
  const only = options.tenantIds ? new Set(options.tenantIds) : undefined;
  const tenantIds = only ? all.filter((id) => only.has(id)) : all;
  const features = createEffectiveFeatureReader();
  const repository = createDocumentsRepository();

  for (const tenantId of tenantIds) {
    try {
      const now = clock.now();
      const pendingCutoff = new Date(
        now.getTime() - DOCUMENT_PENDING_MAX_AGE_MINUTES * MS_PER_MINUTE,
      );
      const deletedCutoff = new Date(now.getTime() - DOCUMENT_DELETED_RETENTION_DAYS * MS_PER_DAY);

      // Transaccion 1: feature, descarte de `pending` viejos y claves a purgar.
      const plan = await withTenantContext(sequelize, tenantId, async () => {
        const enabled = await features.effectiveFeatures(requireTenantId());
        if (!enabled.includes("management")) return null;
        const discarded = await repository.discardStalePending(pendingCutoff, now);
        const candidates = summary.storageNotConfigured
          ? []
          : await repository.purgeCandidates(deletedCutoff, batch);
        return { discarded, candidates };
      });
      if (!plan) continue;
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
