import {
  CashAccountCreateSchema,
  CashAccountUpdateSchema,
  CashMovementsQuerySchema,
  type CashAccountCreate,
  type CashAccountUpdate,
  type CashMovementsQuery,
  type UserRole,
} from "@smartprop/shared";
import { requireSession } from "../../shared/http/locals.js";
import { sendResponse } from "../../shared/http/sendResponse.js";
import { requireContext } from "../../shared/tenancy/index.js";
import { catchAsync } from "../../shared/utils/catchAsync.js";
import { validateQuery } from "../catalog/catalog.http.js";
import type { ManagementRouteRegistry } from "../management/management.registry.js";
import type { CashService } from "./cash.service.js";

export interface CashRoutesDeps {
  cash: CashService;
}

/** Cajas y bancos son de owner y admin (arquitectura «Gestion»); el `agent` solo lee la lista con `agentsCanCollect` (O-47). */
const ROLES: readonly UserRole[] = ["owner", "admin"];
// --- GM4-03b --- (D48 O-47) el `agent` solo lee la lista, y solo con `agentsCanCollect` (el servicio responde 403 si no).
const LIST_ROLES: readonly UserRole[] = ["owner", "admin", "agent"];
// --- fin GM4-03b ---

const CASH_ACCOUNT = { param: "id", model: "CashAccount" } as const;

/**
 * Cajas y bancos (arquitectura «Gestion», «Caja y bancos, y libro»). Paths relativos a `/api/v1/management`; el registro de gestion
 * impone autenticacion, rol, suscripcion y `requireFeature('management')`.
 *
 *  - `GET /cash-accounts`                 O A (G con `agentsCanCollect`, solo activas)   las cajas con su saldo
 *  - `POST /cash-accounts`                O A   alta (201); 409 `CONFLICT` por nombre activo repetido
 *  - `PUT /cash-accounts/:id`             O A   nombre y estado; 409 `CONFLICT` por nombre repetido o por desactivar con saldo
 *  - `GET /cash-accounts/:id/movements`   O A   movimientos de la caja, paginados (`from`, `to`, `page`, `order` desc por defecto)
 */
export function registerCashRoutes(routes: ManagementRouteRegistry, deps: CashRoutesDeps): void {
  const { cash } = deps;

  routes
    .defineRoute({
      method: "get",
      path: "/cash-accounts",
      roles: LIST_ROLES,
      lists: "CashAccount",
      handler: catchAsync(async (_req, res) => {
        const { role } = requireSession(res);
        sendResponse(res, 200, await cash.list(requireContext(), { role }));
      }),
    })
    .defineRoute({
      method: "post",
      path: "/cash-accounts",
      roles: ROLES,
      body: CashAccountCreateSchema,
      handler: catchAsync(async (req, res) => {
        const { userId } = requireSession(res);
        sendResponse(
          res,
          201,
          await cash.create(requireContext(), { userId }, req.body as CashAccountCreate),
        );
      }),
    })
    .defineRoute({
      method: "put",
      path: "/cash-accounts/:id",
      roles: ROLES,
      resource: CASH_ACCOUNT,
      body: CashAccountUpdateSchema,
      handler: catchAsync(async (req, res) => {
        const { userId } = requireSession(res);
        sendResponse(
          res,
          200,
          await cash.update(
            requireContext(),
            { userId },
            String(req.params.id),
            req.body as CashAccountUpdate,
          ),
        );
      }),
    })
    .defineRoute({
      method: "get",
      path: "/cash-accounts/:id/movements",
      roles: ROLES,
      resource: CASH_ACCOUNT,
      middlewares: [validateQuery(CashMovementsQuerySchema)],
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          200,
          await cash.movements(
            requireContext(),
            String(req.params.id),
            res.locals.query as CashMovementsQuery,
          ),
        );
      }),
    });
}
