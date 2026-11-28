import {
  CashTransferCreateSchema,
  CashTransferListQuerySchema,
  CashTransferReverseSchema,
  IdempotencyKeyHeaderSchema,
  type CashTransferCreate,
  type CashTransferListQuery,
  type CashTransferReverse,
  type UserRole,
} from "@smartprop/shared";
import type { Request } from "express";
import { validationError } from "../../shared/http/errors.js";
import { requireSession } from "../../shared/http/locals.js";
import { sendResponse } from "../../shared/http/sendResponse.js";
import { requireContext } from "../../shared/tenancy/index.js";
import { catchAsync } from "../../shared/utils/catchAsync.js";
import { validateQuery } from "../catalog/catalog.http.js";
import type { ManagementRouteRegistry } from "../management/management.registry.js";
import type { CashTransferActor, CashTransfersService } from "./cash.transfers.service.js";

export interface CashTransfersRoutesDeps {
  transfers: CashTransfersService;
}

const MANAGER_ROLES: readonly UserRole[] = ["owner", "admin"];
const OWNER_ONLY: readonly UserRole[] = ["owner"];

const CASH_TRANSFER = { param: "id", model: "CashTransfer" } as const;

function actorOf(res: Parameters<typeof requireSession>[0]): CashTransferActor {
  const session = requireSession(res);
  return { userId: session.userId, role: session.role };
}

/** `Idempotency-Key` obligatoria (8 a 100 caracteres visibles): sin ella, 422 `VALIDATION_ERROR` sobre la cabecera. */
function idempotencyKeyOf(req: Request): string {
  const result = IdempotencyKeyHeaderSchema.safeParse(req.headers["idempotency-key"]);
  if (result.success) return result.data;
  throw validationError([
    {
      field: "Idempotency-Key",
      message: result.error.issues[0]?.message ?? "La cabecera Idempotency-Key no es válida",
    },
  ]);
}

/**
 * Traspasos entre cajas, retiro de fondos propios y cobertura (arquitectura «Gestion», «Caja y bancos, y libro»). Paths relativos a
 * `/api/v1/management`; el registro de gestion impone autenticacion, rol, suscripcion y `requireFeature('management')`.
 *
 *  - `POST /cash/transfers`              O A (`own_funds_withdrawal`: solo O; el servicio responde 403 al admin)  `Idempotency-Key`:
 *                                        201 (traspaso nuevo) o 200 (reintento identico)
 *  - `GET /cash/transfers`               O A   lista (`from`, `to`, `page`)
 *  - `POST /cash/transfers/:id/reverse`  O     reversa con motivo codificado (L22-13)
 *  - `GET /cash/coverage`                O A   cobertura de terceros por moneda (INV-07)
 */
export function registerCashTransfersRoutes(
  routes: ManagementRouteRegistry,
  deps: CashTransfersRoutesDeps,
): void {
  const { transfers } = deps;

  routes
    .defineRoute({
      method: "post",
      path: "/cash/transfers",
      roles: MANAGER_ROLES,
      body: CashTransferCreateSchema,
      handler: catchAsync(async (req, res) => {
        const { transfer, created } = await transfers.create(
          requireContext(),
          actorOf(res),
          idempotencyKeyOf(req),
          req.body as CashTransferCreate,
        );
        sendResponse(res, created ? 201 : 200, transfer);
      }),
    })
    .defineRoute({
      method: "get",
      path: "/cash/transfers",
      roles: MANAGER_ROLES,
      lists: "CashTransfer",
      middlewares: [validateQuery(CashTransferListQuerySchema)],
      handler: catchAsync(async (_req, res) => {
        sendResponse(
          res,
          200,
          await transfers.list(requireContext(), res.locals.query as CashTransferListQuery),
        );
      }),
    })
    .defineRoute({
      method: "post",
      path: "/cash/transfers/:id/reverse",
      roles: OWNER_ONLY,
      resource: CASH_TRANSFER,
      body: CashTransferReverseSchema,
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          200,
          await transfers.reverse(
            requireContext(),
            actorOf(res),
            String(req.params.id),
            req.body as CashTransferReverse,
          ),
        );
      }),
    })
    .defineRoute({
      method: "get",
      path: "/cash/coverage",
      roles: MANAGER_ROLES,
      handler: catchAsync(async (_req, res) => {
        sendResponse(res, 200, await transfers.coverage(requireContext()));
      }),
    });
}
