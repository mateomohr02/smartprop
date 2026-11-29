import type { Sequelize } from "sequelize";
import { createLedgerRepository } from "../../db/repositories/management/ledger.repository.js";
import type { Clock } from "../../shared/clock/index.js";
import type { RouteRegistry } from "../../shared/http/route-registry.js";
import { createLedgerService } from "../ledger/ledger.service.js";
import { registerLedgerRoutes } from "../ledger/ledger.routes.js";
import { createPeopleRepository } from "../../db/repositories/management/people.repository.js";
import { registerPeopleRoutes } from "../people/people.routes.js";
import { createPeopleService } from "../people/people.service.js";
import { createLeasesRepository } from "../../db/repositories/management/leases.repository.js";
import { createManagementSettingsRepository } from "../../db/repositories/management/management-settings.repository.js";
import { registerLeasesRoutes } from "../leases/leases.routes.js";
import { createLeasesService } from "../leases/leases.service.js";
import { registerManagementSettingsRoutes } from "../management-settings/management-settings.routes.js";
import { createManagementRouteRegistry } from "./management.registry.js";
// --- GM3-04 installments ---
import { createInstallmentsRepository } from "../../db/repositories/management/installments.repository.js";
import { registerInstallmentsRoutes } from "../installments/installments.routes.js";
import { createInstallmentsService } from "../installments/installments.service.js";
// --- fin GM3-04 ---
// --- GM2-06 documents (bloque aislado) ---
import { createDocumentsService } from "../documents/documents.service.js";
import { registerDocumentsRoutes } from "../documents/documents.routes.js";
import {
  defaultUploadConcurrency,
  type DocumentUploadLimits,
} from "../documents/documents.upload-gate.js";
import type { DocumentStorage } from "../../integrations/document-storage/index.js";
import type { RateLimiter } from "../../shared/ratelimit/rate-limiter.js";
// --- fin GM2-06 ---
// --- GM3-05 ---
import { createRentAdjustmentsRepository } from "../../db/repositories/management/rent-adjustments.repository.js";
import { registerRentAdjustmentsRoutes } from "../rent-adjustments/rent-adjustments.routes.js";
import { createRentAdjustmentsService } from "../rent-adjustments/rent-adjustments.service.js";
// --- fin GM3-05 ---
// --- GM3-06 ---
import { createAlertsRepository } from "../../db/repositories/management/alerts.repository.js";
import { registerManagementAlertsRoutes } from "../management-alerts/management-alerts.routes.js";
import { createManagementAlertsService } from "../management-alerts/management-alerts.service.js";
// --- fin GM3-06 ---
// --- GM4-05 ---
import { createReceiptsRepository } from "../../db/repositories/management/receipts.repository.js";
import { registerReceiptsRoutes } from "../receipts/receipts.routes.js";
import { createReceiptsService } from "../receipts/receipts.service.js";
// --- fin GM4-05 ---

// --- GM4-03 cash ---
import { createCashRepository } from "../../db/repositories/management/cash.repository.js";
import { registerCashRoutes } from "../cash/cash.routes.js";
import { createCashService } from "../cash/cash.service.js";
// --- fin GM4-03 ---
// --- GM4-04 collections ---
import { createPaymentsRepository } from "../../db/repositories/management/payments.repository.js";
import { registerCollectionsRoutes } from "../collections/collections.routes.js";
import { createCollectionsService } from "../collections/collections.service.js";
// --- fin GM4-04 ---
// --- GM4-06 ---
import { createInstallmentsCollectionRepository } from "../../db/repositories/management/installments-collection.repository.js";
import { createInstallmentDebtService } from "../installments/installments.debt.js";
import { createInstallmentVoidService } from "../installments/installments.void.js";
// --- fin GM4-06 ---
// --- GM4-07 ---
import { createStatementsRepository } from "../../db/repositories/management/statements.repository.js";
import { createStatementsService } from "../ledger/statements.service.js";
// --- fin GM4-07 ---

