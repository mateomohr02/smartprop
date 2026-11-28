// Modulo `cash` (D47, GM4-03): cajas y bancos con saldo y movimientos. Traspasos, retiros y cobertura: GM5.
export {
  createCashService,
  type CashActor,
  type CashService,
  type CashServiceDeps,
} from "./cash.service.js";
export { registerCashRoutes, type CashRoutesDeps } from "./cash.routes.js";
export {
  createCashRepository,
  type CashRepository,
} from "../../db/repositories/management/cash.repository.js";
