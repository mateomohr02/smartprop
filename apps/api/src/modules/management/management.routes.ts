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

export interface ManagementRoutesDeps {
  /** Conexion del rol `app`: las consultas corren en la transaccion del contexto del request. */
  sequelize: Sequelize;
  /** Reloj inyectado: el libro calcula «hoy» con el `Tenant.timezone`. */
  clock: Clock;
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
  registerPeopleRoutes(routes, {
    people: createPeopleService({
      repository: createPeopleRepository(deps.sequelize),
      clock: deps.clock,
    }),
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
  // Un modulo por linea (GM2 leases, documents, ...): registerXxxRoutes(routes, { sequelize: deps.sequelize });
}
