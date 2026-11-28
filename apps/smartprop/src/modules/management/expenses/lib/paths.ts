/**
 * Rutas de gastos (G9). Viven aca y no en `shared/routes.ts` para no pisar el trabajo en paralelo de otras pantallas; sin
 * el basePath: Next lo agrega solo.
 */
export const EXPENSES_PATH = "/panel/gestion/gastos";
export const EXPENSE_NEW_PATH = `${EXPENSES_PATH}/nuevo`;

/** Detalle de un gasto (partes por propietario, pago y anulacion). */
export function expensePath(expenseId: string): string {
  return `${EXPENSES_PATH}/${expenseId}`;
}
