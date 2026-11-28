// Generacion de PDF de la gestion (D47): pdfmake, sin navegador. Funciones puras: reciben los datos ya resueltos.
export {
  buildReceiptDefinition,
  renderReceipt,
  RECEIPT_PAYMENT_METHOD_LABELS,
  type ReceiptPdfAllocation,
  type ReceiptPdfData,
} from "./receipt.js";
export { formatAmount, formatDay, formatPeriod } from "./pdf-format.js";
export {
  buildSettlementDefinition,
  renderSettlement,
  SETTLEMENT_LINE_KIND_LABELS,
  type SettlementPdfData,
  type SettlementPdfGroup,
  type SettlementPdfLine,
  type SettlementPdfTotals,
} from "./settlement.js";
