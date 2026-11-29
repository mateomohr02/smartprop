import { z } from "zod";

/**
 * A cargo de quién es un gasto (`Expense.chargedTo`, modelo-datos §8.3.7): `owner` se descuenta de la cuenta `2.1` de
 * cada titular por su porcentaje; `lessee` igual, y además genera el cargo de reintegro en la próxima cuota del
 * contrato; `agency` es un gasto propio de la inmobiliaria (cuenta `5.2`).
 */
export const EXPENSE_CHARGED_TO = ["owner", "lessee", "agency"] as const;
export const ExpenseChargedToSchema = z.enum(
  EXPENSE_CHARGED_TO,
  "El gasto debe tener un responsable válido",
);
export type ExpenseChargedTo = z.infer<typeof ExpenseChargedToSchema>;

/** Categoría de un gasto (`Expense.category`). */
export const EXPENSE_CATEGORIES = [
  "maintenance",
  "repair",
  "taxes",
  "utilities",
  "insurance",
  "other",
] as const;
export const ExpenseCategorySchema = z.enum(
  EXPENSE_CATEGORIES,
  "La categoría del gasto no es válida",
);
export type ExpenseCategory = z.infer<typeof ExpenseCategorySchema>;

/**
 * Estado de un gasto (`Expense.status`): `registered` (asiento de reconocimiento) → `paid` (asiento de pago);
 * `void` desde cualquiera de los dos (si estaba pagado se revierte primero el pago, L19-16).
 */
export const EXPENSE_STATUSES = ["registered", "paid", "void"] as const;
export const ExpenseStatusSchema = z.enum(EXPENSE_STATUSES, "El estado del gasto no es válido");
export type ExpenseStatus = z.infer<typeof ExpenseStatusSchema>;
