import {
  IdempotencyKeyHeaderSchema,
  OwnerPendingQuerySchema,
  SettlementCreateSchema,
  SettlementExclusionsSchema,
  SettlementListQuerySchema,
  SettlementPaySchema,
  SettlementReversePaymentSchema,
  type OwnerPendingQuery,
  type SettlementCreate,
  type SettlementExclusions,
  type SettlementListQuery,
  type SettlementPay,
  type SettlementReversePayment,
  type UserRole,
} from "@smartprop/shared";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { CodedError, validationError } from "../../shared/http/errors.js";
import { requireSession } from "../../shared/http/locals.js";
import { sendResponse } from "../../shared/http/sendResponse.js";
import type { RateLimiter } from "../../shared/ratelimit/rate-limiter.js";
import { rateLimit } from "../../shared/ratelimit/rateLimit.middleware.js";
import { requireContext } from "../../shared/tenancy/index.js";
import { catchAsync } from "../../shared/utils/catchAsync.js";
import { validateQuery } from "../catalog/catalog.http.js";
import { DOCUMENT_LINKS_PER_USER_PER_HOUR } from "../documents/documents.routes.js";
import type { ManagementRouteRegistry } from "../management/management.registry.js";
import type { SettlementsActor, SettlementsService } from "./settlements.service.js";

export interface SettlementsRoutesDeps {
  settlements: SettlementsService;
  /** Limitador de enlaces de descarga (el mismo tope y la misma cuenta que los documentos y los recibos: 30/h por usuario). */
  limiter: RateLimiter;
}

/** Liquidar es de `owner` y `admin`; el `agent` no entra a ninguna ruta (L18-25). */
const MANAGER_ROLES: readonly UserRole[] = ["owner", "admin"];
/** Revertir el pago de una liquidacion es solo del dueño (L18-21). */
const OWNER_ROLES: readonly UserRole[] = ["owner"];

/** Reenvios del email de una liquidacion por usuario, liquidacion y hora (O-68). */
export const SETTLEMENT_RESENDS_PER_USER_PER_HOUR = 5;

const SETTLEMENT = { param: "id", model: "OwnerSettlement" } as const;

const param = (req: Request, name: string): string => String(req.params[name]);

