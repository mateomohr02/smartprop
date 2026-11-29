import type {
  ContractDebtDto,
  InstallmentDebtDto,
  LeasePaymentDto,
  LeasePaymentSummaryDto,
} from "@smartprop/shared";
import type { CashAccountOption } from "@/modules/management/leases/types/cash-account";

/** Fabricas de DTOs de cobranzas para las pruebas. Datos ficticios (nombres inventados, sin datos reales). */
export const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const TODAY = "2026-08-20";
export const NOW = "2026-08-20T13:42:00.000Z";

/**
 * Cuota de agosto de 2026 del caso de oro CO-03: alquiler 50.000.000 (500.000,00), vence el 10, punitorio 10 bp por dia.
 * A hoy (2026-08-20) lleva 10 dias de mora: 500.000 de punitorios.
 */
export function debtInstallment(over: Partial<InstallmentDebtDto> = {}): InstallmentDebtDto {
  return {
    installmentId: uuid(21),
    periodMonth: "2026-08-01",
    dueDate: "2026-08-10",
    status: "issued",
    daysOverdue: 10,
    interestFromDate: "2026-08-10",
    lastPaymentOn: null,
    capitalPending: 50_000_000,
    lateFeeUnpaid: 0,
    lateFeeAccrued: 500_000,
    lateFeeDue: 500_000,
    totalDue: 50_500_000,
    lines: [
      {
        id: uuid(31),
        position: 1,
        kind: "rent",
        description: "Alquiler agosto",
        amount: 50_000_000,
        paidAmount: 0,
        pendingAmount: 50_000_000,
      },
    ],
    ...over,
  };
}

/** Cuota de septiembre, todavia no vencida (sin punitorios). */
export function upcomingInstallment(): InstallmentDebtDto {
  return debtInstallment({
    installmentId: uuid(22),
    periodMonth: "2026-09-01",
    dueDate: "2026-09-10",
    daysOverdue: 0,
    interestFromDate: "2026-09-10",
    lateFeeAccrued: 0,
    lateFeeDue: 0,
    totalDue: 50_000_000,
    lines: [
      {
        id: uuid(32),
        position: 1,
        kind: "rent",
        description: "Alquiler septiembre",
        amount: 50_000_000,
        paidAmount: 0,
        pendingAmount: 50_000_000,
      },
    ],
  });
}

export function contractDebt(
  installments: InstallmentDebtDto[] = [debtInstallment()],
  over: Partial<ContractDebtDto> = {},
): ContractDebtDto {
  const capitalPending = installments.reduce((sum, i) => sum + i.capitalPending, 0);
  const lateFeeDue = installments.reduce((sum, i) => sum + i.lateFeeDue, 0);
  return {
    contractId: uuid(1),
    contractNumber: 7,
    currency: "ARS",
    asOf: TODAY,
    lateFeeDailyBp: 10,
    lateFeeDestination: "agency",
    installments,
    capitalPending,
    lateFeeDue,
    totalDue: capitalPending + lateFeeDue,
    ...over,
  };
}

export function bankAccount(n: number, over: Partial<CashAccountOption> = {}): CashAccountOption {
  return {
    id: uuid(80 + n),
    name: `Banco de terceros ${n}`,
    kind: "bank",
    currency: "ARS",
    custody: "third_party",
    isActive: true,
    ...over,
  };
}

export function cashBox(n: number, over: Partial<CashAccountOption> = {}): CashAccountOption {
  return bankAccount(n, { name: `Efectivo de terceros ${n}`, kind: "cash", ...over });
}

const baseSummary = {
  contractId: uuid(1),
  contractNumber: 7,
  property: { id: uuid(2), address: "San Martín 450, Paraná" },
  lessee: { id: uuid(3), name: "Carla Gómez" },
  cashAccountId: uuid(81),
  cashAccountName: "Banco de terceros 1",
  currency: "ARS" as const,
  method: "bank_transfer" as const,
  reference: null,
  createdAt: NOW,
};

export function paymentSummary(
  n: number,
  over: Partial<LeasePaymentSummaryDto> = {},
): LeasePaymentSummaryDto {
  return {
    ...baseSummary,
    id: uuid(100 + n),
    amount: 20_000_000,
    principalAmount: 19_500_000,
    lateFeeAmount: 500_000,
    receivedOn: "2026-08-20",
    status: "posted",
    receipt: {
      id: uuid(200 + n),
      pointOfSale: 1,
      number: 120 + n,
      label: `R 0001-${String(120 + n).padStart(8, "0")}`,
      isVoided: false,
    },
    ...over,
  };
}

/** Cobro 1 de CO-03: 200.000,00 con punitorios 5.000,00 y capital 195.000,00; honorarios 6 % sobre el capital. */
export function paymentDetail(n = 1, over: Partial<LeasePaymentDto> = {}): LeasePaymentDto {
  return {
    ...paymentSummary(n),
    lateFeeDestination: "agency",
    allocations: [
      {
        id: uuid(300),
        installmentId: uuid(21),
        periodMonth: "2026-08-01",
        installmentLineId: null,
        lineKind: null,
        kind: "late_fee",
        amount: 500_000,
      },
      {
        id: uuid(301),
        installmentId: uuid(21),
        periodMonth: "2026-08-01",
        installmentLineId: uuid(31),
        lineKind: "rent",
        kind: "line",
        amount: 19_500_000,
      },
    ],
    ownerShares: [
      {
        id: uuid(400),
        owner: { id: uuid(4), name: "Luis Ferreyra" },
        kind: "collection",
        grossAmount: 19_500_000,
        lateFeeAmount: 0,
        feeAmount: 1_170_000,
        netAmount: 18_330_000,
        settlementId: null,
        voidedAt: null,
      },
    ],
    reversedAt: null,
    reversalReasonCode: null,
    reversalNote: null,
    ...over,
  };
}

export function reversedPayment(): LeasePaymentDto {
  const base = paymentDetail(1);
  return {
    ...base,
    status: "reversed",
    receipt: base.receipt ? { ...base.receipt, isVoided: true } : null,
    reversedAt: "2026-08-21T14:00:00.000Z",
    reversalReasonCode: "wrong_amount",
    reversalNote: "Era la mitad",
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
