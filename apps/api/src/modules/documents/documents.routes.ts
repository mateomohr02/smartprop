import { DocumentListQuerySchema, type DocumentListQuery, type UserRole } from "@smartprop/shared";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { CodedError, validationError } from "../../shared/http/errors.js";
import { requireSession } from "../../shared/http/locals.js";
import { sendResponse } from "../../shared/http/sendResponse.js";
import type { RateLimiter } from "../../shared/ratelimit/rate-limiter.js";
import { rateLimit } from "../../shared/ratelimit/rateLimit.middleware.js";
import { catchAsync } from "../../shared/utils/catchAsync.js";
import { validateQuery } from "../catalog/catalog.http.js";
import type { ManagementRouteRegistry } from "../management/management.registry.js";
import type { DocumentsActor, DocumentsService } from "./documents.service.js";
import { createReceiveDocumentFile } from "./documents.upload.js";
import {
  createUploadSlotGate,
  DEFAULT_UPLOAD_BODY_TIMEOUT_MS,
  DEFAULT_UPLOAD_CONCURRENCY,
  DEFAULT_UPLOADS_PER_TENANT,
  DEFAULT_UPLOADS_PER_USER,
  type DocumentUploadLimits,
} from "./documents.upload-gate.js";

export interface DocumentsRoutesDeps {
  documents: DocumentsService;
  /** Limitador de enlaces (`arquitectura.md`: 30/h por usuario) y de subidas (20/h por usuario). */
  limiter: RateLimiter;
  /** Cupo de subidas simultaneas y plazo del cuerpo (N1). Por defecto: 4 por proceso, 2 por usuario, 2 por tenant, 30 s. */
  uploadLimits?: DocumentUploadLimits;
}

/** Enlaces de descarga que un usuario puede pedir por hora (arquitectura «Limites», D47). */
export const DOCUMENT_LINKS_PER_USER_PER_HOUR = 30;

/** Subidas que un usuario puede hacer por hora (H3 de la revision de GM2): cada una lleva hasta 10 MB y ocupa conexiones. */
export const DOCUMENT_UPLOADS_PER_USER_PER_HOUR = 20;

/** Borrar es de owner y admin. Subir, listar y pedir el enlace tambien admiten al `agent`, con la regla del servicio. */
const ADMIN_ROLES: readonly UserRole[] = ["owner", "admin"];
const READ_WRITE_ROLES: readonly UserRole[] = ["owner", "admin", "agent"];

type AsyncHandler = (req: Request, res: Response, next: NextFunction) => unknown;

/**
 * Las rutas que usan el almacen responden `503 STORAGE_NOT_CONFIGURED` CON su codigo cuando no hay credenciales de R2 (arquitectura
 * «Gestion»). El `errorHandler` general quita el `code` de todo 5xx, asi que este caso se responde aca, sin pasar por el: es un
 * estado de configuracion, no un fallo (no va al `ErrorLog`). La respuesta 503 revierte la transaccion del request como cualquier otra.
 */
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
 * Documentos privados (arquitectura «Gestion», «Documentos»; paths relativos a `/api/v1/management`):
 *
 *  - `POST   /documents`            `multipart/form-data` (`file`, `kind`, `ownerType`, `ownerId`) -> 201 `DocumentDto`
 *  - `GET    /documents`            `?ownerType&ownerId` -> `DocumentDto[]` (solo `available`)
 *  - `GET    /documents/:id/link`   -> `SignedLinkDto` (URL firmada de 5 minutos, descarga forzada; `AuditLog`)
 *  - `DELETE /documents/:id`        -> 204 (borrado logico; el objeto se borra a los 7 dias)
 *
 * Roles: `owner` y `admin` en todo; el `agent` solo ve y sube documentos de un contrato (`ownerType = lease_contract`; subir: `kind = contract`;
 * ver y pedir el enlace: sin `identity`), y no borra. La regla vive en el servicio (403). Ninguna ruta acepta una clave de objeto ni devuelve una (SEC-25, SEC-39). Un dueño o documento de otro tenant: 404.
 */
export function registerDocumentsRoutes(
  routes: ManagementRouteRegistry,
  deps: DocumentsRoutesDeps,
): void {
  const { documents, limiter } = deps;
  // Una sola instancia por proceso: los contadores del cupo viven en el cierre de estos middlewares.
  const uploadSlot = createUploadSlotGate({
    concurrency: deps.uploadLimits?.concurrency ?? DEFAULT_UPLOAD_CONCURRENCY,
    perUser: deps.uploadLimits?.perUser ?? DEFAULT_UPLOADS_PER_USER,
    perTenant: deps.uploadLimits?.perTenant ?? DEFAULT_UPLOADS_PER_TENANT,
  });
  const receiveFile = createReceiveDocumentFile({
    bodyTimeoutMs: deps.uploadLimits?.bodyTimeoutMs ?? DEFAULT_UPLOAD_BODY_TIMEOUT_MS,
  });
  const id = (req: Request): string => String(req.params.id);
  const actor = (res: Response): DocumentsActor => {
    const { userId, role } = requireSession(res);
    return { userId, role };
  };

  routes
    .defineRoute({
      method: "post",
      path: "/documents",
      roles: READ_WRITE_ROLES,
      middlewares: [
        // Primero el cupo (N1): ANTES de leer el cuerpo y sin gastar el tope por hora de quien se rechaza; se libera al cerrar la respuesta o la conexion.
        uploadSlot,
        // ANTES de leer el cuerpo: un usuario que agoto su cupo no hace bufferizar 10 MB mas.
        rateLimit({
          limiter,
          limit: DOCUMENT_UPLOADS_PER_USER_PER_HOUR,
          windowMs: 3_600_000,
          keys: (req) => [
            { scope: "management:document-upload:user", value: req.res?.locals.session?.userId },
          ],
        }),
        // Plazo de 30 s para recibir el cuerpo (408 si vence).
        receiveFile,
      ],
      handler: withStorageErrors(async (req, res) => {
        const file = res.locals.documentFile;
        if (!file) throw validationError([{ field: "file", message: "Falta el archivo" }]);
        sendResponse(res, 201, await documents.upload(actor(res), req.body, file));
      }),
    })
    .defineRoute({
      method: "get",
      path: "/documents",
      roles: READ_WRITE_ROLES,
      lists: "Document",
      middlewares: [validateQuery(DocumentListQuerySchema)],
      handler: catchAsync(async (_req, res) => {
        sendResponse(
          res,
          200,
          await documents.list(actor(res), res.locals.query as DocumentListQuery),
        );
      }),
    })
    .defineRoute({
      method: "get",
      path: "/documents/:id/link",
      roles: READ_WRITE_ROLES,
      resource: { param: "id", model: "Document" },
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
        sendResponse(res, 200, await documents.link(actor(res), id(req)));
      }),
    })
    .defineRoute({
      method: "delete",
      path: "/documents/:id",
      roles: ADMIN_ROLES,
      resource: { param: "id", model: "Document" },
      handler: catchAsync(async (req, res) => {
        await documents.remove(actor(res), id(req));
        res.status(204).end();
      }),
    });
}
