import {
  ContractDebtQuerySchema,
  InstallmentLinesReplaceSchema,
  InstallmentListQuerySchema,
  InstallmentVoidSchema,
  type ContractDebtQuery,
  type InstallmentLinesReplace,
  type InstallmentListQuery,
  type InstallmentVoid,
  type UserRole,
} from "@smartprop/shared";
import type { Request } from "express";
import { requireSession } from "../../shared/http/locals.js";
import { sendResponse } from "../../shared/http/sendResponse.js";
import { requireContext } from "../../shared/tenancy/index.js";
import { catchAsync } from "../../shared/utils/catchAsync.js";
import { validateQuery } from "../catalog/catalog.http.js";
import type { ManagementRouteRegistry } from "../management/management.registry.js";
import type { InstallmentDebtService } from "./installments.debt.js";
import type { InstallmentActor, InstallmentsService } from "./installments.service.js";
import type { InstallmentVoidService } from "./installments.void.js";

export interface InstallmentsRoutesDeps {
  installments: InstallmentsService;
  // --- GM4-06 ---
  /** Deuda del contrato y detalle de la cuota con lo cobrado. */
  debt: InstallmentDebtService;
  /** Anular una cuota (borrador o emitida sin cobros). */
  voids: InstallmentVoidService;
  // --- fin GM4-06 ---
}

// --- GM4-06 ---
const LEASE = { param: "id", model: "LeaseContract" } as const;
// --- fin GM4-06 ---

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
 *  - `GET /installments/:id`          O A G   detalle con sus lineas y lo cobrado (`InstallmentDetailWithCollectionDto`, GM4-06)
 *  - `PUT /installments/:id/lines`    O A G   reemplaza las lineas de un borrador (409 `INVALID_TRANSITION` si no lo es)
 *  - `POST /installments/:id/issue`   O A     emite un borrador completo: asiento A (409 si no es borrador; 422 si falta un monto o
 *                                             el total no llega a 1)
 *  - `POST /installments/:id/void`    O A     anula una cuota (GM4-06): un borrador (`draft → void`, sin asiento) o una emitida sin
 *                                             cobros (reversa del asiento A, L22-09); con cobros, 409 `INSTALLMENT_HAS_PAYMENTS`
 *  - `GET /contracts/:id/debt`        O A G*  deuda del contrato a `asOf` (`ContractDebtDto`, GM4-06); (*) con `agentsCanCollect`
 */
export function registerInstallmentsRoutes(
  routes: ManagementRouteRegistry,
  deps: InstallmentsRoutesDeps,
): void {
  const { installments, debt, voids } = deps;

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
        sendResponse(
          res,
          200,
          await debt.installmentDetail(requireContext(), actorOf(res), param(req, "id")),
        );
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
      body: InstallmentVoidSchema,
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          200,
          await voids.voidInstallment(
            requireContext(),
            actorOf(res),
            param(req, "id"),
            req.body as InstallmentVoid,
          ),
        );
      }),
    })
    // --- GM4-06 ---
    .defineRoute({
      method: "get",
      path: "/contracts/:id/debt",
      roles: ALL_ROLES,
      resource: LEASE,
      middlewares: [validateQuery(ContractDebtQuerySchema)],
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          200,
          await debt.contractDebt(
            requireContext(),
            actorOf(res),
            param(req, "id"),
            res.locals.query as ContractDebtQuery,
          ),
        );
      }),
    });
  // --- fin GM4-06 ---
}
