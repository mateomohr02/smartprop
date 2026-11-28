// Cajas y bancos (D47, GM4): cuenta del plan por caja, schemas de entrada y DTOs con saldo.
export * from "./cash-rules.js";
export * from "./cash.schema.js";
export * from "./cash.dto.js";
// GM5 (D47): traspasos entre cajas, retiro de fondos propios (asiento E) y cobertura de terceros.
export * from "./coverage.js";
export * from "./transfer-rules.js";
export * from "./transfer.schema.js";
export * from "./transfer.dto.js";
