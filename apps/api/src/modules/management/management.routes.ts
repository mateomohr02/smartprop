import type { Sequelize } from "sequelize";
import { createLedgerRepository } from "../../db/repositories/management/ledger.repository.js";
import type { Clock } from "../../shared/clock/index.js";
import type { RouteRegistry } from "../../shared/http/route-registry.js";
import { createLedgerService } from "../ledger/ledger.service.js";
import { registerLedgerRoutes } from "../ledger/ledger.routes.js";
import { registerManagementSettingsRoutes } from "../management-settings/management-settings.routes.js";
import { createManagementRouteRegistry } from "./management.registry.js";
// --- GM2-06 documents (bloque aislado) ---
import { createDocumentsService } from "../documents/documents.service.js";
import { registerDocumentsRoutes } from "../documents/documents.routes.js";
import type { DocumentStorage } from "../../integrations/document-storage/index.js";
import type { RateLimiter } from "../../shared/ratelimit/rate-limiter.js";
// --- fin GM2-06 ---

export interface ManagementRoutesDeps {
  /** Conexion del rol `app`: las consultas corren en la transaccion del contexto del request. */
  sequelize: Sequelize;
  /** Reloj inyectado: el libro calcula «hoy» con el `Tenant.timezone`. */
  clock: Clock;
  // --- GM2-06 documents (bloque aislado) ---
  /** Almacen privado de documentos (R2 real, falso en test o "no configurado": las rutas responden 503). */
  documentStorage: DocumentStorage;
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
  registerLedgerRoutes(routes, { ledger });
  // Un modulo por linea (GM2 people/leases, ...): registerXxxRoutes(routes, { sequelize: deps.sequelize });
  // --- GM2-06 documents (bloque aislado) ---
  registerDocumentsRoutes(routes, {
    documents: createDocumentsService({
      sequelize: deps.sequelize,
      storage: deps.documentStorage,
      clock: deps.clock,
    }),
    limiter: deps.rateLimiter,
  });
  // --- fin GM2-06 ---
}
