import { AuditLogModel } from "../../db/models/audit-log.model.js";
import { requireContext } from "../../shared/tenancy/index.js";

/**
 * Acciones del `AuditLog` de las liquidaciones (D47, GM5-04). `AuditLog.action` es texto libre en la base: estas constantes fijan los
 * nombres. SIN datos personales ni texto libre: solo IDs, codigos de motivo, montos, numeros y fechas (ni la referencia del pago ni
 * el nombre o el email del propietario).
 */
export const SETTLEMENTS_AUDIT_ACTIONS = {
  created: "management.settlement.created",
  exclusionsReplaced: "management.settlement.exclusions_replaced",
  issued: "management.settlement.issued",
  paid: "management.settlement.paid",
  voided: "management.settlement.voided",
  paymentReversed: "management.settlement.payment_reversed",
  emailResent: "management.settlement.email_resent",
  pdfLinkIssued: "management.settlement.pdf_link_issued",
} as const;
export type SettlementsAuditAction =
  (typeof SETTLEMENTS_AUDIT_ACTIONS)[keyof typeof SETTLEMENTS_AUDIT_ACTIONS];

export interface SettlementsAuditInput {
  action: SettlementsAuditAction;
  /** Usuario de la sesion que ejecuta la accion. */
  userId: string;
  entityId: string;
  after: Record<string, unknown>;
}

/**
 * Escribe una fila de `AuditLog` en la transaccion del contexto (la misma de la liquidacion: se confirman juntos o ninguno). El
 * `tenantId` sale del contexto, nunca del llamador.
 */
export async function writeSettlementsAudit(input: SettlementsAuditInput): Promise<void> {
  const context = requireContext();
  await AuditLogModel.create(
    {
      tenantId: context.tenantId,
      userId: input.userId,
      entity: "OwnerSettlement",
      entityId: input.entityId,
      action: input.action,
      before: null,
      after: input.after,
    },
    { transaction: context.transaction, returning: false },
  );
}
