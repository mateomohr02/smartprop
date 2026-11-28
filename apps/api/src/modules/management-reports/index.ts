// Modulo `management-reports` (D47, GM5-06): morosidad, contratos vigentes y libro diario en CSV (FUN-31, SEC-32). Solo lectura.
export {
  createManagementReportsService,
  LEDGER_EXPORT_BATCH_SIZE,
  type CsvDownload,
  type LedgerCsvSink,
  type LedgerExportActor,
  type LedgerExportResult,
  type ManagementReportsService,
  type ManagementReportsServiceDeps,
} from "./management-reports.service.js";
export {
  LEDGER_EXPORT_RATE_SCOPE,
  registerManagementReportsRoutes,
  type ManagementReportsRoutesDeps,
} from "./management-reports.routes.js";
export {
  buildActiveContractsReport,
  buildDelinquencyRows,
  delinquencyTotals,
  orderDelinquency,
  pageOf,
} from "./management-reports.compute.js";
export {
  createReportsRepository,
  type ReportsRepository,
} from "../../db/repositories/management/reports.repository.js";
