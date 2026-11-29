// Gestión inmobiliaria v1 (D47). Contratos de la API de gestión (`/api/v1/management`), por dominio. Cada hito
// de gestión suma sus carpetas por *expand*; los enums viven en `../enums/management` (una sola definición).
export * from "./common/index.js";
export * from "./money/index.js";
export * from "./ledger/index.js";
export * from "./settings/index.js";
export * from "./people/index.js";
export * from "./leases/index.js";
export * from "./documents/index.js";
// GM3: cuotas, índices, ajustes, alertas y emails de gestión.
export * from "./indexes/index.js";
export * from "./installments/index.js";
export * from "./adjustments/index.js";
export * from "./alerts/index.js";
export * from "./emails/index.js";
// GM4: cobranzas, cajas y bancos, cuentas corrientes.
export * from "./payments/index.js";
export * from "./cash/index.js";
export * from "./statements/index.js";
// GM5: gastos, liquidaciones a propietarios y reportes (los traspasos y la cobertura viven en `cash`).
export * from "./expenses/index.js";
export * from "./settlements/index.js";
export * from "./reports/index.js";
// GM6: importación desde planilla, conteos del backoffice y resumen del panel.
export * from "./imports/index.js";
export * from "./stats/index.js";
