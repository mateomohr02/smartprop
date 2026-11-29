import {
  IMPORT_RATE_LIMIT_PER_HOUR,
  // --- GM6-04 ---
  ImportConfirmSchema,
  type ImportConfirm,
  // --- fin GM6-04 ---
  ImportRowListQuerySchema,
  ImportTemplateQuerySchema,
  type ImportRowListQuery,
  type ImportTemplateQuery,
  type UserRole,
} from "@smartprop/shared";
import type { Request, Response } from "express";
import { requireSession } from "../../shared/http/locals.js";
import { sendResponse } from "../../shared/http/sendResponse.js";
import type { RateLimiter } from "../../shared/ratelimit/rate-limiter.js";
import { rateLimit } from "../../shared/ratelimit/rateLimit.middleware.js";
import { requireContext } from "../../shared/tenancy/index.js";
import { catchAsync } from "../../shared/utils/catchAsync.js";
import { validateQuery } from "../catalog/catalog.http.js";
import { createUploadSlotGate } from "../documents/documents.upload-gate.js";
import type { ManagementRouteRegistry } from "../management/management.registry.js";
import type { ManagementImportsService } from "./management-imports.service.js";
import { renderImportTemplate } from "./management-imports.template.js";
import {
  createReceiveImportFile,
  DEFAULT_IMPORT_BODY_TIMEOUT_MS,
} from "./management-imports.upload.js";

export interface ManagementImportsRoutesDeps {
  imports: ManagementImportsService;
  /** Limitador de subidas (`arquitectura.md`: 10 importaciones por hora y tenant). */
  limiter: RateLimiter;
  /** Cupo de subidas simultaneas y plazo del cuerpo. */
  uploadLimits?: {
    concurrency?: number;
    perUser?: number;
    perTenant?: number;
    bodyTimeoutMs?: number;
  };
}

/** La importacion es de `owner` y `admin`; el `agent` no entra (L20-19, 403). */
const IMPORT_ROLES: readonly UserRole[] = ["owner", "admin"];

export const IMPORT_UPLOAD_RATE_SCOPE = "management:import-upload:tenant";

/** Por defecto: una lectura de 5 MB ocupa CPU y memoria; solo una por proceso a la vez por tenant y dos en total. */
const DEFAULT_CONCURRENCY = 2;
const DEFAULT_PER_USER = 1;
const DEFAULT_PER_TENANT = 1;

const param = (req: Request, name: string): string => String(req.params[name]);

function sendFile(res: Response, file: { body: Buffer; contentType: string; fileName: string }) {
  res.status(200);
  res.setHeader("Content-Type", file.contentType);
  res.setHeader("Content-Disposition", `attachment; filename="${file.fileName}"`);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.send(file.body);
}

/**
 * Importacion desde planilla, parte 1 (arquitectura «Alertas, reportes, importacion y ajustes del modulo»; L20). Paths relativos a
 * `/api/v1/management`; el registro de gestion impone autenticacion, rol, suscripcion y `requireFeature('management')`. Confirmar y
 * aplicar es de GM6-04.
 *
 *  - `GET  /imports/template?format=csv|xlsx`     O A   la plantilla (hojas y columnas de `packages/shared`)
 *  - `POST /imports`                              O A   `multipart/form-data` (`file`) -> 201 `ImportPreviewDto`
 *  - `GET  /imports/:id`                          O A   `ImportJobDto`
 *  - `GET  /imports/:id/rows?status&sheet&page`   O A   filas sin su dato, con sus errores
 *  - `POST /imports/:id/cancel`                   O A   `validated -> cancelled`; vacia el dato de las filas
 *
 * Ninguna ruta acepta un `tenantId` ni un campo de texto en la subida; la importacion de otro tenant es 404. El limite de 10 por hora
 * y tenant se consume ANTES de leer el cuerpo (cada intento cuesta CPU), y el cupo de subidas simultaneas antes que el limite.
 */
export function registerManagementImportsRoutes(
  routes: ManagementRouteRegistry,
  deps: ManagementImportsRoutesDeps,
): void {
  const { imports, limiter } = deps;
  const uploadSlot = createUploadSlotGate({
    concurrency: deps.uploadLimits?.concurrency ?? DEFAULT_CONCURRENCY,
    perUser: deps.uploadLimits?.perUser ?? DEFAULT_PER_USER,
    perTenant: deps.uploadLimits?.perTenant ?? DEFAULT_PER_TENANT,
  });
  const receiveFile = createReceiveImportFile({
    bodyTimeoutMs: deps.uploadLimits?.bodyTimeoutMs ?? DEFAULT_IMPORT_BODY_TIMEOUT_MS,
  });

  routes
    // `/imports/template` va ANTES de `/imports/:id` (si no, `template` se leeria como un id).
    .defineRoute({
      method: "get",
      path: "/imports/template",
      roles: IMPORT_ROLES,
      middlewares: [validateQuery(ImportTemplateQuerySchema)],
      handler: catchAsync(async (_req, res) => {
        const { format } = res.locals.query as ImportTemplateQuery;
        sendFile(res, renderImportTemplate(format));
      }),
    })
    .defineRoute({
      method: "post",
      path: "/imports",
      roles: IMPORT_ROLES,
      middlewares: [
        uploadSlot,
        rateLimit({
          limiter,
          limit: IMPORT_RATE_LIMIT_PER_HOUR,
          windowMs: 3_600_000,
          keys: (req) => [
            {
              scope: IMPORT_UPLOAD_RATE_SCOPE,
              value: req.res?.locals.session?.tenantId ?? undefined,
            },
          ],
        }),
        receiveFile,
      ],
      handler: catchAsync(async (_req, res) => {
        const file = res.locals.importFile;
        if (!file) throw new Error("importFile ausente: receiveImportFile no corrio");
        const { userId } = requireSession(res);
        sendResponse(res, 201, await imports.upload(requireContext(), { userId }, file));
      }),
    })
    .defineRoute({
      method: "get",
      path: "/imports/:id",
      roles: IMPORT_ROLES,
      resource: { param: "id", model: "ImportJob" },
      handler: catchAsync(async (req, res) => {
        sendResponse(res, 200, await imports.get(requireContext(), param(req, "id")));
      }),
    })
    .defineRoute({
      method: "get",
      path: "/imports/:id/rows",
      roles: IMPORT_ROLES,
      resource: { param: "id", model: "ImportJob" },
      middlewares: [validateQuery(ImportRowListQuerySchema)],
      handler: catchAsync(async (req, res) => {
        sendResponse(
          res,
          200,
          await imports.listRows(
            requireContext(),
            param(req, "id"),
            res.locals.query as ImportRowListQuery,
          ),
        );
      }),
    })
    .defineRoute({
      method: "post",
      path: "/imports/:id/cancel",
      roles: IMPORT_ROLES,
      resource: { param: "id", model: "ImportJob" },
      handler: catchAsync(async (req, res) => {
        const { userId } = requireSession(res);
        sendResponse(
          res,
          200,
          await imports.cancel(requireContext(), { userId }, param(req, "id")),
        );
      }),
    })
    // --- GM6-04 ---
    .defineRoute({
      method: "post",
      path: "/imports/:id/confirm",
      roles: IMPORT_ROLES,
      resource: { param: "id", model: "ImportJob" },
      body: ImportConfirmSchema,
      handler: catchAsync(async (req, res) => {
        const { userId } = requireSession(res);
        sendResponse(
          res,
          202,
          await imports.confirm(
            requireContext(),
            { userId },
            param(req, "id"),
            req.body as ImportConfirm,
          ),
        );
      }),
    });
  // --- fin GM6-04 ---
}
