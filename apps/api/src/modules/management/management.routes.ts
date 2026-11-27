import type { Sequelize } from "sequelize";
import type { RouteRegistry } from "../../shared/http/route-registry.js";
import { registerManagementSettingsRoutes } from "../management-settings/management-settings.routes.js";
import { createManagementRouteRegistry } from "./management.registry.js";

export interface ManagementRoutesDeps {
  /** Conexion del rol `app`: las consultas corren en la transaccion del contexto del request. */
  sequelize: Sequelize;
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
  // Un modulo por linea (GM1-03 ledger, GM2 people/leases, ...): registerXxxRoutes(routes, { sequelize: deps.sequelize });
}
