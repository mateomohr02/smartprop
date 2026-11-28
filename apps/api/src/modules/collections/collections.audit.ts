import { AuditLogModel } from "../../db/models/audit-log.model.js";
import { requireContext } from "../../shared/tenancy/index.js";

/**
 * Acciones del `AuditLog` de los cobros (D47, GM4-04). `AuditLog.action` es texto libre en la base: estas constantes fijan los
 * nombres. SIN datos personales ni texto libre: solo IDs, codigos de motivo, montos y fechas (ni la referencia del cobro ni la nota
 * de la reversa, que viven en `LeasePayment`).
 */
export const COLLECTIONS_AUDIT_ACTIONS = {
  paymentCreated: "management.payment.created",
  paymentReversed: "management.payment.reversed",
} as const;
export type CollectionsAuditAction =
  (typeof COLLECTIONS_AUDIT_ACTIONS)[keyof typeof COLLECTIONS_AUDIT_ACTIONS];

export interface CollectionsAuditInput {
  action: CollectionsAuditAction;
  /** Usuario de la sesion que ejecuta la accion. */
  userId: string;
  entityId: string;
  after: Record<string, unknown>;
}

/**
 * Escribe una fila de `AuditLog` en la transaccion del contexto (la misma del cobro: se confirman juntos o ninguno). El `tenantId`
 * sale del contexto, nunca del llamador.
 */
export async function writeCollectionsAudit(input: CollectionsAuditInput): Promise<void> {
  const context = requireContext();
  await AuditLogModel.create(
    {
      tenantId: context.tenantId,
      userId: input.userId,
      entity: "LeasePayment",
      entityId: input.entityId,
      action: input.action,
      before: null,
      after: input.after,
    },
    { transaction: context.transaction, returning: false },
  );
}
