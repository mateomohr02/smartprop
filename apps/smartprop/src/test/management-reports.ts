import type {
  ActiveContractRowDto,
  ActiveContractsReportDto,
  DelinquencyReportDto,
  DelinquencyRowDto,
} from "@smartprop/shared";

/** Fabricas de DTOs de reportes (G13) para las pruebas. Datos ficticios. */
export const uuid = (n: number): string =>
  `00000000-0000-4000-8000-0000000002${String(n).padStart(2, "0")}`;

export function delinquencyRow(
  n: number,
  over: Partial<DelinquencyRowDto> = {},
): DelinquencyRowDto {
  return {
    contractId: uuid(n),
    contractNumber: n,
    property: { id: uuid(50 + n), address: `Calle Falsa ${n}00` },
    lessee: { id: uuid(60 + n), name: `Inquilino ${n}` },
    currency: "ARS",
    oldestDueDate: "2026-09-10",
    daysOverdue: 79,
    overdueInstallments: 2,
    capitalOverdue: 9_000_000,
    lateFeeAccrued: 500_000,
    totalDue: 9_500_000,
    lastPaymentOn: "2026-08-12",
    ...over,
  };
}

export function delinquencyReport(
  items: DelinquencyRowDto[],
  over: Partial<DelinquencyReportDto> = {},
): DelinquencyReportDto {
  return {
    items,
    page: 1,
    pageSize: 20,
    total: items.length,
    totalPages: 1,
    asOf: "2026-11-28",
    minDays: 1,
    currency: null,
    totals: items.length
      ? [
          {
            currency: "ARS",
            contracts: items.length,
            capitalOverdue: items.reduce((s, r) => s + r.capitalOverdue, 0),
            lateFeeAccrued: items.reduce((s, r) => s + r.lateFeeAccrued, 0),
            totalDue: items.reduce((s, r) => s + r.totalDue, 0),
          },
        ]
      : [],
    ...over,
  };
}

export function activeContractRow(
  n: number,
  over: Partial<ActiveContractRowDto> = {},
): ActiveContractRowDto {
  return {
    contractId: uuid(n),
    contractNumber: n,
    property: { id: uuid(50 + n), address: `Avenida Siempreviva ${n}` },
    lessee: { id: uuid(60 + n), name: `Inquilino ${n}` },
    owners: [
      { person: { id: uuid(70 + n), name: "Dueña Uno" }, shareBp: 6000 },
      { person: { id: uuid(80 + n), name: "Dueño Dos" }, shareBp: 4000 },
    ],
    startDate: "2026-03-01",
    endDate: "2028-02-29",
    currency: "ARS",
    currentRentAmount: 45_000_000,
    indexType: "icl",
    adminFeeBp: 500,
    ...over,
  };
}

export function activeContractsReport(rows: ActiveContractRowDto[]): ActiveContractsReportDto {
  return {
    asOf: "2026-11-28",
    currency: null,
    rows,
    totals: rows.length
      ? [
          {
            currency: "ARS",
            contracts: rows.length,
            currentRentTotal: rows.reduce((s, r) => s + r.currentRentAmount, 0),
          },
        ]
      : [],
  };
}
