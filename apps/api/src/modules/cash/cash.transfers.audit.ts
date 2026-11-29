import { AuditLogModel } from "../../db/models/audit-log.model.js";
import { requireContext } from "../../shared/tenancy/index.js";

/**
 * Acciones del `AuditLog` de los traspasos (D47, GM5-05). `AuditLog.action` es texto libre en la base: estas constantes fijan los
 * nombres. SIN datos personales ni texto libre: solo IDs, clase, moneda, montos, fechas y codigos (ni la referencia ni los nombres
 * de las cajas).
 */
export const CASH_TRANSFER_AUDIT_ACTIONS = {
  created: "management.cash_transfer.created",
  ownFundsWithdrawn: "management.cash_transfer.own_funds_withdrawn",
  reversed: "management.cash_transfer.reversed",
} as const;
export type CashTransferAuditAction =
  (typeof CASH_TRANSFER_AUDIT_ACTIONS)[keyof typeof CASH_TRANSFER_AUDIT_ACTIONS];

export interface CashTransferAuditInput {
  action: CashTransferAuditAction;
  userId: string;
  entityId: string;
  after: Record<string, unknown>;
}

/** `AuditLog` en la transaccion del contexto (se confirma con el traspaso o no se confirma). El `tenantId` sale del contexto. */
export async function writeCashTransferAudit(input: CashTransferAuditInput): Promise<void> {
  const context = requireContext();
  await AuditLogModel.create(
    {
      tenantId: context.tenantId,
      userId: input.userId,
      entity: "CashTransfer",
      entityId: input.entityId,
      action: input.action,
      before: null,
      after: input.after,
    },
    { transaction: context.transaction, returning: false },
  );
}
