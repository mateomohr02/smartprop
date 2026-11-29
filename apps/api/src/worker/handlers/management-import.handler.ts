import { ManagementImportPayloadSchema, type ImportFailureCode } from "@smartprop/shared";
import type { Sequelize } from "sequelize";
import { createCashRepository } from "../../db/repositories/management/cash.repository.js";
import { createCoverageQueries } from "../../db/repositories/management/coverage.queries.js";
import { createImportsRepository } from "../../db/repositories/management/imports.repository.js";
import { createInstallmentsRepository } from "../../db/repositories/management/installments.repository.js";
import { createLeasesRepository } from "../../db/repositories/management/leases.repository.js";
import { createLedgerRepository } from "../../db/repositories/management/ledger.repository.js";
import { createManagementSettingsRepository } from "../../db/repositories/management/management-settings.repository.js";
import { createPeopleRepository } from "../../db/repositories/management/people.repository.js";
import type { Clock } from "../../shared/clock/index.js";
import { PANEL_OPEN } from "../../shared/middlewares/validateSubscription.js";
import {
  sanitizeError,
  type HandlerRegistry,
  type JobContext,
  type JobHandler,
} from "../../shared/outbox/index.js";
import { withTenantContext } from "../../shared/tenancy/index.js";
import { createEffectiveFeatureReader } from "../../modules/billing/billing.features.js";
import { createCashService } from "../../modules/cash/cash.service.js";
import { createInstallmentsService } from "../../modules/installments/installments.service.js";
import { createLeasesService } from "../../modules/leases/leases.service.js";
import { createLedgerService } from "../../modules/ledger/ledger.service.js";
import {
  MANAGEMENT_AUDIT_ACTIONS,
  writeManagementAudit,
} from "../../modules/management/management.audit.js";
import {
  classifyApplyError,
  createImportApplier,
  type ImportApplier,
} from "../../modules/management-imports/management-imports.apply.js";
import { ImportApplyError } from "../../modules/management-imports/management-imports.errors.js";

export interface ManagementImportHandlerLogger {
  info(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
}

export interface ManagementImportHandlerDeps {
  sequelize: Sequelize;
  logger: ManagementImportHandlerLogger;
  /** Intentos totales del runner (`WORKER_MAX_ATTEMPTS`): el ultimo fallido deja la importacion `failed` (`INTERNAL_ERROR`). */
  maxAttempts: number;
  /** Solo pruebas: reemplaza el armado del aplicador (por defecto, los servicios reales del dominio). */
  buildApplier?: (sequelize: Sequelize, clock: Clock) => ImportApplier;
  /** Solo pruebas: tope de espera del bloqueo de la fila del trabajo (ms). */
  lockTimeoutMs?: number;
}

/**
 * Tiempo maximo de una aplicacion (la registra `worker.ts` como trabajo largo): NF-07 pide 5.000 filas en menos de 60 s, y la reserva del
 * outbox (`WORKER_LEASE_MS`) es de 60 s; el latido la renueva mientras la transaccion sigue viva y este tope corta una colgada.
 */
export const MANAGEMENT_IMPORT_MAX_RUNTIME_MS = 15 * 60_000;

/** Registra el handler como trabajo LARGO: el runner renueva su reserva mientras la transaccion de la importacion sigue viva. */
export function registerManagementImportHandler(
  registry: HandlerRegistry,
  deps: ManagementImportHandlerDeps,
): void {
  registry.register("management_import", createManagementImportHandler(deps), {
    longRunning: { maxRuntimeMs: MANAGEMENT_IMPORT_MAX_RUNTIME_MS },
  });
}

export class ManagementImportJobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ManagementImportJobError";
  }
}

/** Arma el aplicador con los servicios REALES del dominio, ligados al reloj del job (el mismo que mueven las pruebas). */
export function buildImportApplier(
  sequelize: Sequelize,
  clock: Clock,
  options: { lockTimeoutMs?: number } = {},
): ImportApplier {
  const ledger = createLedgerService({ repository: createLedgerRepository(sequelize), clock });
  const imports = createImportsRepository(sequelize);
  const features = createEffectiveFeatureReader();
  return createImportApplier({
    ...(options.lockTimeoutMs !== undefined ? { lockTimeoutMs: options.lockTimeoutMs } : {}),
    access: {
      // Mismas dos condiciones que el panel (`validateSubscription` + `requireFeature('management')`), leidas al aplicar.
      async isManagementAllowed(ctx) {
        const status = await imports.findTenantStatus(ctx);
        if (status === null || !PANEL_OPEN.has(status)) return false;
        if (ctx.tenantId === null) return false;
        const enabled = await features.effectiveFeatures(ctx.tenantId);
        return enabled.includes("management");
      },
    },
    repository: createImportsRepository(sequelize),
    people: createPeopleRepository(sequelize),
    leases: createLeasesService({
      repository: createLeasesRepository(sequelize),
      numbering: createManagementSettingsRepository(sequelize),
      ledger,
      clock,
    }),
    leasesRepository: createLeasesRepository(sequelize),
    installments: createInstallmentsService({
      repository: createInstallmentsRepository(sequelize),
      ledger,
      clock,
    }),
    cash: createCashService({ repository: createCashRepository(sequelize), ledger }),
    ledger,
    coverage: createCoverageQueries(sequelize),
    clock,
  });
}

