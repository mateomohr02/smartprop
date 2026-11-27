import {
  LedgerTransactionListQuerySchema,
  TrialBalanceQuerySchema,
  type LedgerTransactionListQuery,
  type TrialBalanceQuery,
  type UserRole,
} from "@smartprop/shared";
import type { Request } from "express";
import type { RouteRegistry } from "../../shared/http/route-registry.js";
import { sendResponse } from "../../shared/http/sendResponse.js";
import { requireContext } from "../../shared/tenancy/index.js";
import { catchAsync } from "../../shared/utils/catchAsync.js";
import { validateQuery } from "../catalog/catalog.http.js";
import type { LedgerService } from "./ledger.service.js";

export interface LedgerRoutesDeps {
  ledger: LedgerService;
}

/** Prefijo de la API de gestion (arquitectura «Gestion»). */
export const MANAGEMENT_API_PREFIX = "/api/v1/management";
/** Clave de feature que exigen TODAS las rutas de gestion (D47.2). */
export const MANAGEMENT_FEATURE = "management";

const READ_ROLES: readonly UserRole[] = ["owner", "admin"];

/**
 * Lectura del libro (arquitectura «Gestion», «Caja y bancos, y libro»). Declara las rutas en el registro con `feature:
 * 'management'`; NO las monta: el router raiz `modules/management` (GM1-04) y `app.ts` los conecta al integrar. Ninguna ruta
 * crea ni modifica asientos (`POST /ledger/*` no existe): solo las operaciones de negocio escriben, via `postTransaction()`.
 *
 *  - `GET /ledger/transactions`       libro diario (O A)
 *  - `GET /ledger/transactions/:id`   un asiento con sus movimientos (O A); de otro tenant, 404
 *  - `GET /ledger/trial-balance`      balance de comprobacion (O A)
 *
 * Pendientes de otros hitos (dependen de tablas que aun no existen, el registro exige el modelo del recurso por ID): las
 * cuentas corrientes `/ledger/statements/lessee/:contractId` y `/owner/:personId` (GM2, `LeaseContract` y `Person`; el servicio
 * ya expone `lesseeStatement` y `ownerStatement`) y `/cash-accounts/:id/movements` (GM5, modulo `cash`; el servicio expone
 * `accountMovements`).
 */
export function registerLedgerRoutes(registry: RouteRegistry, deps: LedgerRoutesDeps): void {
  const { ledger } = deps;
  const id = (req: Request): string => String(req.params.id);

  registry
    .defineRoute({
      method: "get",
      path: `${MANAGEMENT_API_PREFIX}/ledger/transactions`,
      surface: "panel",
      roles: READ_ROLES,
      feature: MANAGEMENT_FEATURE,
      lists: "LedgerTransaction",
      middlewares: [validateQuery(LedgerTransactionListQuerySchema)],
      handler: catchAsync(async (_req, res) => {
        sendResponse(
          res,
          200,
          await ledger.listTransactions(
            requireContext(),
            res.locals.query as LedgerTransactionListQuery,
          ),
        );
      }),
    })
    .defineRoute({
      method: "get",
      path: `${MANAGEMENT_API_PREFIX}/ledger/transactions/:id`,
      surface: "panel",
      roles: READ_ROLES,
      feature: MANAGEMENT_FEATURE,
      resource: { param: "id", model: "LedgerTransaction" },
      handler: catchAsync(async (req, res) => {
        sendResponse(res, 200, await ledger.getTransaction(requireContext(), id(req)));
      }),
    })
    .defineRoute({
      method: "get",
      path: `${MANAGEMENT_API_PREFIX}/ledger/trial-balance`,
      surface: "panel",
      roles: READ_ROLES,
      feature: MANAGEMENT_FEATURE,
      lists: "LedgerAccount",
      middlewares: [validateQuery(TrialBalanceQuerySchema)],
      handler: catchAsync(async (_req, res) => {
        sendResponse(
          res,
          200,
          await ledger.trialBalance(requireContext(), res.locals.query as TrialBalanceQuery),
        );
      }),
    });
}
