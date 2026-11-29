import { sendResponse } from "../../shared/http/sendResponse.js";
import { requireContext } from "../../shared/tenancy/index.js";
import { catchAsync } from "../../shared/utils/catchAsync.js";
import type { ManagementRouteRegistry } from "../management/management.registry.js";
import type { ManagementOverviewService } from "./overview.service.js";

export interface ManagementOverviewRoutesDeps {
  overview: ManagementOverviewService;
}

/**
 * Resumen del panel de gestion (arquitectura «Alertas, reportes, importacion y ajustes del modulo»; G1). Path relativo a
 * `/api/v1/management`; el registro de gestion impone autenticacion, rol, suscripcion y `requireFeature('management')`.
 *
 *  - `GET /overview`   O A   `ManagementOverviewDto` (el `agent` no entra: 403)
 */
export function registerManagementOverviewRoutes(
  routes: ManagementRouteRegistry,
  deps: ManagementOverviewRoutesDeps,
): void {
  routes.defineRoute({
    method: "get",
    path: "/overview",
    roles: ["owner", "admin"],
    handler: catchAsync(async (_req, res) => {
      sendResponse(res, 200, await deps.overview.get(requireContext()));
    }),
  });
}
