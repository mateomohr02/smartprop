// Modulo `management-imports` (D47, GM6, I15, L20): importacion desde planilla. Parte 1 (GM6-03): plantilla, lectura de CSV y `.xlsx`
// sin formulas, validacion, vista previa, cancelar y vencer. Confirmar y aplicar es de GM6-04.
export {
  createManagementImportsService,
  type ImportActor,
  type ManagementImportsService,
  type ManagementImportsServiceDeps,
} from "./management-imports.service.js";
export {
  IMPORT_UPLOAD_RATE_SCOPE,
  registerManagementImportsRoutes,
  type ManagementImportsRoutesDeps,
} from "./management-imports.routes.js";
export { DEFAULT_IMPORT_BODY_TIMEOUT_MS } from "./management-imports.upload.js";
export { renderImportTemplate, renderImportTemplateXlsx } from "./management-imports.template.js";
export { parseImportFile } from "./management-imports.parse.js";
export type { ImportRawRow, ImportRawSheet } from "./management-imports.parse-sheet.js";
export {
  importDuplicateFile,
  importFileInvalid,
  importFileTooLarge,
  importInvalidTransition,
} from "./management-imports.errors.js";
// --- GM6-04 --- confirmar y aplicar en el worker (todo o nada)
export {
  classifyApplyError,
  createImportApplier,
  type ApplyOutcome,
  type ImportApplier,
  type ImportApplierDeps,
} from "./management-imports.apply.js";
export {
  planOpeningEntries,
  type OpeningAccountRef,
  type OpeningLine,
  type OpeningPlan,
  type OpeningPlanInput,
} from "./management-imports.apply-plan.js";
export { ImportApplyError, importExpired, importHasErrors } from "./management-imports.errors.js";
// --- fin GM6-04 ---
