import type {
  AlertDto,
  AlertSummaryDto,
  InstallmentDetailDto,
  InstallmentLineDto,
  InstallmentSummaryDto,
  RentAdjustmentDetailDto,
  RentAdjustmentSummaryDto,
} from "@smartprop/shared";

/** Fabricas de DTOs de cuotas, ajustes y alertas (GM3) para las pruebas. Datos ficticios, sin datos reales. */
export const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const NOW = "2026-11-13T13:42:00.000Z";

export function installmentSummary(
  n: number,
  over: Partial<InstallmentSummaryDto> = {},
): InstallmentSummaryDto {
  return {
    id: uuid(20 + n),
    contractId: uuid(1),
    contractNumber: 7,
    property: { id: uuid(2), address: "San Martín 450, Paraná" },
    lessee: { id: uuid(3), name: "Carla Gómez" },
    periodMonth: "2026-11-01",
    dueDate: "2026-11-10",
    status: "issued",
    reviewReason: null,
    currency: "ARS",
    totalAmount: 45_000_000,
    paidAmount: 0,
    balanceAmount: 45_000_000,
    isOverdue: false,
    daysOverdue: 0,
    ...over,
  } as InstallmentSummaryDto;
}

export function line(n: number, over: Partial<InstallmentLineDto> = {}): InstallmentLineDto {
  return {
    id: uuid(40 + n),
    position: n,
    kind: "rent",
    description: "Alquiler",
    amount: 45_000_000,
    templateId: null,
    reimbursesExpenseId: null,
    ...over,
  };
}

export function installmentDetail(
  n: number,
  over: Partial<InstallmentDetailDto> = {},
): InstallmentDetailDto {
  return {
    ...installmentSummary(n),
    lines: [line(1)],
    interestFromDate: "2026-11-10",
    lateFeeUnpaid: 0,
    issuedAt: NOW,
    voidedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  } as InstallmentDetailDto;
}

/** Cuota en borrador con una linea variable (expensas) sin monto. */
export function draftInstallment(over: Partial<InstallmentDetailDto> = {}): InstallmentDetailDto {
  return installmentDetail(1, {
    status: "draft",
    reviewReason: "variable_amount",
    totalAmount: 45_000_000,
    balanceAmount: 45_000_000,
    interestFromDate: null,
    issuedAt: null,
    lines: [
      line(1),
      line(2, {
        kind: "expenses",
        description: "Expensas",
        amount: null,
        templateId: uuid(60),
      }),
    ],
    ...over,
  });
}

export function adjustmentSummary(
  n: number,
  over: Partial<RentAdjustmentSummaryDto> = {},
): RentAdjustmentSummaryDto {
  return {
    id: uuid(80 + n),
    contractId: uuid(1),
    contractNumber: 7,
    property: { id: uuid(2), address: "San Martín 450, Paraná" },
    lessee: { id: uuid(3), name: "Carla Gómez" },
    effectivePeriod: "2026-12-01",
    status: "proposed",
    source: "index",
    currency: "ARS",
    previousAmount: 45_000_000,
    newAmount: 47_751_000,
    blocksInstallment: false,
    ...over,
  };
}

/** Ajuste propuesto: factor 1,06118 sobre 450.000,00 -> 477.531,00 (redondeo mitad arriba). */
export function adjustmentDetail(
  n = 1,
  over: Partial<RentAdjustmentDetailDto> = {},
): RentAdjustmentDetailDto {
  return {
    ...adjustmentSummary(n, { newAmount: 47_753_100 }),
    startIndexDate: "2025-12-01",
    startIndexE6: 1_000_000_000,
    endIndexDate: "2026-12-01",
    endIndexE6: 1_061_180_000,
    factorE6: 1_061_180,
    isDecrease: false,
    missingIndexValues: [],
    skipReason: null,
    note: null,
    noticeSentAt: null,
    noticeStatus: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  };
}

export const alertBase = {
  status: "open" as const,
  contract: { id: uuid(1), number: 7 },
  person: null,
  installmentId: null,
  createdAt: NOW,
  updatedAt: NOW,
};

export function overdueAlert(n = 1, over: Partial<AlertDto> = {}): AlertDto {
  return {
    ...alertBase,
    id: uuid(100 + n),
    type: "overdue",
    severity: "critical",
    installmentId: uuid(21),
    data: { daysOverdue: 35, amount: 45_000_000, currency: "ARS" },
    ...over,
  } as AlertDto;
}

export function proposedAlert(n = 2): AlertDto {
  return {
    ...alertBase,
    id: uuid(100 + n),
    type: "adjustment_proposed",
    severity: "warning",
    data: { effectivePeriod: "2026-12-01", daysToPeriod: 4, daysProposed: 9 },
  };
}

export function summaryDto(over: Partial<AlertSummaryDto> = {}): AlertSummaryDto {
  return {
    total: 3,
    bySeverity: { info: 0, warning: 1, critical: 2 },
    byType: {
      overdue: 2,
      adjustment_pending_index: 0,
      adjustment_proposed: 1,
      contract_ending: 0,
      owner_unsettled: 0,
      installment_draft: 0,
      coverage_deficit: 0,
    },
    ...over,
  };
}

export const page = <T>(
  items: T[],
  over: Partial<{ page: number; totalPages: number; total: number }> = {},
) => ({
  items,
  page: 1,
  pageSize: 20,
  total: items.length,
  totalPages: items.length === 0 ? 0 : 1,
  ...over,
});
