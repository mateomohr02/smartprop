import type {
  CashAccountDto,
  CashTransferDto,
  CoverageCurrencyDto,
  CoverageDto,
} from "@smartprop/shared";
import { cashAccountDto } from "@/test/management-cash";

/** Fabricas de traspasos y cobertura para las pruebas. Datos ficticios; montos en centavos. */

export const TODAY = "2026-11-20";

/** Cajas de la inmobiliaria: dos de terceros (banco y efectivo) y una propia (banco), todas en pesos. */
export function cashBoxes(): CashAccountDto[] {
  return [
    cashAccountDto(1, {
      name: "Banco terceros",
      kind: "bank",
      custody: "third_party",
      balance: 5_080_500,
    }),
    cashAccountDto(2, { name: "Banco propio", kind: "bank", custody: "own", balance: 1_000_000 }),
    cashAccountDto(3, {
      name: "Efectivo terceros",
      kind: "cash",
      custody: "third_party",
      balance: 200_000,
    }),
    cashAccountDto(4, { name: "Efectivo propio", kind: "cash", custody: "own", balance: 50_000 }),
    cashAccountDto(5, { name: "Caja en dólares", currency: "USD", balance: 10_000 }),
  ];
}

/**
 * Cobertura en pesos con numeros del estilo de CO-03: en cajas de terceros 5.080.500, se debe 4.700.000 a propietarios y
 * 300.000 de honorarios por retirar: excedente 80.500 y retirable 380.500.
 */
export function coverageCurrency(over: Partial<CoverageCurrencyDto> = {}): CoverageCurrencyDto {
  return {
    currency: "ARS",
    cashAccounts: [
      {
        id: cashBoxes()[0]!.id,
        name: "Banco terceros",
        kind: "bank",
        custody: "third_party",
        balance: 5_080_500,
      },
    ],
    thirdPartyCash: 5_080_500,
    liabilities: [
      { code: "2.1", amount: 4_700_000 },
      { code: "2.3", amount: 0 },
      { code: "2.4", amount: 0 },
      { code: "2.7", amount: 300_000 },
    ],
    liabilitiesTotal: 5_000_000,
    surplus: 80_500,
    covered: true,
    deficit: 0,
    feesToWithdraw: 300_000,
    ownFundsInCash: 80_500,
    withdrawable: 380_500,
    ...over,
  };
}

/** Cobertura con deficit: faltan 1.000.000 y no se puede retirar nada, tampoco honorarios (O-61). */
export function deficitCurrency(): CoverageCurrencyDto {
  return coverageCurrency({
    cashAccounts: [
      {
        id: cashBoxes()[0]!.id,
        name: "Banco terceros",
        kind: "bank",
        custody: "third_party",
        balance: 4_000_000,
      },
    ],
    thirdPartyCash: 4_000_000,
    surplus: -1_000_000,
    covered: false,
    deficit: 1_000_000,
    ownFundsInCash: 0,
    withdrawable: 0,
  });
}

export function coverage(...currencies: CoverageCurrencyDto[]): CoverageDto {
  return { currencies };
}

const uuid = (n: number): string =>
  `00000000-0000-4000-8000-0000000002${String(n).padStart(2, "0")}`;

export function transferDto(n: number, over: Partial<CashTransferDto> = {}): CashTransferDto {
  const boxes = cashBoxes();
  return {
    id: uuid(n),
    kind: "between_accounts",
    from: { id: boxes[0]!.id, name: "Banco terceros", kind: "bank", custody: "third_party" },
    to: { id: boxes[2]!.id, name: "Efectivo terceros", kind: "cash", custody: "third_party" },
    currency: "ARS",
    amount: 100_000,
    feesRecognizedAmount: 0,
    ownFundsAmount: 100_000,
    occurredOn: "2026-11-10",
    reference: null,
    status: "posted",
    reversedAt: null,
    createdAt: "2026-11-10T15:00:00.000Z",
    ...over,
  };
}

export function withdrawalDto(n: number, over: Partial<CashTransferDto> = {}): CashTransferDto {
  const boxes = cashBoxes();
  return transferDto(n, {
    kind: "own_funds_withdrawal",
    from: { id: boxes[0]!.id, name: "Banco terceros", kind: "bank", custody: "third_party" },
    to: { id: boxes[1]!.id, name: "Banco propio", kind: "bank", custody: "own" },
    amount: 300_000,
    feesRecognizedAmount: 300_000,
    ownFundsAmount: 0,
    ...over,
  });
}
