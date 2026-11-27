import { ManagementSettingsUpdateSchema, type ManagementSettingsUpdate } from "@smartprop/shared";
import type { RequestHandler } from "express";
import type { Sequelize } from "sequelize";
import { createManagementSettingsRepository } from "../../db/repositories/management/management-settings.repository.js";
import { requireSession } from "../../shared/http/locals.js";
import { sendResponse } from "../../shared/http/sendResponse.js";
import { catchAsync } from "../../shared/utils/catchAsync.js";
import type { ManagementRouteRegistry } from "../management/management.registry.js";
import { createManagementSettingsService } from "./management-settings.service.js";

export interface ManagementSettingsRoutesDeps {
  sequelize: Sequelize;
}

/**
 * Ajustes del modulo de gestion (`arquitectura.md` «Gestion»): `GET /settings` lo leen `owner` y `admin`; la edicion es solo del
 * `owner`. La fila se crea con los valores por defecto la primera vez que se lee o se edita. El contrato (`packages/shared`) y la
 * arquitectura fijan `PUT`; `PATCH` es el mismo handler (edicion parcial) por compatibilidad con el brief de la tarea.
 */
export function registerManagementSettingsRoutes(
  routes: ManagementRouteRegistry,
  deps: ManagementSettingsRoutesDeps,
): void {
  const service = createManagementSettingsService({
    repository: createManagementSettingsRepository(deps.sequelize),
  });

  const update: RequestHandler = catchAsync(async (req, res) => {
    const changes = req.body as ManagementSettingsUpdate;
    sendResponse(res, 200, await service.update(requireSession(res).userId, changes));
  });

  routes
    .defineRoute({
      method: "get",
      path: "/settings",
      roles: ["owner", "admin"],
      handler: catchAsync(async (_req, res) => {
        sendResponse(res, 200, await service.get());
      }),
    })
    .defineRoute({
      method: "put",
      path: "/settings",
      roles: ["owner"],
      body: ManagementSettingsUpdateSchema,
      handler: update,
    })
    .defineRoute({
      method: "patch",
      path: "/settings",
      roles: ["owner"],
      body: ManagementSettingsUpdateSchema,
      handler: update,
    });
}