// --- GM5-04 ---
import { createSettlementLookup } from "../collections/collections.settlements.js";
import { createSettlementsRepository } from "../../db/repositories/management/settlements.repository.js";
import { registerSettlementsRoutes } from "../settlements/settlements.routes.js";
import { createSettlementsService } from "../settlements/settlements.service.js";
// --- fin GM5-04 ---
// --- GM5-05 ---
import { createCashTransfersRepository } from "../../db/repositories/management/cash-transfers.repository.js";
import { registerCashTransfersRoutes } from "../cash/cash.transfers.routes.js";
import { createCashTransfersService } from "../cash/cash.transfers.service.js";
// --- fin GM5-05 ---
// --- GM5-06 ---
import { createReportsRepository } from "../../db/repositories/management/reports.repository.js";
import { registerManagementReportsRoutes } from "../management-reports/management-reports.routes.js";
import { createManagementReportsService } from "../management-reports/management-reports.service.js";
// --- fin GM5-06 ---
// --- GM5-03 ---
import { createExpensesRepository } from "../../db/repositories/management/expenses.repository.js";
import { registerExpensesRoutes } from "../expenses/expenses.routes.js";
import { createExpensesService } from "../expenses/expenses.service.js";
// --- fin GM5-03 ---
// --- GM6-06 ---
import { createOverviewRepository } from "../../db/repositories/management/overview.repository.js";
import { createOwnersBalanceQueries } from "../../db/repositories/management/owners-balance.repository.js";
import { registerManagementOverviewRoutes } from "../management-settings/overview.routes.js";
import { createManagementOverviewService } from "../management-settings/overview.service.js";
// --- fin GM6-06 ---

// --- GM6-03 ---
import { createImportsRepository } from "../../db/repositories/management/imports.repository.js";
import { registerManagementImportsRoutes } from "../management-imports/management-imports.routes.js";
import { createManagementImportsService } from "../management-imports/management-imports.service.js";
// --- fin GM6-03 ---

export interface ManagementRoutesDeps {
  /** Conexion del rol `app`: las consultas corren en la transaccion del contexto del request. */
  sequelize: Sequelize;
  /** Reloj inyectado: el libro calcula «hoy» con el `Tenant.timezone`. */
  clock: Clock;
  // --- GM2-06 documents (bloque aislado) ---
  /** Almacen privado de documentos (R2 real, falso en test o "no configurado": las rutas responden 503). */
  documentStorage: DocumentStorage;
  /** Cupo de subidas y plazo del cuerpo (por defecto: ver `DocumentUploadLimits`). */
  documentUploadLimits?: DocumentUploadLimits;
  /** Limitador (tope de enlaces de descarga por usuario y hora). */
  rateLimiter: RateLimiter;
  // --- fin GM2-06 ---
}

/**
 * Router raiz de la gestion (D47): `/api/v1/management/**`. Todo modulo de gestion cuelga de ACA y solo de aca, asi la cadena
 * `authenticate -> restrictTo -> validateSubscription -> requireFeature('management')` es la misma para todos (ver
 * `ManagementRouteRegistry`). El orquestador suma una linea por modulo al integrarlo; un modulo nunca llama a
 * `registry.defineRoute` directo para rutas de gestion (`findUngatedManagementRoutes` lo detecta).
 *
 * `app.ts` llama a esta funcion UNA vez, junto al resto de los `registerXRoutes`.
 */