function actorOf(res: Parameters<typeof requireSession>[0]): SettlementsActor {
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

type AsyncHandler = (req: Request, res: Response, next: NextFunction) => unknown;

/** Sin credenciales de R2 la respuesta es 503 CON su codigo (un estado de configuracion, no un fallo). */
function withStorageErrors(fn: AsyncHandler): RequestHandler {
  return catchAsync(async (req, res, next) => {
    try {
      await fn(req, res, next);
    } catch (error) {
      if (error instanceof CodedError && error.code === "STORAGE_NOT_CONFIGURED") {
        res.status(503).json({ status: "error", message: error.message, code: error.code });
        return;
      }
      throw error;
    }
  });
}

/**
 * Liquidaciones a propietarios (arquitectura «Gestion», «Liquidaciones»; paths relativos a `/api/v1/management`). El registro de gestion
 * impone autenticacion, rol, suscripcion y `requireFeature('management')`. Ninguna ruta admite al `agent` (403, L18-25).
 *
 *  - `GET  /owners/:personId/pending`        O A  lo pendiente de un propietario
 *  - `GET  /settlements`                     O A  lista (`ownerPersonId`, `status`, `page`)
 *  - `POST /settlements`                     O A  crea el borrador: 201, o 200 con el que ya habia (L18-01)
 *  - `GET  /settlements/:id`                 O A  detalle (lineas, totales, advertencias)
 *  - `PUT  /settlements/:id/exclusions`      O A  deja items para la proxima (solo borrador)
 *  - `POST /settlements/:id/issue`           O A  numero, partes marcadas, PDF y email
 *  - `POST /settlements/:id/pay`             O A  `Idempotency-Key`: asiento D con caja si el neto es positivo; sin caja si no (O-58)
 *  - `POST /settlements/:id/void`            O A  anula un borrador o una emitida
 *  - `POST /settlements/:id/reverse-payment` O    revierte el pago (O-59)
 *  - `POST /settlements/:id/resend-email`    O A  202; nuevo `OutboxJob`
 *  - `GET  /settlements/:id/pdf`             O A  enlace firmado de 5 minutos
 */
export function registerSettlementsRoutes(
  routes: ManagementRouteRegistry,
  deps: SettlementsRoutesDeps,
): void {
  const { settlements, limiter } = deps;

  routes
    .defineRoute({
      method: "get",
      path: "/owners/:personId/pending",
      roles: MANAGER_ROLES,
      resource: { param: "personId", model: "Person" },
      middlewares: [validateQuery(OwnerPendingQuerySchema)],
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          200,
          await settlements.pending(
            requireContext(),
            param(req, "personId"),
            res.locals.query as OwnerPendingQuery,
          ),
        );
      }),
    })
    .defineRoute({
      method: "get",
      path: "/settlements",
      roles: MANAGER_ROLES,
      lists: "OwnerSettlement",
      middlewares: [validateQuery(SettlementListQuerySchema)],
      handler: catchAsync(async (_req, res) => {
        sendResponse(
          res,
          200,
          await settlements.list(requireContext(), res.locals.query as SettlementListQuery),
        );
      }),
    })
    .defineRoute({
      method: "post",
      path: "/settlements",
      roles: MANAGER_ROLES,
      body: SettlementCreateSchema,
      handler: catchAsync(async (req, res) => {
        const { settlement, created } = await settlements.create(
          requireContext(),
          actorOf(res),
          req.body as SettlementCreate,
        );
        sendResponse(res, created ? 201 : 200, settlement);
      }),
    })
    .defineRoute({
      method: "get",
      path: "/settlements/:id",
      roles: MANAGER_ROLES,
      resource: SETTLEMENT,
      handler: catchAsync(async (req, res) => {
        sendResponse(res, 200, await settlements.get(requireContext(), param(req, "id")));
      }),
    })
    .defineRoute({
      method: "put",
      path: "/settlements/:id/exclusions",
      roles: MANAGER_ROLES,
      resource: SETTLEMENT,
      body: SettlementExclusionsSchema,
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          200,
          await settlements.setExclusions(
            requireContext(),
            actorOf(res),
            param(req, "id"),
            req.body as SettlementExclusions,
          ),
        );
      }),
    })
    .defineRoute({
      method: "post",
      path: "/settlements/:id/issue",
      roles: MANAGER_ROLES,
      resource: SETTLEMENT,
      handler: withStorageErrors(async (req, res) => {
        sendResponse(
          res,
          200,
          await settlements.issue(requireContext(), actorOf(res), param(req, "id")),
        );
      }),
    })
    .defineRoute({
      method: "post",
      path: "/settlements/:id/pay",
      roles: MANAGER_ROLES,
      resource: SETTLEMENT,
      body: SettlementPaySchema,
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          200,
          await settlements.pay(
            requireContext(),
            actorOf(res),
            param(req, "id"),
            idempotencyKeyOf(req),
            req.body as SettlementPay,
          ),
        );
      }),
    })
    .defineRoute({
      method: "post",
      path: "/settlements/:id/void",
      roles: MANAGER_ROLES,
      resource: SETTLEMENT,
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          200,
          await settlements.cancel(requireContext(), actorOf(res), param(req, "id")),
        );
      }),
    })
    .defineRoute({
      method: "post",
      path: "/settlements/:id/reverse-payment",
      roles: OWNER_ROLES,
      resource: SETTLEMENT,
      body: SettlementReversePaymentSchema,
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          200,
          await settlements.reversePayment(
            requireContext(),
            actorOf(res),
            param(req, "id"),
            req.body as SettlementReversePayment,
          ),
        );
      }),
    })
    .defineRoute({
      method: "post",
      path: "/settlements/:id/resend-email",
      roles: MANAGER_ROLES,
      resource: SETTLEMENT,
      // O-68: tope por usuario y liquidacion (cada reenvio manda un email al propietario).
      middlewares: [
        rateLimit({
          limiter,
          limit: SETTLEMENT_RESENDS_PER_USER_PER_HOUR,
          windowMs: 3_600_000,
          keys: (req) => [
            {
              scope: "management:settlement-resend:user-settlement",
              value: `${req.res?.locals.session?.userId ?? ""}:${String(req.params["id"] ?? "")}`,
            },
          ],
        }),
      ],
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          202,
          await settlements.resendEmail(requireContext(), actorOf(res), param(req, "id")),
        );
      }),
    })
    .defineRoute({
      method: "get",
      path: "/settlements/:id/pdf",
      roles: MANAGER_ROLES,
      resource: SETTLEMENT,
      middlewares: [
        rateLimit({
          limiter,
          limit: DOCUMENT_LINKS_PER_USER_PER_HOUR,
          windowMs: 3_600_000,
          keys: (req) => [
            { scope: "management:document-link:user", value: req.res?.locals.session?.userId },
          ],
        }),
      ],
      handler: withStorageErrors(async (req, res) => {
        sendResponse(
          res,
          200,
          await settlements.pdfLink(requireContext(), actorOf(res), param(req, "id")),
        );
      }),
    });
}
