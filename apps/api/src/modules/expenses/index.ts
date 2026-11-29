// Modulo `expenses` (D47, GM5-03): gastos del inmueble a cargo del propietario, del inquilino o de la inmobiliaria, con partes por
// titular, reintegro, pago con la custodia correcta y anulacion (L19, L22-11).
export {
  createExpensesService,
  type ExpenseActor,
  type ExpensesService,
  type ExpensesServiceDeps,
} from "./expenses.service.js";
export { registerExpensesRoutes, type ExpensesRoutesDeps } from "./expenses.routes.js";
export {
  createExpensesRepository,
  type ExpensesRepository,
} from "../../db/repositories/management/expenses.repository.js";
