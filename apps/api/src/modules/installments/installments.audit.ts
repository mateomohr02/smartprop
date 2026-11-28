import { AuditLogModel } from "../../db/models/audit-log.model.js";
import { requireContext } from "../../shared/tenancy/index.js";
import type { ManagementAuditAction } from "../management/management.audit.js";

export interface InstallmentAuditInput {
  action: ManagementAuditAction;
  /** Usuario de la sesion; `null` si lo hizo el job (L15: `installments-generate`). */
  userId: string | null;
  /** Nombre del modelo afectado (`Installment`, `LeaseContract`). */
  entity: string;
  entityId: string;
  /** Estado anterior (solo IDs, montos, cantidades: sin descripciones ni nombres). */
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
}

/**
 * `AuditLog` de las cuotas en la transaccion del contexto (la misma del dato: se confirman juntos o ninguno). El `tenantId` sale
 * del contexto. SIN datos personales: solo IDs, el periodo, montos y codigos. Aparte de `writeManagementAudit` porque el job no tiene
 * usuario (`userId` nulo).
 */
export async function writeInstallmentAudit(input: InstallmentAuditInput): Promise<void> {
  const context = requireContext();
  await AuditLogModel.create(
    {
      tenantId: context.tenantId,
      userId: input.userId,
      entity: input.entity,
      entityId: input.entityId,
      action: input.action,
      before: input.before ?? null,
      after: input.after ?? null,
    },
    { transaction: context.transaction, returning: false },
  );
}
