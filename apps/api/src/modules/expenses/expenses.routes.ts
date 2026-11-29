import {
  ExpenseCreateSchema,
  ExpenseListQuerySchema,
  ExpensePaySchema,
  ExpenseVoidSchema,
  IdempotencyKeyHeaderSchema,
  type ExpenseCreate,
  type ExpenseListQuery,
  type ExpensePay,
  type ExpenseVoid,
  type UserRole,
} from "@smartprop/shared";
import type { Request } from "express";
import { validationError } from "../../shared/http/errors.js";
import { requireSession } from "../../shared/http/locals.js";
import { sendResponse } from "../../shared/http/sendResponse.js";
import type { RateLimiter } from "../../shared/ratelimit/rate-limiter.js";
import { rateLimit } from "../../shared/ratelimit/rateLimit.middleware.js";
import { requireContext } from "../../shared/tenancy/index.js";
import { catchAsync } from "../../shared/utils/catchAsync.js";
import { validateQuery } from "../catalog/catalog.http.js";
import type { ManagementRouteRegistry } from "../management/management.registry.js";
import type { ExpenseActor, ExpensesService } from "./expenses.service.js";

export interface ExpensesRoutesDeps {
  expenses: ExpensesService;
  /** Limitador: tope de altas y pagos por usuario y minuto (arquitectura «Gestion», limites de frecuencia). */
  limiter: RateLimiter;
}

/** Registrar y pagar gastos es de owner y admin (arquitectura «Gestion», roles; L19-18: el agent recibe 403). */
const MANAGER_ROLES: readonly UserRole[] = ["owner", "admin"];

/** Cobros y gastos: 60 por minuto y por usuario (arquitectura «Gestion», limites de frecuencia). */
const EXPENSE_WRITES_PER_MINUTE = 60;

const EXPENSE = { param: "id", model: "Expense" } as const;

const param = (req: Request, name: string): string => String(req.params[name]);

function actorOf(res: Parameters<typeof requireSession>[0]): ExpenseActor {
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
 * Gastos del inmueble (arquitectura «Gestion», «Gastos»). Paths relativos a `/api/v1/management`; el registro de gestion impone
 * autenticacion, rol, suscripcion y `requireFeature('management')`. Ninguna ruta admite al `agent`.
 *
 *  - `POST /expenses`           O A  `Idempotency-Key`: 201 (gasto nuevo) o 200 (reintento identico); `payNow?` lo paga en el acto
 *  - `GET /expenses`            O A  lista (`propertyId`, `contractId`, `supplierId`, `status`, `page`)
 *  - `GET /expenses/:id`        O A  detalle con partes por titular y reintegro
 *  - `POST /expenses/:id/pay`   O A  `Idempotency-Key` (obligatoria); repetir el mismo pago devuelve el gasto
 *  - `POST /expenses/:id/void`  O A  anulacion con motivo codificado (L19-15..17, L22-11)
 */
export function registerExpensesRoutes(
  routes: ManagementRouteRegistry,
  deps: ExpensesRoutesDeps,
): void {
  const { expenses, limiter } = deps;

  const writeLimit = () =>
    rateLimit({
      limiter,
      limit: EXPENSE_WRITES_PER_MINUTE,
      windowMs: 60_000,
      keys: (req) => [
        {
          scope: "management:expense-write:user",
          value: req.res?.locals.session?.userId,
        },
      ],
    });

  routes
    .defineRoute({
      method: "post",
      path: "/expenses",
      roles: MANAGER_ROLES,
      body: ExpenseCreateSchema,
      middlewares: [writeLimit()],
      handler: catchAsync(async (req, res) => {
        const { expense, created } = await expenses.create(
          requireContext(),
          actorOf(res),
          idempotencyKeyOf(req),
          req.body as ExpenseCreate,
        );
        sendResponse(res, created ? 201 : 200, expense);
      }),
    })
    .defineRoute({
      method: "get",
      path: "/expenses",
      roles: MANAGER_ROLES,
      lists: "Expense",
      middlewares: [validateQuery(ExpenseListQuerySchema)],
      handler: catchAsync(async (_req, res) => {
        sendResponse(
          res,
          200,
          await expenses.list(requireContext(), res.locals.query as ExpenseListQuery),
        );
      }),
    })
    .defineRoute({
      method: "get",
      path: "/expenses/:id",
      roles: MANAGER_ROLES,
      resource: EXPENSE,
      handler: catchAsync(async (req, res) => {
        sendResponse(res, 200, await expenses.get(requireContext(), param(req, "id")));
      }),
    })
    .defineRoute({
      method: "post",
      path: "/expenses/:id/pay",
      roles: MANAGER_ROLES,
      resource: EXPENSE,
      body: ExpensePaySchema,
      middlewares: [writeLimit()],
      handler: catchAsync(async (req, res) => {
        // Un gasto de otro tenant es 404 antes que cualquier otro error (tambien antes de exigir la cabecera).
        await expenses.assertExists(requireContext(), param(req, "id"));
        // La cabecera es obligatoria como en todo pago; el reintento lo resuelve el estado del gasto (mismo pago -> mismo gasto).
        idempotencyKeyOf(req);
        sendResponse(
          res,
          200,
          await expenses.pay(
            requireContext(),
            actorOf(res),
            param(req, "id"),
            req.body as ExpensePay,
          ),
        );
      }),
    })
    .defineRoute({
      method: "post",
      path: "/expenses/:id/void",
      roles: MANAGER_ROLES,
      resource: EXPENSE,
      body: ExpenseVoidSchema,
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          200,
          await expenses.void(
            requireContext(),
            actorOf(res),
            param(req, "id"),
            req.body as ExpenseVoid,
          ),
        );
      }),
    });
}
