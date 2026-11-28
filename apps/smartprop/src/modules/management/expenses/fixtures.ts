import type { ExpenseDto, ExpenseSummaryDto, LeaseContractSummaryDto } from "@smartprop/shared";

/** Fabricas de gastos para las pruebas. Datos ficticios (nombres inventados, sin datos reales). */
export const uuid = (n: number): string =>
  `00000000-0000-4000-8000-0000000003${String(n).padStart(2, "0")}`;

export const TODAY = "2026-11-20";

const PROPERTY = { id: uuid(2), address: "San Martín 450, Paraná" };
const SUPPLIER = { id: uuid(3), name: "Plomería Rojas" };

export function expenseSummary(
  n: number,
  over: Partial<ExpenseSummaryDto> = {},
): ExpenseSummaryDto {
  return {
    id: uuid(10 + n),
    chargedTo: "owner",
    category: "repair",
    description: `Arreglo de cañería ${n}`,
    amount: 8_500_000,
    currency: "ARS",
    incurredOn: "2026-11-05",
    status: "registered",
    property: PROPERTY,
    contract: null,
    supplier: SUPPLIER,
    paidOn: null,
    createdAt: "2026-11-05T12:00:00.000Z",
    ...over,
  };
}

/** Gasto del propietario con dos titulares 60/40 que suman el monto. */
export function expenseDto(over: Partial<ExpenseDto> = {}): ExpenseDto {
  return {
    ...expenseSummary(1),
    paidCashAccount: null,
    shares: [
      {
        id: uuid(41),
        owner: { id: uuid(4), name: "Luis Ferreyra" },
        amount: 5_100_000,
        settlementId: null,
        voidedAt: null,
      },
      {
        id: uuid(42),
        owner: { id: uuid(5), name: "Marta Ferreyra" },
        amount: 3_400_000,
        settlementId: null,
        voidedAt: null,
      },
    ],
    reimbursement: null,
    voidedAt: null,
    ...over,
  };
}

export function leaseSummary(
  n: number,
  over: Partial<LeaseContractSummaryDto> = {},
): LeaseContractSummaryDto {
  return {
    id: uuid(20 + n),
    number: 7,
    status: "active",
    property: PROPERTY,
    lessee: { id: uuid(6), name: "Carla Gómez" },
    startDate: "2026-01-01",
    endDate: "2027-12-31",
    terminatedOn: null,
    currency: "ARS",
    currentRentAmount: 45_000_000,
    indexType: "none",
    ...over,
  };
}
