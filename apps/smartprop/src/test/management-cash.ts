import type {
  CashAccountDto,
  LedgerLineDto,
  LesseeStatementDto,
  OwnerStatementDto,
  StatementLineDto,
  StatementSectionDto,
} from "@smartprop/shared";

/** Fabricas de DTOs de cajas y cuentas corrientes para las pruebas. Datos ficticios. */
export const uuid = (n: number): string =>
  `00000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`;

export function cashAccountDto(n: number, over: Partial<CashAccountDto> = {}): CashAccountDto {
  return {
    id: uuid(n),
    name: `Caja ${n}`,
    kind: "cash",
    custody: "third_party",
    currency: "ARS",
    bankName: null,
    accountLast4: null,
    isActive: true,
    ledgerAccountCode: "1.1",
    balance: 1_500_000,
    createdAt: "2026-11-01T12:00:00.000Z",
    ...over,
  };
}

export function ledgerLine(n: number, over: Partial<LedgerLineDto> = {}): LedgerLineDto {
  return {
    transactionId: uuid(40 + n),
    lineNo: 1,
    occurredOn: "2026-11-10",
    kind: "lease_payment",
    source: { type: "lease_payment", id: uuid(60 + n) },
    direction: "debit",
    amount: 45_000_000,
    currency: "ARS",
    createdAt: "2026-11-10T15:00:00.000Z",
    ...over,
  };
}

export function statementLine(n: number, over: Partial<StatementLineDto> = {}): StatementLineDto {
  return {
    ...ledgerLine(n),
    balanceAfter: 45_000_000,
    label: `Cuota 0${n}/2026`,
    ...over,
  };
}

export function statementSection(
  over: Partial<StatementSectionDto> = {},
  accountOver: Partial<StatementSectionDto["account"]> = {},
): StatementSectionDto {
  return {
    account: {
      id: uuid(80),
      code: "1.4",
      name: "Deudores por alquileres",
      type: "asset",
      normalBalance: "debit",
      currency: "ARS",
      personId: null,
      contractId: uuid(1),
      cashAccountId: null,
      subjectLabel: "Contrato 7",
      isActive: true,
      ...accountOver,
    },
    openingBalance: 0,
    totalDebit: 45_000_000,
    totalCredit: 45_000_000,
    closingBalance: 0,
    lines: [
      statementLine(1, { direction: "debit", amount: 45_000_000, balanceAfter: 45_000_000 }),
      statementLine(2, {
        direction: "credit",
        amount: 45_000_000,
        balanceAfter: 0,
        kind: "lease_payment",
        label: "Cobro R 0001-00000123",
      }),
    ],
    ...over,
  };
}

export function lesseeStatement(over: Partial<LesseeStatementDto> = {}): LesseeStatementDto {
  return {
    from: "2026-11-01",
    to: "2026-11-30",
    currency: "ARS",
    contract: {
      id: uuid(1),
      number: 7,
      property: { id: uuid(2), address: "San Martín 450, Paraná" },
      lessee: { id: uuid(3), name: "Carla Gómez" },
    },
    sections: [statementSection()],
    balanceDue: 0,
    ...over,
  };
}

export function ownerStatement(over: Partial<OwnerStatementDto> = {}): OwnerStatementDto {
  return {
    from: "2026-11-01",
    to: "2026-11-30",
    currency: "ARS",
    owner: { id: uuid(4), name: "Luis Ferreyra" },
    sections: [
      statementSection(
        { closingBalance: 27_000_000, openingBalance: 0 },
        { id: uuid(81), code: "2.1", name: "Propietarios a liquidar", normalBalance: "credit" },
      ),
    ],
    payable: 27_000_000,
    ...over,
  };
}
