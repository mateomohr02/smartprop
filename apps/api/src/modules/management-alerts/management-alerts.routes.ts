import { AlertListQuerySchema, type AlertListQuery, type UserRole } from "@smartprop/shared";
import type { Request } from "express";
import { requireSession } from "../../shared/http/locals.js";
import { sendResponse } from "../../shared/http/sendResponse.js";
import { requireContext } from "../../shared/tenancy/index.js";
import { catchAsync } from "../../shared/utils/catchAsync.js";
import { validateQuery } from "../catalog/catalog.http.js";
import type { ManagementRouteRegistry } from "../management/management.registry.js";
import type { ManagementAlertsService } from "./management-alerts.service.js";

export interface ManagementAlertsRoutesDeps {
  alerts: ManagementAlertsService;
}

/** Las alertas las ven y descartan `owner` y `admin`; el `agent` no entra (D47, O-23: ninguna ruta de gestion lo admite sin decision). */
const MANAGER_ROLES: readonly UserRole[] = ["owner", "admin"];

const ALERT = { param: "id", model: "Alert" } as const;

const param = (req: Request, name: string): string => String(req.params[name]);

/**
 * Alertas de gestion (arquitectura «Alertas, reportes, importacion y ajustes del modulo»; L21). Paths relativos a
 * `/api/v1/management`; el registro de gestion impone autenticacion, rol, suscripcion y `requireFeature('management')`. Las alertas
 * NO se crean ni se editan por la API: las calcula el job `management-alerts`. El usuario las lee y las descarta.
 *
 *  - `GET /alerts?status&type&severity&page`   O A   lista (mas graves primero)
 *  - `GET /alerts/summary`                     O A   alertas abiertas por severidad y tipo
 *  - `POST /alerts/:id/dismiss`                O A   descarta (reaparece solo si la severidad sube)
 */
export function registerManagementAlertsRoutes(
  routes: ManagementRouteRegistry,
  deps: ManagementAlertsRoutesDeps,
): void {
  const { alerts } = deps;

  routes
    .defineRoute({
      method: "get",
      path: "/alerts",
      roles: MANAGER_ROLES,
      lists: "Alert",
      middlewares: [validateQuery(AlertListQuerySchema)],
      handler: catchAsync(async (_req, res) => {
        sendResponse(
          res,
          200,
          await alerts.list(requireContext(), res.locals.query as AlertListQuery),
        );
      }),
    })
    .defineRoute({
      method: "get",
      path: "/alerts/summary",
      roles: MANAGER_ROLES,
      handler: catchAsync(async (_req, res) => {
        sendResponse(res, 200, await alerts.summary(requireContext()));
      }),
    })
    .defineRoute({
      method: "post",
      path: "/alerts/:id/dismiss",
      roles: MANAGER_ROLES,
      resource: ALERT,
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          200,
          await alerts.dismiss(
            requireContext(),
            { userId: requireSession(res).userId },
            param(req, "id"),
          ),
        );
      }),
    });
}
