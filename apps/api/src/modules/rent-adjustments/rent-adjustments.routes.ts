import {
  AdjustmentApplySchema,
  AdjustmentListQuerySchema,
  AdjustmentSkipSchema,
  type AdjustmentApply,
  type AdjustmentListQuery,
  type AdjustmentSkip,
  type UserRole,
} from "@smartprop/shared";
import type { Request } from "express";
import { requireSession } from "../../shared/http/locals.js";
import { sendResponse } from "../../shared/http/sendResponse.js";
import { requireContext } from "../../shared/tenancy/index.js";
import { catchAsync } from "../../shared/utils/catchAsync.js";
import { validateQuery } from "../catalog/catalog.http.js";
import type { ManagementRouteRegistry } from "../management/management.registry.js";
import type { AdjustmentActor, RentAdjustmentsService } from "./rent-adjustments.service.js";

export interface RentAdjustmentsRoutesDeps {
  adjustments: RentAdjustmentsService;
}

/** Los ajustes los resuelven `owner` y `admin`; el `agent` no entra (D47, O-23: ninguna ruta de gestion lo admite sin decision). */
const MANAGER_ROLES: readonly UserRole[] = ["owner", "admin"];

const ADJUSTMENT = { param: "id", model: "RentAdjustment" } as const;

const param = (req: Request, name: string): string => String(req.params[name]);

function actorOf(res: Parameters<typeof requireSession>[0]): AdjustmentActor {
  const session = requireSession(res);
  return { userId: session.userId, role: session.role };
}

/**
 * Ajustes de alquiler por indice (arquitectura «Gestion», «Indices y ajustes»; L16). Paths relativos a `/api/v1/management`; el
 * registro de gestion impone autenticacion, rol, suscripcion y `requireFeature('management')`. Los ajustes NO se crean por la API:
 * los crea el job `adjustments-prepare`. El usuario los ve, aplica, omite o revierte.
 *
 *  - `GET /adjustments`                lista (`status`, `contractId`, `page`)
 *  - `GET /adjustments/:id`            detalle y VISTA PREVIA (niveles vigentes, factor, monto anterior y nuevo, aviso si baja)
 *  - `POST /adjustments/:id/apply`     aplicar: con indice (`expected*IndexE6`) o a mano (`manualAmount` + `note`); una baja exige
 *                                      `acknowledgeDecrease`
 *  - `POST /adjustments/:id/skip`      omitir con motivo (el alquiler no cambia)
 *  - `POST /adjustments/:id/revert`    revertir un ajuste aplicado cuya cuota no se emitio
 * Todas: `O A`.
 */
export function registerRentAdjustmentsRoutes(
  routes: ManagementRouteRegistry,
  deps: RentAdjustmentsRoutesDeps,
): void {
  const { adjustments } = deps;

  routes
    .defineRoute({
      method: "get",
      path: "/adjustments",
      roles: MANAGER_ROLES,
      lists: "RentAdjustment",
      middlewares: [validateQuery(AdjustmentListQuerySchema)],
      handler: catchAsync(async (_req, res) => {
        sendResponse(
          res,
          200,
          await adjustments.list(requireContext(), res.locals.query as AdjustmentListQuery),
        );
      }),
    })
    .defineRoute({
      method: "get",
      path: "/adjustments/:id",
      roles: MANAGER_ROLES,
      resource: ADJUSTMENT,
      handler: catchAsync(async (req, res) => {
        sendResponse(res, 200, await adjustments.get(requireContext(), param(req, "id")));
      }),
    })
    .defineRoute({
      method: "post",
      path: "/adjustments/:id/apply",
      roles: MANAGER_ROLES,
      resource: ADJUSTMENT,
      body: AdjustmentApplySchema,
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          200,
          await adjustments.apply(
            requireContext(),
            actorOf(res),
            param(req, "id"),
            req.body as AdjustmentApply,
          ),
        );
      }),
    })
    .defineRoute({
      method: "post",
      path: "/adjustments/:id/skip",
      roles: MANAGER_ROLES,
      resource: ADJUSTMENT,
      body: AdjustmentSkipSchema,
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          200,
          await adjustments.skip(
            requireContext(),
            actorOf(res),
            param(req, "id"),
            req.body as AdjustmentSkip,
          ),
        );
      }),
    })
    .defineRoute({
      method: "post",
      path: "/adjustments/:id/revert",
      roles: MANAGER_ROLES,
      resource: ADJUSTMENT,
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          200,
          await adjustments.revert(requireContext(), actorOf(res), param(req, "id")),
        );
      }),
    });
}