/**
 * HANDLER DE `management_import` (D47, L20, GM6-04): aplica UNA importacion confirmada de UN tenant. El payload lleva solo el id del trabajo;
 * el tenant sale del job (`job.tenantId`), nunca del payload.
 *
 *  1. Una transaccion del tenant (`SET LOCAL app.tenant_id`): bloquea la fila del trabajo, lo pasa a `running`, crea personas, inmuebles,
 *     contratos, cuotas y cajas con los servicios del dominio, asienta la apertura contra `3.1` y deja `completed`. TODO o NADA.
 *  2. Si algo falla de forma DETERMINISTICA (`ImportApplyError` o un error del dominio): esa transaccion hace rollback completo (no queda
 *     ninguna escritura parcial) y otra transaccion deja el trabajo `failed` con su codigo (sin datos personales). El job termina bien
 *     (reintentar daria lo mismo) y el aviso va al log solo con ids y codigos.
 *  3. Si falla de forma transitoria (deadlock, corte de conexion): rollback, el job se reintenta con backoff; en el ULTIMO intento el
 *     trabajo queda `failed` con `INTERNAL_ERROR` y el job se da por fallido.
 *
 * IDEMPOTENTE: un trabajo ya `completed` o `failed` no se vuelve a aplicar (reintento tras un commit, o dos ejecuciones a la vez: la segunda
 * espera el bloqueo y ve el estado final); los asientos llevan claves derivadas de ids. Los logs llevan solo ids, la hoja y el numero de
 * fila: nunca una celda, un nombre ni un importe.
 */
export function createManagementImportHandler(deps: ManagementImportHandlerDeps): JobHandler {
  const { sequelize, logger } = deps;

  async function markFailed(
    job: JobContext,
    tenantId: string,
    importJobId: string,
    failureCode: ImportFailureCode,
  ): Promise<void> {
    await withTenantContext(sequelize, tenantId, async (ctx) => {
      const repository = createImportsRepository(sequelize);
      const locked = await repository.lockJobForApply(ctx, importJobId);
      if (!locked || (locked.status !== "confirmed" && locked.status !== "running")) return;
      const now = job.clock.now();
      if (!(await repository.markFailed(ctx, importJobId, { failureCode, now }))) return;
      // El usuario que confirmo (siempre hay uno desde `confirmed`): nunca se inventa uno.
      if (locked.confirmedBy === null) return;
      await writeManagementAudit({
        action: MANAGEMENT_AUDIT_ACTIONS.importFailed,
        userId: locked.confirmedBy,
        entity: "ImportJob",
        entityId: importJobId,
        before: { status: locked.status },
        after: { status: "failed", failureCode },
      });
    });
  }

  return async (job) => {
    const tenantId = job.tenantId;
    if (tenantId === null)
      throw new ManagementImportJobError("management_import exige un job de tenant");
    const parsed = ManagementImportPayloadSchema.safeParse(job.payload);
    if (!parsed.success)
      throw new ManagementImportJobError("payload de management_import invalido");
    const importJobId = parsed.data.importJobId;

    try {
      const applier = deps.buildApplier
        ? deps.buildApplier(sequelize, job.clock)
        : buildImportApplier(sequelize, job.clock, {
            ...(deps.lockTimeoutMs !== undefined ? { lockTimeoutMs: deps.lockTimeoutMs } : {}),
          });
      // `job.signal`: si el runner da por perdida la reserva, la aplicacion corta y la transaccion hace rollback.
      const result = await withTenantContext(sequelize, tenantId, (ctx) =>
        applier.applyJob(ctx, importJobId, { signal: job.signal }),
      );
      if (result.outcome === "applied") {
        logger.info(
          {
            jobId: job.id,
            importJobId,
            applied: result.applied,
            skipped: result.skipped,
            openingTransactions: result.openingTransactions,
          },
          "importacion aplicada",
        );
      } else {
        logger.info(
          { jobId: job.id, importJobId, status: result.status },
          "importacion sin nada por aplicar",
        );
      }
      return;
    } catch (error) {
      const code = classifyApplyError(error);
      const where = error instanceof ImportApplyError ? error.where : undefined;
      if (code !== null) {
        // Deterministico: nada quedo escrito (rollback); el trabajo queda `failed` y el job termina.
        logger.warn(
          { jobId: job.id, importJobId, failureCode: code, ...(where ? { ...where } : {}) },
          "importacion fallida: no se cargo nada",
        );
        await markFailed(job, tenantId, importJobId, code);
        return;
      }
      if (job.attempt >= deps.maxAttempts) {
        logger.error(
          { jobId: job.id, importJobId, error: sanitizeError(error) },
          "importacion fallida tras agotar los intentos",
        );
        await markFailed(job, tenantId, importJobId, "INTERNAL_ERROR");
      }
      throw error;
    }
  };
}
