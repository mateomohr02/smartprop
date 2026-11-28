import {
  InstallmentLinesReplaceSchema,
  InstallmentListQuerySchema,
  ReversalSchema,
  type InstallmentLinesReplace,
  type InstallmentListQuery,
  type Reversal,
  type UserRole,
} from "@smartprop/shared";
import type { Request } from "express";
import { requireSession } from "../../shared/http/locals.js";
import { sendResponse } from "../../shared/http/sendResponse.js";
import { requireContext } from "../../shared/tenancy/index.js";
import { catchAsync } from "../../shared/utils/catchAsync.js";
import { validateQuery } from "../catalog/catalog.http.js";
import type { ManagementRouteRegistry } from "../management/management.registry.js";
import type { InstallmentActor, InstallmentsService } from "./installments.service.js";

export interface InstallmentsRoutesDeps {
  installments: InstallmentsService;
}

const ALL_ROLES: readonly UserRole[] = ["owner", "admin", "agent"];
const MANAGER_ROLES: readonly UserRole[] = ["owner", "admin"];

const INSTALLMENT = { param: "id", model: "Installment" } as const;

const param = (req: Request, name: string): string => String(req.params[name]);

function actorOf(res: Parameters<typeof requireSession>[0]): InstallmentActor {
  const session = requireSession(res);
  return { userId: session.userId, role: session.role };
}

/**
 * Cuotas (arquitectura «Gestion», «Cuotas»). Paths relativos a `/api/v1/management`; el registro de gestion impone autenticacion,
 * rol, suscripcion y `requireFeature('management')`. Las cuotas NO se crean por la API: las genera el job `installments-generate`
 * (L15); el usuario completa los borradores, los emite y los descarta. El estado «vencida» se deduce con `Tenant.timezone`.
 *
 *  - `GET /installments`              O A G   lista (`contractId`, `status`, `period`, `overdue`, `page`)
 *  - `GET /installments/:id`          O A G   detalle con sus lineas
 *  - `PUT /installments/:id/lines`    O A G   reemplaza las lineas de un borrador (409 `INVALID_TRANSITION` si no lo es)
 *  - `POST /installments/:id/issue`   O A     emite un borrador completo: asiento A (409 si no es borrador; 422 si falta un monto o
 *                                             el total no llega a 1)
 *  - `POST /installments/:id/void`    O A     descarta un borrador (`draft → void`, sin asiento); anular una emitida es L22 (GM4-06)
 */
export function registerInstallmentsRoutes(
  routes: ManagementRouteRegistry,
  deps: InstallmentsRoutesDeps,
): void {
  const { installments } = deps;

  routes
    .defineRoute({
      method: "get",
      path: "/installments",
      roles: ALL_ROLES,
      lists: "Installment",
      middlewares: [validateQuery(InstallmentListQuerySchema)],
      handler: catchAsync(async (_req, res) => {
        sendResponse(
          res,
          200,
          await installments.list(requireContext(), res.locals.query as InstallmentListQuery),
        );
      }),
    })
    .defineRoute({
      method: "get",
      path: "/installments/:id",
      roles: ALL_ROLES,
      resource: INSTALLMENT,
      handler: catchAsync(async (req, res) => {
        sendResponse(res, 200, await installments.get(requireContext(), param(req, "id")));
      }),
    })
    .defineRoute({
      method: "put",
      path: "/installments/:id/lines",
      roles: ALL_ROLES,
      resource: INSTALLMENT,
      body: InstallmentLinesReplaceSchema,
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          200,
          await installments.replaceLines(
            requireContext(),
            actorOf(res),
            param(req, "id"),
            req.body as InstallmentLinesReplace,
          ),
        );
      }),
    })
    .defineRoute({
      method: "post",
      path: "/installments/:id/issue",
      roles: MANAGER_ROLES,
      resource: INSTALLMENT,
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          200,
          await installments.issue(requireContext(), actorOf(res), param(req, "id")),
        );
      }),
    })
    .defineRoute({
      method: "post",
      path: "/installments/:id/void",
      roles: MANAGER_ROLES,
      resource: INSTALLMENT,
      body: ReversalSchema,
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          200,
          await installments.voidDraft(
            requireContext(),
            actorOf(res),
            param(req, "id"),
            req.body as Reversal,
          ),
        );
      }),
    });
}
