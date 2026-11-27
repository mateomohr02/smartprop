import type {
  DocumentDto,
  LeaseContractDetailDto,
  LeaseContractSummaryDto,
} from "@smartprop/shared";
import type { CashAccountOption } from "@/modules/management/leases/types/cash-account";

/** Fabricas de DTOs de contratos para las pruebas. Datos ficticios (nombres inventados, sin datos reales). */
export const uuid = (n: number): string =>
  `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;

export const NOW = "2026-11-13T13:42:00.000Z";

export function leaseDetail(over: Partial<LeaseContractDetailDto> = {}): LeaseContractDetailDto {
  return {
    id: uuid(1),
    number: 7,
    status: "draft",
    regime: "dnu70_2023",
    property: { id: uuid(2), address: "San Martín 450, Paraná" },
    lessee: { id: uuid(3), name: "Carla Gómez" },
    startDate: "2026-12-01",
    endDate: "2028-11-30",
    currency: "ARS",
    baseRentAmount: 45_000_000,
    currentRentAmount: 45_000_000,
    currentRentFrom: null,
    indexType: "none",
    adjustEveryMonths: null,
    indexLagMonths: 0,
    indexLagDays: 0,
    dueDay: 10,
    lateFeeDailyBp: 0,
    lateFeeDestination: "owner",
    adminFeeBp: 0,
    adminFeeBase: "rent",
    firstInstallmentPeriod: null,
    adjustmentAnchor: null,
    depositAmount: 0,
    depositStatus: "none",
    notifyLesseeOfAdjustments: true,
    terminatedOn: null,
    terminationReason: null,
    previousContractId: null,
    activatedAt: null,
    owners: [
      { person: { id: uuid(4), name: "Luis Ferreyra" }, shareBp: 6000 },
      { person: { id: uuid(5), name: "Marta Ferreyra" }, shareBp: 4000 },
    ],
    guarantors: [],
    lineTemplates: [],
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  };
}

export function leaseSummary(
  n: number,
  over: Partial<LeaseContractSummaryDto> = {},
): LeaseContractSummaryDto {
  return {
    id: uuid(n),
    number: n,
    status: "active",
    property: { id: uuid(n + 20), address: `Calle ${n} 100` },
    lessee: { id: uuid(n + 40), name: `Inquilino ${n}` },
    startDate: "2026-01-01",
    endDate: "2027-12-31",
    terminatedOn: null,
    currency: "ARS",
    currentRentAmount: 30_000_000,
    indexType: "icl",
    ...over,
  };
}

export function documentDto(n: number, over: Partial<DocumentDto> = {}): DocumentDto {
  return {
    id: uuid(n + 60),
    kind: "contract",
    ownerType: "lease_contract",
    ownerId: uuid(1),
    fileName: `contrato-${n}.pdf`,
    mimeType: "application/pdf",
    sizeBytes: 250_000,
    status: "available",
    uploadedBy: uuid(90),
    createdAt: NOW,
    ...over,
  };
}

export function cashAccount(n: number, over: Partial<CashAccountOption> = {}): CashAccountOption {
  return {
    id: uuid(n + 80),
    name: `Caja de terceros ${n}`,
    currency: "ARS",
    custody: "third_party",
    isActive: true,
    ...over,
  };
}