export function registerManagementRoutes(
  registry: RouteRegistry,
  deps: ManagementRoutesDeps,
): void {
  const routes = createManagementRouteRegistry(registry);
  registerManagementSettingsRoutes(routes, { sequelize: deps.sequelize });
  const ledger = createLedgerService({
    repository: createLedgerRepository(deps.sequelize),
    clock: deps.clock,
  });
  // --- GM4-07 --- cuentas corrientes del inquilino y del propietario (lectura del libro con una etiqueta por fila)
  registerLedgerRoutes(routes, {
    ledger,
    statements: createStatementsService({
      ledger,
      repository: createStatementsRepository(deps.sequelize),
      clock: deps.clock,
    }),
  });
  // --- fin GM4-07 ---
  registerPeopleRoutes(routes, {
    people: createPeopleService({
      repository: createPeopleRepository(deps.sequelize),
      clock: deps.clock,
    }),
    limiter: deps.rateLimiter,
  });
  // leases (GM2-05): contratos de locacion; el deposito se asienta por el libro.
  registerLeasesRoutes(routes, {
    leases: createLeasesService({
      repository: createLeasesRepository(deps.sequelize),
      numbering: createManagementSettingsRepository(deps.sequelize),
      ledger,
      clock: deps.clock,
    }),
  });
  // --- GM3-04 installments ---
  // --- GM4-06: deuda del contrato, detalle con lo cobrado y anulacion de cuotas emitidas (L22-09/10) ---
  const installmentsRepository = createInstallmentsRepository(deps.sequelize);
  const installmentsCollection = createInstallmentsCollectionRepository(deps.sequelize);
  const installmentsService = createInstallmentsService({
    repository: installmentsRepository,
    ledger,
    clock: deps.clock,
  });
  const installmentsDebt = createInstallmentDebtService({
    collection: installmentsCollection,
    installments: installmentsRepository,
    settings: createManagementSettingsRepository(deps.sequelize),
    clock: deps.clock,
  });
  registerInstallmentsRoutes(routes, {
    installments: installmentsService,
    debt: installmentsDebt,
    voids: createInstallmentVoidService({
      installments: installmentsRepository,
      collection: installmentsCollection,
      drafts: installmentsService,
      ledger,
      details: installmentsDebt,
      clock: deps.clock,
    }),
  });
  // --- fin GM4-06 ---
  // --- fin GM3-04 ---
  // --- GM2-06 documents (bloque aislado) ---
  registerDocumentsRoutes(routes, {
    documents: createDocumentsService({
      sequelize: deps.sequelize,
      storage: deps.documentStorage,
      clock: deps.clock,
    }),
    limiter: deps.rateLimiter,
    uploadLimits: {
      concurrency: defaultUploadConcurrency(deps.sequelize),
      ...deps.documentUploadLimits,
    },
  });
  // --- fin GM2-06 ---
  // --- GM3-05 ---
  // rent-adjustments: ajustes de alquiler por indice (los crea el job `adjustments-prepare`; aca se ven, aplican, omiten y revierten).
  registerRentAdjustmentsRoutes(routes, {
    adjustments: createRentAdjustmentsService({
      repository: createRentAdjustmentsRepository(deps.sequelize),
      clock: deps.clock,
    }),
  });
  // --- fin GM3-05 ---
  // --- GM3-06 ---
  // management-alerts: bandeja de alertas (las calcula el job `management-alerts`; aca se ven y se descartan).
  registerManagementAlertsRoutes(routes, {
    alerts: createManagementAlertsService({
      repository: createAlertsRepository(deps.sequelize),
      clock: deps.clock,
    }),
  });
  // --- fin GM3-06 ---
  // --- GM4-03 cash ---
  // cash: cajas y bancos con saldo y movimientos (el alta crea la cuenta del libro de cada caja).
  registerCashRoutes(routes, {
    cash: createCashService({
      repository: createCashRepository(deps.sequelize),
      ledger,
    }),
  });
  // --- fin GM4-03 ---
  // --- GM4-05 ---
  // receipts: recibo de un cobro y su PDF en R2 (el recibo nace con el cobro; aca se lee y se pide el PDF).
  registerReceiptsRoutes(routes, {
    receipts: createReceiptsService({
      sequelize: deps.sequelize,
      repository: createReceiptsRepository(deps.sequelize),
      storage: deps.documentStorage,
      clock: deps.clock,
    }),
    limiter: deps.rateLimiter,
  });
  // --- fin GM4-05 ---
  // --- GM5-04 --- repositorio de liquidaciones (lo usan los cobros para saber si una parte esta liquidada y el propio modulo)
  const settlementsRepository = createSettlementsRepository(deps.sequelize);
  // --- fin GM5-04 ---
  // --- GM4-04 collections ---
  // cobros de alquiler (L17) y su reversa (L22): un solo asiento del libro, el recibo con su numero y el AuditLog en la misma transaccion.
  registerCollectionsRoutes(routes, {
    collections: createCollectionsService({
      repository: createPaymentsRepository(deps.sequelize),
      ledger,
      settings: createManagementSettingsRepository(deps.sequelize),
      // --- GM5-04 --- consulta REAL del estado de las liquidaciones (L22-06, L22-07)
      settlements: createSettlementLookup(settlementsRepository),
      // --- fin GM5-04 ---
      clock: deps.clock,
    }),
  });
  // --- fin GM4-04 ---
  // --- GM5-04 ---
  // settlements: liquidaciones a propietarios (L18): borrador, emision (numero, partes, PDF, email), pago (asiento D), anulacion y
  // reversa del pago. El libro, la secuencia y el almacen de PDF son los mismos del resto de la gestion.
  registerSettlementsRoutes(routes, {
    settlements: createSettlementsService({
      sequelize: deps.sequelize,
      repository: settlementsRepository,
      ledger,
      settings: createManagementSettingsRepository(deps.sequelize),
      storage: deps.documentStorage,
      clock: deps.clock,
    }),
    limiter: deps.rateLimiter,
  });
  // --- fin GM5-04 ---
  // --- GM5-05 ---
  // cash (parte 2): traspasos entre cajas, retiro de fondos propios (asiento E), reversa y cobertura de terceros.
  registerCashTransfersRoutes(routes, {
    transfers: createCashTransfersService({
      repository: createCashTransfersRepository(deps.sequelize),
      ledger,
      clock: deps.clock,
    }),
  });
  // --- fin GM5-05 ---
  // --- GM5-06 ---
  // management-reports: morosidad, contratos vigentes y libro diario en CSV (solo lectura; el libro respeta 5 por hora y tenant).
  registerManagementReportsRoutes(routes, {
    reports: createManagementReportsService({
      repository: createReportsRepository(deps.sequelize),
      clock: deps.clock,
    }),
    limiter: deps.rateLimiter,
  });
  // --- fin GM5-06 ---
  // --- GM5-03 ---
  // gastos del inmueble (L19) y su anulacion (L22-11): asientos C y de pago por el libro, partes por titular y reintegro al inquilino.
  registerExpensesRoutes(routes, {
    expenses: createExpensesService({
      repository: createExpensesRepository(deps.sequelize),
      ledger,
      clock: deps.clock,
    }),
    limiter: deps.rateLimiter,
  });
  // --- fin GM5-03 ---
  // --- GM6-06 ---
  // overview (G1): resumen del panel de gestion (cuotas del mes, deuda vencida, a liquidar, alertas criticas); solo lectura.
  registerManagementOverviewRoutes(routes, {
    overview: createManagementOverviewService({
      overview: createOverviewRepository(deps.sequelize),
      reports: createReportsRepository(deps.sequelize),
      owners: createOwnersBalanceQueries(deps.sequelize),
      alerts: createAlertsRepository(deps.sequelize),
      clock: deps.clock,
    }),
  });
  // --- fin GM6-06 ---
  // --- GM6-03 ---
  // management-imports (parte 1): plantilla, subida con validacion en memoria, vista previa, filas, cancelar y vencer (L20). Confirmar y
  // aplicar suma GM6-04.
  registerManagementImportsRoutes(routes, {
    imports: createManagementImportsService({
      repository: createImportsRepository(deps.sequelize),
      clock: deps.clock,
    }),
    limiter: deps.rateLimiter,
    uploadLimits: { concurrency: Math.min(2, defaultUploadConcurrency(deps.sequelize)) },
  });
  // --- fin GM6-03 ---
}
