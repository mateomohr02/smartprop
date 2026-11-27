import type {
  ContractLineTemplateDto,
  LeaseContractDetailDto,
  LeaseContractSummaryDto,
} from "@smartprop/shared";
import type {
  LeaseGuarantorRow,
  LeaseOwnerRow,
  LeaseRow,
  LeaseTemplateRow,
} from "../../db/repositories/management/leases.repository.js";

/**
 * Filas -> DTOs de `packages/shared`. Lista blanca: ningun DTO lleva `tenantId`. Los nombres de las personas se arman al leer
 * (join bajo RLS); el contrato no guarda copias.
 */

export function toLeaseSummaryDto(row: LeaseRow): LeaseContractSummaryDto {
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    property: { id: row.propertyId, address: row.propertyAddress },
    lessee: { id: row.lesseeId, name: row.lesseeName },
    startDate: row.startDate,
    endDate: row.endDate,
    terminatedOn: row.terminatedOn,
    currency: row.currency,
    currentRentAmount: row.currentRentAmount,
    indexType: row.indexType,
  };
}

export const toTemplateDto = (row: LeaseTemplateRow): ContractLineTemplateDto => ({
  id: row.id,
  kind: row.kind,
  description: row.description,
  amount: row.amount,
  fromPeriod: row.fromPeriod,
  toPeriod: row.toPeriod,
  reimbursesExpenseId: row.reimbursesExpenseId,
});

export function toLeaseDetailDto(
  row: LeaseRow,
  owners: readonly LeaseOwnerRow[],
  guarantors: readonly LeaseGuarantorRow[],
  templates: readonly LeaseTemplateRow[],
): LeaseContractDetailDto {
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    regime: row.regime,
    property: { id: row.propertyId, address: row.propertyAddress },
    lessee: { id: row.lesseeId, name: row.lesseeName },
    startDate: row.startDate,
    endDate: row.endDate,
    currency: row.currency,
    baseRentAmount: row.baseRentAmount,
    currentRentAmount: row.currentRentAmount,
    currentRentFrom: row.currentRentFrom,
    indexType: row.indexType,
    adjustEveryMonths: row.adjustEveryMonths,
    indexLagMonths: row.indexLagMonths,
    indexLagDays: row.indexLagDays,
    dueDay: row.dueDay,
    lateFeeDailyBp: row.lateFeeDailyBp,
    lateFeeDestination: row.lateFeeDestination,
    adminFeeBp: row.adminFeeBp,
    adminFeeBase: row.adminFeeBase,
    firstInstallmentPeriod: row.firstInstallmentPeriod,
    adjustmentAnchor: row.adjustmentAnchor,
    depositAmount: row.depositAmount,
    depositStatus: row.depositStatus,
    notifyLesseeOfAdjustments: row.notifyLesseeOfAdjustments,
    terminatedOn: row.terminatedOn,
    terminationReason: row.terminationReason,
    previousContractId: row.previousContractId,
    activatedAt: row.activatedAt === null ? null : row.activatedAt.toISOString(),
    owners: owners.map((o) => ({ person: { id: o.personId, name: o.name }, shareBp: o.shareBp })),
    guarantors: guarantors.map((g) => ({ id: g.personId, name: g.name })),
    lineTemplates: templates.map(toTemplateDto),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
