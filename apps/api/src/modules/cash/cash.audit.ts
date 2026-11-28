import { AuditLogModel } from "../../db/models/audit-log.model.js";
import { requireContext } from "../../shared/tenancy/index.js";

/** Acciones de `AuditLog` de cajas y bancos (`AuditLog.action` es texto libre). */
export const CASH_AUDIT_ACTIONS = {
  created: "management.cash_account.created",
  updated: "management.cash_account.updated",
} as const;
export type CashAuditAction = (typeof CASH_AUDIT_ACTIONS)[keyof typeof CASH_AUDIT_ACTIONS];

export interface CashAuditInput {
  action: CashAuditAction;
  userId: string;
  entityId: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
}

/**
 * `AuditLog` en la transaccion del contexto (se confirma con el dato o no se confirma). El `tenantId` sale del contexto. SIN datos
 * personales: ni el nombre ni el banco ni los ultimos digitos; solo IDs, clase, custodia, moneda y banderas.
 */
export async function writeCashAudit(input: CashAuditInput): Promise<void> {
  const context = requireContext();
  await AuditLogModel.create(
    {
      tenantId: context.tenantId,
      userId: input.userId,
      entity: "CashAccount",
      entityId: input.entityId,
      action: input.action,
      before: input.before ?? null,
      after: input.after ?? null,
    },
    { transaction: context.transaction, returning: false },
  );
}
