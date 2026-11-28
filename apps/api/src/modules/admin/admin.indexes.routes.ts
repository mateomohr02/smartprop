import {
  IndexListQuerySchema,
  IndexSeriesParamSchema,
  IndexValueParamSchema,
  IndexValueUpsertSchema,
  type IndexListQuery,
  type IndexSeries,
  type IndexValueUpsert,
} from "@smartprop/shared";
import type { Request, RequestHandler } from "express";
import type { Sequelize } from "sequelize";
import type { z } from "zod";
import { createAdminIndexesRepository } from "../../db/repositories/admin-indexes.repository.js";
import type { Clock } from "../../shared/clock/index.js";
import { validationError } from "../../shared/http/errors.js";
import { requireSession } from "../../shared/http/locals.js";
import type { RouteRateLimit, RouteRegistry } from "../../shared/http/route-registry.js";
import { sendResponse } from "../../shared/http/sendResponse.js";
import { catchAsync } from "../../shared/utils/catchAsync.js";
import { validateQuery } from "../catalog/catalog.http.js";
import {
  ADMIN_READ_SCOPE,
  ADMIN_WRITE_SCOPE,
  MINUTE_MS,
  resolveAdminConfig,
  type AdminConfig,
} from "./admin.config.js";
import { createAdminIndexesService, indexValueInvalid } from "./admin.indexes.service.js";

export interface AdminIndexesModuleDeps {
  /** Conexion del rol `app` (las consultas corren en la transaccion `superadmin` del request). */
  sequelize: Sequelize;
  clock: Clock;
  config?: Partial<AdminConfig> | undefined;
}

const INDEX_VALUE_INVALID = "INDEX_VALUE_INVALID";

/**
 * Convierte el fallo de un schema de `packages/shared` en el error de la API: una regla del contrato marcada con
 * `params.code = 'INDEX_VALUE_INVALID'` responde 422 con ESE codigo (L16-05); cualquier otro problema de forma es el
 * `VALIDATION_ERROR` generico.
 */
function indexSchemaError(error: z.ZodError) {
  const coded = error.issues.find(
    (issue) => (issue as { params?: { code?: string } }).params?.code === INDEX_VALUE_INVALID,
  );
  if (coded) return indexValueInvalid(coded.path.join(".") || "valueE6", coded.message);
  return validationError(
    error.issues.map((issue) => ({ field: issue.path.join("."), message: issue.message })),
  );
}

/** `:series` (y `:valueDate`) de la ruta; el resultado queda en `res.locals.indexParams`. */
function validateIndexParams(schema: z.ZodType): RequestHandler {
  return (req, res, next) => {
    const result = schema.safeParse(req.params);
    if (!result.success) {
      next(indexSchemaError(result.error));
      return;
    }
    res.locals.indexParams = result.data;
    next();
  };
}

/** Cuerpo de la carga manual: un `valueE6` invalido es 422 `INDEX_VALUE_INVALID`. */
const validateUpsertBody: RequestHandler = (req: Request, _res, next) => {
  const result = IndexValueUpsertSchema.safeParse(req.body);
  if (!result.success) {
    next(indexSchemaError(result.error));
    return;
  }
  req.body = result.data;
  next();
};

/**
 * Backoffice de indices (B5; GM3-08, D47.4, L16-04..06, SEC-33). Superficie `admin`: JWT `aud=admin`, 2FA completo y rol
 * `superadmin` (el registro monta la cadena y abre la transaccion con `app.role = 'superadmin'` y `app.user_id`). `IndexValue` es
 * global y publico: no hay tenant ni datos personales. Cada carga o correccion deja `AuditLog` sin tenant con solo IDs y valores.
 */
export function registerAdminIndexRoutes(
  registry: RouteRegistry,
  deps: AdminIndexesModuleDeps,
): void {
  const config = resolveAdminConfig(deps.config);
  const indexes = createAdminIndexesService({
    repository: createAdminIndexesRepository(deps.sequelize),
    clock: deps.clock,
  });
  const read: RouteRateLimit = {
    scope: ADMIN_READ_SCOPE,
    limit: config.readPerMinute,
    windowMs: MINUTE_MS,
  };
  const write: RouteRateLimit = {
    scope: ADMIN_WRITE_SCOPE,
    limit: config.writePerMinute,
    windowMs: MINUTE_MS,
  };

  registry
    .defineRoute({
      method: "get",
      path: "/api/v1/admin/indexes/:series",
      surface: "admin",
      rateLimit: read,
      middlewares: [
        validateIndexParams(IndexSeriesParamSchema),
        validateQuery(IndexListQuerySchema),
      ],
      handler: catchAsync(async (_req, res) => {
        const { series } = res.locals.indexParams as { series: IndexSeries };
        sendResponse(res, 200, await indexes.list(series, res.locals.query as IndexListQuery));
      }),
    })
    .defineRoute({
      method: "put",
      path: "/api/v1/admin/indexes/:series/:valueDate",
      surface: "admin",
      rateLimit: write,
      middlewares: [validateIndexParams(IndexValueParamSchema), validateUpsertBody],
      handler: catchAsync(async (req, res) => {
        const { series, valueDate } = res.locals.indexParams as {
          series: IndexSeries;
          valueDate: string;
        };
        sendResponse(
          res,
          200,
          await indexes.upsert(
            requireSession(res),
            series,
            valueDate,
            req.body as IndexValueUpsert,
          ),
          "Valor del índice guardado.",
        );
      }),
    });
}
