import { AuditLogModel } from "../../db/models/audit-log.model.js";
import { requireContext } from "../../shared/tenancy/index.js";

/**
 * Acciones del `AuditLog` de la gestion (D47; `AuditLog.action` es texto libre en la base: estas constantes fijan los nombres).
 * `entity` es el nombre del modelo y `entityId` su id (los ajustes, el id del tenant). SIN datos personales: solo IDs, la accion
 * y valores tecnicos (numeros, banderas, rangos).
 */
export const MANAGEMENT_AUDIT_ACTIONS = {
  settingsUpdated: "management.settings.updated",
  documentLinkIssued: "management.document.link_issued",
  documentDeleted: "management.document.deleted",
  ledgerExported: "management.ledger.exported",
  // --- GM5-06 --- exportaciones CSV de morosidad y contratos vigentes (SEC-32): solo filtros y cantidad de filas
  delinquencyExported: "management.delinquency.exported",
  activeContractsExported: "management.active_contracts.exported",
  // --- fin GM5-06 ---
  leaseActivated: "management.lease.activated",
  personCreated: "management.person.created",
  personUpdated: "management.person.updated",
  personFromContact: "management.person.from_contact",
  personArchived: "management.person.archived",
  personUnarchived: "management.person.unarchived",
  propertyOwnersReplaced: "management.property_owners.replaced",
  // leases (GM2-05)
  leaseCreated: "management.lease.created",
  leaseUpdated: "management.lease.updated",
  leaseDeleted: "management.lease.deleted",
  leaseTerminated: "management.lease.terminated",
  leaseOwnersReplaced: "management.lease_owners.replaced",
  leaseGuarantorsReplaced: "management.lease_guarantors.replaced",
  leaseLineTemplatesReplaced: "management.lease_line_templates.replaced",
  leaseDepositReceived: "management.lease.deposit_received",
  leaseDepositReturned: "management.lease.deposit_returned",
  // --- GM3-04 installments ---
  installmentDraftCreated: "management.installment.draft_created",
  installmentLinesReplaced: "management.installment.lines_replaced",
  installmentIssued: "management.installment.issued",
  installmentVoided: "management.installment.voided",
  leaseEnded: "management.lease.ended",
  // --- fin GM3-04 ---
  // --- GM3-05 ---
  adjustmentApplied: "management.rent_adjustment.applied",
  adjustmentSkipped: "management.rent_adjustment.skipped",
  adjustmentReverted: "management.rent_adjustment.reverted",
  // --- fin GM3-05 ---
  // --- GM3-06 ---
  alertDismissed: "management.alert.dismissed",
  // --- fin GM3-06 ---
  // --- GM4-05 ---
  receiptPdfLinkIssued: "management.receipt.pdf_link_issued",
  // --- fin GM4-05 ---
  // --- GM6-03 --- importacion desde planilla: solo conteos (nunca filas, valores ni nombres de archivo)
  importUploaded: "management.import.uploaded",
  importCancelled: "management.import.cancelled",
  // --- fin GM6-03 ---
  // --- GM6-04 --- confirmar y aplicar: solo ids y conteos por hoja (nunca filas, valores ni nombres)
  importConfirmed: "management.import.confirmed",
  importCompleted: "management.import.completed",
  importFailed: "management.import.failed",
  // --- fin GM6-04 ---
} as const;
export type ManagementAuditAction =
  (typeof MANAGEMENT_AUDIT_ACTIONS)[keyof typeof MANAGEMENT_AUDIT_ACTIONS];

export interface ManagementAuditInput {
  action: ManagementAuditAction;
  /** Usuario de la sesion que ejecuta la accion. */
  userId: string;
  /** Nombre del modelo afectado (`ManagementSettings`, `LeaseContract`...). */
  entity: string;
  entityId: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
}

/**
 * Escribe una fila de `AuditLog` en la transaccion del contexto (la misma del dato que audita: se confirman juntos o ninguno).
 * El `tenantId` sale del contexto, nunca del llamador.
 */
export async function writeManagementAudit(input: ManagementAuditInput): Promise<void> {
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
