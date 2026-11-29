import type { UserRole } from "@smartprop/shared";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { CodedError } from "../../shared/http/errors.js";
import { requireSession } from "../../shared/http/locals.js";
import { sendResponse } from "../../shared/http/sendResponse.js";
import type { RateLimiter } from "../../shared/ratelimit/rate-limiter.js";
import { rateLimit } from "../../shared/ratelimit/rateLimit.middleware.js";
import { requireContext } from "../../shared/tenancy/index.js";
import { catchAsync } from "../../shared/utils/catchAsync.js";
import { DOCUMENT_LINKS_PER_USER_PER_HOUR } from "../documents/documents.routes.js";
import type { ManagementRouteRegistry } from "../management/management.registry.js";
import type { ReceiptsActor, ReceiptsService } from "./receipts.service.js";

export interface ReceiptsRoutesDeps {
  receipts: ReceiptsService;
  /** Limitador de enlaces de descarga (arquitectura «Limites»: 30/h por usuario, el mismo tope y la misma cuenta que los documentos). */
  limiter: RateLimiter;
}

/** Mismos roles que los cobros: owner y admin; el `agent` solo con `agentsCanCollect` (lo decide el servicio, 403). */
const ROLES: readonly UserRole[] = ["owner", "admin", "agent"];

type AsyncHandler = (req: Request, res: Response, next: NextFunction) => unknown;

/** Igual que en `documents`: sin credenciales de R2 la respuesta es 503 CON su codigo (un estado de configuracion, no un fallo). */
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
 * Recibos (arquitectura «Gestion», «Cobros y recibos»; paths relativos a `/api/v1/management`). El recibo lo crea el cobro
 * (`POST /payments`, GM4-04); aca solo se lee y se pide su PDF.
 *
 *  - `GET /payments/:id/receipt`  O A (G con `agentsCanCollect`)  -> `ReceiptDto`
 *  - `GET /receipts/:id/pdf`      ídem                            -> `SignedLinkDto` (URL firmada de 5 minutos; `AuditLog`)
 *
 * Un cobro o recibo de otro tenant: 404. El `agent` sin `agentsCanCollect`: 403.
 */
export function registerReceiptsRoutes(
  routes: ManagementRouteRegistry,
  deps: ReceiptsRoutesDeps,
): void {
  const { receipts, limiter } = deps;
  const actor = (res: Response): ReceiptsActor => {
    const { userId, role } = requireSession(res);
    return { userId, role };
  };

  routes
    .defineRoute({
      method: "get",
      path: "/payments/:id/receipt",
      roles: ROLES,
      resource: { param: "id", model: "LeasePayment" },
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          200,
          await receipts.getByPayment(requireContext(), actor(res), String(req.params.id)),
        );
      }),
    })
    .defineRoute({
      method: "get",
      path: "/receipts/:id/pdf",
      roles: ROLES,
      resource: { param: "id", model: "Receipt" },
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
          await receipts.link(requireContext(), actor(res), String(req.params.id)),
        );
      }),
    });
}
