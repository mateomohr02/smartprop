import {
  IdempotencyKeyHeaderSchema,
  LeasePaymentCreateSchema,
  LeasePaymentListQuerySchema,
  LeasePaymentReverseSchema,
  type LeasePaymentCreate,
  type LeasePaymentListQuery,
  type LeasePaymentReverse,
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
import type { CollectionsService, PaymentActor } from "./collections.service.js";

export interface CollectionsRoutesDeps {
  collections: CollectionsService;
}

const ALL_ROLES: readonly UserRole[] = ["owner", "admin", "agent"];
const MANAGER_ROLES: readonly UserRole[] = ["owner", "admin"];

const PAYMENT = { param: "id", model: "LeasePayment" } as const;

const param = (req: Request, name: string): string => String(req.params[name]);

function actorOf(res: Parameters<typeof requireSession>[0]): PaymentActor {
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
 * Cobros de alquiler (arquitectura «Gestion», «Cobros y recibos»). Paths relativos a `/api/v1/management`; el registro de gestion
 * impone autenticacion, rol, suscripcion y `requireFeature('management')`. El agente entra a estas rutas pero el servicio le
 * responde 403 si el dueño no activo `agentsCanCollect`, y nunca le muestra los honorarios (O-46).
 *
 *  - `POST /payments`              O A G*  `Idempotency-Key`: 201 (cobro nuevo) o 200 (reintento identico)
 *  - `GET /payments`               O A G*  lista (`contractId`, `from`, `to`, `status`, `page`)
 *  - `GET /payments/:id`           O A G*  detalle con imputaciones y partes por propietario
 *  - `POST /payments/:id/reverse`  O A     reversa con motivo codificado (L22)
 *
 * (*) con `agentsCanCollect`. El recibo (`GET /payments/:id/receipt`) y su PDF son de GM4-05.
 */
export function registerCollectionsRoutes(
  routes: ManagementRouteRegistry,
  deps: CollectionsRoutesDeps,
): void {
  const { collections } = deps;

  routes
    .defineRoute({
      method: "post",
      path: "/payments",
      roles: ALL_ROLES,
      body: LeasePaymentCreateSchema,
      handler: catchAsync(async (req, res) => {
        const actor = actorOf(res);
        const { payment, created } = await collections.create(
          requireContext(),
          actor,
          idempotencyKeyOf(req),
          req.body as LeasePaymentCreate,
        );
        sendResponse(res, created ? 201 : 200, payment);
      }),
    })
    .defineRoute({
      method: "get",
      path: "/payments",
      roles: ALL_ROLES,
      lists: "LeasePayment",
      middlewares: [validateQuery(LeasePaymentListQuerySchema)],
      handler: catchAsync(async (_req, res) => {
        sendResponse(
          res,
          200,
          await collections.list(
            requireContext(),
            actorOf(res),
            res.locals.query as LeasePaymentListQuery,
          ),
        );
      }),
    })
    .defineRoute({
      method: "get",
      path: "/payments/:id",
      roles: ALL_ROLES,
      resource: PAYMENT,
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          200,
          await collections.get(requireContext(), actorOf(res), param(req, "id")),
        );
      }),
    })
    .defineRoute({
      method: "post",
      path: "/payments/:id/reverse",
      roles: MANAGER_ROLES,
      resource: PAYMENT,
      body: LeasePaymentReverseSchema,
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          200,
          await collections.reverse(
            requireContext(),
            actorOf(res),
            param(req, "id"),
            req.body as LeasePaymentReverse,
          ),
        );
      }),
    });
}
