// Modulo `receipts` (D47, GM4-05): recibo de un cobro y su PDF (pdfmake) guardado en R2 como `Document`.
export {
  createReceiptsService,
  type ReceiptsActor,
  type ReceiptsService,
  type ReceiptsServiceDeps,
} from "./receipts.service.js";
export { registerReceiptsRoutes, type ReceiptsRoutesDeps } from "./receipts.routes.js";
export { receiptPdfFileName, toReceiptDto } from "./receipts.mapper.js";
