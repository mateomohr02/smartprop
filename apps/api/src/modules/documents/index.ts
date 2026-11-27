// Modulo `documents` (D47, GM2-06): documentos privados de la gestion en R2, detras de `DocumentStorage`.
export {
  createDocumentsService,
  genericDownloadName,
  type DocumentsService,
  type DocumentsServiceDeps,
} from "./documents.service.js";
export {
  DEFAULT_UPLOAD_BODY_TIMEOUT_MS,
  DEFAULT_UPLOAD_CONCURRENCY,
  DEFAULT_UPLOADS_PER_TENANT,
  DEFAULT_UPLOADS_PER_USER,
  defaultUploadConcurrency,
  type DocumentUploadLimits,
} from "./documents.upload-gate.js";
export {
  DOCUMENT_LINKS_PER_USER_PER_HOUR,
  DOCUMENT_UPLOADS_PER_USER_PER_HOUR,
  registerDocumentsRoutes,
  type DocumentsRoutesDeps,
} from "./documents.routes.js";
export {
  documentNotAvailable,
  documentTooLarge,
  documentTypeNotAllowed,
} from "./documents.errors.js";
