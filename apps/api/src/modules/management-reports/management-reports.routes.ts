import {
  ActiveContractsReportQuerySchema,
  DelinquencyReportQuerySchema,
  LEDGER_CSV_EXPORTS_PER_HOUR,
  LedgerCsvQuerySchema,
  type ActiveContractsReportQuery,
  type DelinquencyReportQuery,
  type LedgerCsvQuery,
  type UserRole,
} from "@smartprop/shared";
import type { RequestHandler, Response } from "express";
import { requireSession } from "../../shared/http/locals.js";
import { sendResponse } from "../../shared/http/sendResponse.js";
import { rateLimit, type RateLimiter } from "../../shared/ratelimit/index.js";
import { requireContext } from "../../shared/tenancy/index.js";
import { catchAsync } from "../../shared/utils/catchAsync.js";
import { validateQuery } from "../catalog/catalog.http.js";
import type { ManagementRouteRegistry } from "../management/management.registry.js";
import type {
  CsvDownload,
  LedgerCsvSink,
  ManagementReportsService,
} from "./management-reports.service.js";

export interface ManagementReportsRoutesDeps {
  reports: ManagementReportsService;
  /** Limitador de exportaciones del libro (por tenant y hora). */
  limiter: RateLimiter;
}

/**
 * Los reportes (y el libro diario) son de `owner` y `admin`. El agente no entra a ninguno: el libro nunca es del agente (D48 O-53)
 * y la morosidad y los contratos vigentes llevan nombres, direcciones y montos de toda la cartera.
 */
const REPORT_ROLES: readonly UserRole[] = ["owner", "admin"];

const EXPORT_WINDOW_MS = 3_600_000;
export const LEDGER_EXPORT_RATE_SCOPE = "management:ledger-export:tenant";

/** Cabeceras de una descarga: `attachment`, sin cache y sin que el navegador adivine otro tipo. */
function setCsvHeaders(res: Response, fileName: string): void {
  res.status(200);
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
}

function sendCsv(res: Response, download: CsvDownload): void {
  setCsvHeaders(res, download.fileName);
  res.send(download.body);
}

/**
 * La respuesta HTTP como destino del libro: escribe trozo a trozo y espera el `drain` cuando el socket se llena (contrapresion),
 * asi un cliente lento no acumula el libro en la memoria del servidor. Si el cliente corta, `isClosed` lo avisa y las escrituras
 * resuelven sin hacer nada.
 */
function responseSink(res: Response): LedgerCsvSink {
  return {
    begin: (fileName) => {
      setCsvHeaders(res, fileName);
      res.flushHeaders();
    },
    write: (chunk) => {
      if (res.destroyed || res.writableEnded) return Promise.resolve();
      if (res.write(chunk)) return Promise.resolve();
      return new Promise<void>((resolve) => {
        const done = (): void => {
          res.off("drain", done);
          res.off("close", done);
          resolve();
        };
        res.once("drain", done);
        res.once("close", done);
      });
    },
    isClosed: () => res.destroyed || res.writableEnded,
    end: () => {
      res.end();
    },
  };
}

/**
 * Reportes de gestion (arquitectura «Alertas, reportes, importacion y ajustes del modulo» §Reportes; FUN-31, SEC-32). Paths
 * relativos a `/api/v1/management`; el registro de gestion impone autenticacion, rol, suscripcion y `requireFeature('management')`.
 * Todas son de LECTURA (`GET`): ninguna crea ni modifica asientos.
 *
 *  - `GET /reports/delinquency?asOf&minDays&currency&page&pageSize&order&format=json|csv`   O A   morosidad (`csv`: todo, sin paginar)
 *  - `GET /reports/active-contracts?currency&format=json|csv`                                O A   contratos vigentes
 *  - `GET /reports/ledger.csv?from&to`                                                       O A   libro diario en CSV (streaming)
 *
 * El libro: rango obligatorio de hasta 366 dias (422 si no), tope de `LEDGER_CSV_EXPORTS_PER_HOUR` por hora y tenant (429), y
 * `AuditLog` `management.ledger.exported` con el rango y la cantidad de filas. El limite se consume DESPUES de validar el rango:
 * una consulta invalida no gasta el cupo.
 */
export function registerManagementReportsRoutes(
  routes: ManagementRouteRegistry,
  deps: ManagementReportsRoutesDeps,
): void {
  const { reports, limiter } = deps;
  // UN solo contador de exportaciones por tenant y hora, compartido por el libro y los CSV de morosidad y contratos vigentes.
  const exportLimit = rateLimit({
    limiter,
    limit: LEDGER_CSV_EXPORTS_PER_HOUR,
    windowMs: EXPORT_WINDOW_MS,
    keys: (req) => [
      { scope: LEDGER_EXPORT_RATE_SCOPE, value: req.res?.locals.session?.tenantId ?? undefined },
    ],
  });
  // El JSON no tiene tope; el CSV (lleva nombres de inquilinos) si.
  const limitCsvOnly: RequestHandler = (req, res, next) => {
    if ((res.locals.query as { format?: string }).format === "csv") exportLimit(req, res, next);
    else next();
  };

  routes
    .defineRoute({
      method: "get",
      path: "/reports/delinquency",
      roles: REPORT_ROLES,
      lists: "LeaseContract",
      middlewares: [validateQuery(DelinquencyReportQuerySchema), limitCsvOnly],
      handler: catchAsync(async (_req, res) => {
        const query = res.locals.query as DelinquencyReportQuery;
        if (query.format === "csv") {
          sendCsv(
            res,
            await reports.delinquencyCsv(
              requireContext(),
              { userId: requireSession(res).userId },
              query,
            ),
          );
          return;
        }
        sendResponse(res, 200, await reports.delinquency(requireContext(), query));
      }),
    })
    .defineRoute({
      method: "get",
      path: "/reports/active-contracts",
      roles: REPORT_ROLES,
      lists: "LeaseContract",
      middlewares: [validateQuery(ActiveContractsReportQuerySchema), limitCsvOnly],
      handler: catchAsync(async (_req, res) => {
        const query = res.locals.query as ActiveContractsReportQuery;
        if (query.format === "csv") {
          sendCsv(
            res,
            await reports.activeContractsCsv(
              requireContext(),
              { userId: requireSession(res).userId },
              query,
            ),
          );
          return;
        }
        sendResponse(res, 200, await reports.activeContracts(requireContext(), query));
      }),
    })
    .defineRoute({
      method: "get",
      path: "/reports/ledger.csv",
      roles: REPORT_ROLES,
      lists: "LedgerEntry",
      middlewares: [validateQuery(LedgerCsvQuerySchema), exportLimit],
      handler: catchAsync(async (_req, res) => {
        try {
          await reports.exportLedger(
            requireContext(),
            { userId: requireSession(res).userId },
            res.locals.query as LedgerCsvQuery,
            responseSink(res),
          );
        } catch (error) {
          // Con la descarga ya empezada no se puede cambiar el estado: se corta la conexion (el archivo queda incompleto, no
          // "completo y vacio") y se revierte la transaccion. Antes de la primera escritura es un error normal (500, 422...).
          if (res.headersSent) {
            res.destroy();
            return;
          }
          throw error;
        }
      }),
    });
}
