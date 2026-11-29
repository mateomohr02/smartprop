import type { Sequelize } from "sequelize";
import {
  createSqlAdminBillingSource,
  type AdminBillingSource,
} from "../../db/repositories/admin-billing.repository.js";
import type { RouteRateLimit, RouteRegistry } from "../../shared/http/route-registry.js";
import { sendResponse } from "../../shared/http/sendResponse.js";
import { requireUuidParam } from "../../shared/middlewares/requireUuidParam.js";
import { catchAsync } from "../../shared/utils/catchAsync.js";
import {
  ADMIN_READ_SCOPE,
  MINUTE_MS,
  resolveAdminConfig,
  type AdminConfig,
} from "./admin.config.js";
import { createAdminManagementService } from "./admin.management.service.js";

export interface AdminManagementModuleDeps {
  /** Conexion del rol `app` (las consultas corren en la transaccion `superadmin` del request). */
  sequelize: Sequelize;
  billing?: AdminBillingSource | undefined;
  config?: Partial<AdminConfig> | undefined;
}

/**
 * `GET /admin/tenants/:id/management` (B4; GM6-05, D47.5, SEC-19): la unica ruta de gestion del superadmin. Superficie `admin`: JWT
 * `aud=admin`, 2FA completo y rol `superadmin` (el registro monta la cadena y abre la transaccion con `app.role = 'superadmin'`).
 * Devuelve SOLO conteos y si la feature esta activa. Un `:id` invalido o inexistente responde 404.
 */
export function registerAdminManagementRoutes(
  registry: RouteRegistry,
  deps: AdminManagementModuleDeps,
): void {
  const config = resolveAdminConfig(deps.config);
  const service = createAdminManagementService({
    billing: deps.billing ?? createSqlAdminBillingSource(deps.sequelize),
  });
  const read: RouteRateLimit = {
    scope: ADMIN_READ_SCOPE,
    limit: config.readPerMinute,
    windowMs: MINUTE_MS,
  };

  registry.defineRoute({
    method: "get",
    path: "/api/v1/admin/tenants/:id/management",
    surface: "admin",
    rateLimit: read,
    middlewares: [requireUuidParam("id")],
    handler: catchAsync(async (req, res) => {
      sendResponse(res, 200, await service.get(String(req.params.id)));
    }),
  });
}
