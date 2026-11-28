import {
  LedgerTransactionListQuerySchema,
  LesseeStatementQuerySchema,
  OwnerStatementQuerySchema,
  TrialBalanceQuerySchema,
  type LedgerTransactionListQuery,
  type LesseeStatementQuery,
  type OwnerStatementQuery,
  type TrialBalanceQuery,
  type UserRole,
} from "@smartprop/shared";
import type { Request } from "express";
import { sendResponse } from "../../shared/http/sendResponse.js";
import { requireContext } from "../../shared/tenancy/index.js";
import { catchAsync } from "../../shared/utils/catchAsync.js";
import { validateQuery } from "../catalog/catalog.http.js";
import type { ManagementRouteRegistry } from "../management/management.registry.js";
import type { LedgerService } from "./ledger.service.js";
// --- GM4-07 ---
import type { StatementsService } from "./statements.service.js";
// --- fin GM4-07 ---

export interface LedgerRoutesDeps {
  ledger: LedgerService;
  // --- GM4-07 ---
  /** Cuentas corrientes (GM4-07). Sin el, las rutas de `/ledger/statements/**` no se registran. */
  statements?: StatementsService;
  // --- fin GM4-07 ---
}

const READ_ROLES: readonly UserRole[] = ["owner", "admin"];
// --- GM4-07 --- la cuenta corriente del inquilino tambien la ve el agente (arquitectura «Caja y bancos, y libro»: O A G)
// D48 O-53: el libro nunca es del agente (tampoco la cuenta del inquilino); con `agentsCanCollect` ve la deuda del contrato.
const LESSEE_STATEMENT_ROLES: readonly UserRole[] = ["owner", "admin"];
// --- fin GM4-07 ---

/**
 * Lectura del libro (arquitectura «Gestion», «Caja y bancos, y libro»). Declara las rutas (paths relativos a `/api/v1/management`) en el registro de gestion, que impone
 * autenticacion, rol, suscripcion y `requireFeature('management')`; `registerManagementRoutes` la invoca. Ninguna ruta
 * crea ni modifica asientos (`POST /ledger/*` no existe): solo las operaciones de negocio escriben, via `postTransaction()`.
 *
 *  - `GET /ledger/transactions`       libro diario (O A)
 *  - `GET /ledger/transactions/:id`   un asiento con sus movimientos (O A); de otro tenant, 404
 *  - `GET /ledger/trial-balance`      balance de comprobacion (O A)
 *
 *  - `GET /ledger/statements/lessee/:contractId?from&to`          cuenta corriente del inquilino (O A, O-53); contrato ajeno, 404
 *  - `GET /ledger/statements/owner/:personId?currency&from&to`    cuenta corriente del propietario (O A; el agente no ve la
 *                                                                 cuenta del propietario ni sus honorarios, O-46)
 *
 * Las cuentas corrientes (GM4-07) las arma `statements.service` (lectura del libro con una etiqueta por fila). Los movimientos de
 * una caja (`/cash-accounts/:id/movements`) son de `modules/cash`.
 */
export function registerLedgerRoutes(
  routes: ManagementRouteRegistry,
  deps: LedgerRoutesDeps,
): void {
  const { ledger, statements } = deps;
  const id = (req: Request): string => String(req.params.id);

  routes
    .defineRoute({
      method: "get",
      path: "/ledger/transactions",
      roles: READ_ROLES,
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
      path: "/ledger/transactions/:id",
      roles: READ_ROLES,
      resource: { param: "id", model: "LedgerTransaction" },
      handler: catchAsync(async (req, res) => {
        sendResponse(res, 200, await ledger.getTransaction(requireContext(), id(req)));
      }),
    })
    .defineRoute({
      method: "get",
      path: "/ledger/trial-balance",
      roles: READ_ROLES,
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

  // --- GM4-07 --- cuentas corrientes (solo si se inyecta el servicio)
  if (statements) registerStatementRoutes(routes, statements);
  // --- fin GM4-07 ---
}

// --- GM4-07 ---
function registerStatementRoutes(
  routes: ManagementRouteRegistry,
  statements: StatementsService,
): void {
  routes
    .defineRoute({
      method: "get",
      path: "/ledger/statements/lessee/:contractId",
      roles: LESSEE_STATEMENT_ROLES,
      resource: { param: "contractId", model: "LeaseContract" },
      middlewares: [validateQuery(LesseeStatementQuerySchema)],
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          200,
          await statements.lessee(
            requireContext(),
            String(req.params.contractId),
            res.locals.query as LesseeStatementQuery,
          ),
        );
      }),
    })
    .defineRoute({
      method: "get",
      path: "/ledger/statements/owner/:personId",
      roles: READ_ROLES,
      resource: { param: "personId", model: "Person" },
      middlewares: [validateQuery(OwnerStatementQuerySchema)],
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          200,
          await statements.owner(
            requireContext(),
            String(req.params.personId),
            res.locals.query as OwnerStatementQuery,
          ),
        );
      }),
    });
}
// --- fin GM4-07 ---
