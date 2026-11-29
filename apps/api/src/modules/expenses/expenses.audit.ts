import { AuditLogModel } from "../../db/models/audit-log.model.js";
import { requireContext } from "../../shared/tenancy/index.js";

/**
 * Acciones del `AuditLog` de los gastos (D47, GM5-03). `AuditLog.action` es texto libre en la base: estas constantes fijan los
 * nombres. SIN datos personales ni texto libre: solo IDs, codigos de motivo, montos y fechas (ni la descripcion del gasto, que vive en
 * `Expense`, ni nombres de titulares o proveedores).
 */
export const EXPENSES_AUDIT_ACTIONS = {
  created: "management.expense.created",
  paid: "management.expense.paid",
  voided: "management.expense.voided",
} as const;
export type ExpensesAuditAction =
  (typeof EXPENSES_AUDIT_ACTIONS)[keyof typeof EXPENSES_AUDIT_ACTIONS];

export interface ExpensesAuditInput {
  action: ExpensesAuditAction;
  /** Usuario de la sesion que ejecuta la accion. */
  userId: string;
  entityId: string;
  after: Record<string, unknown>;
}

/**
 * Escribe una fila de `AuditLog` en la transaccion del contexto (la misma del gasto: se confirman juntos o ninguno). El `tenantId`
 * sale del contexto, nunca del llamador.
 */
export async function writeExpensesAudit(input: ExpensesAuditInput): Promise<void> {
  const context = requireContext();
  await AuditLogModel.create(
    {
      tenantId: context.tenantId,
      userId: input.userId,
      entity: "Expense",
      entityId: input.entityId,
      action: input.action,
      before: null,
      after: input.after,
    },
    { transaction: context.transaction, returning: false },
  );
}
