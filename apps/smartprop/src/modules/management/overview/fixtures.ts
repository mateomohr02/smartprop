import type {
  CoverageDto,
  ManagementOverviewDto,
  ManagementSettingsDto,
  ManagementStatsDto,
} from "@smartprop/shared";

/** Fabricas para las pruebas de G1, G15 y B4. Datos ficticios. */

export function overviewDto(over: Partial<ManagementOverviewDto> = {}): ManagementOverviewDto {
  return {
    asOf: "2026-11-13",
    period: "2026-11-01",
    activeContracts: 148,
    installments: {
      byStatus: { draft: 3, issued: 61, partial: 14, paid: 66, void: 2 },
      byCurrency: [
        { currency: "ARS", billedAmount: 684_500_000, collectedAmount: 412_050_000 },
        { currency: "USD", billedAmount: 125_000, collectedAmount: 89_000 },
      ],
    },
    overdue: [
      {
        currency: "ARS",
        contracts: 34,
        installments: 41,
        capitalOverdue: 191_530_000,
        lateFeeAccrued: 8_425_000,
      },
    ],
    toSettle: [{ currency: "ARS", owners: 57, amount: 398_245_000 }],
    criticalAlerts: 34,
    ...over,
  };
}

export function emptyOverviewDto(): ManagementOverviewDto {
  return overviewDto({
    activeContracts: 0,
    installments: {
      byStatus: { draft: 0, issued: 0, partial: 0, paid: 0, void: 0 },
      byCurrency: [],
    },
    overdue: [],
    toSettle: [],
    criticalAlerts: 0,
  });
}

export function coverageDto(deficit = 0): CoverageDto {
  const liabilitiesTotal = 418_245_000;
  const cash = deficit > 0 ? liabilitiesTotal - deficit : 450_000_000;
  const surplus = cash - liabilitiesTotal;
  const ownFunds = surplus > 0 ? surplus : 0;
  return {
    currencies: [
      {
        currency: "ARS",
        cashAccounts: [
          {
            id: "00000000-0000-4000-8000-000000000070",
            name: "Caja de terceros",
            kind: "cash",
            custody: "third_party",
            balance: cash,
          },
        ],
        thirdPartyCash: cash,
        liabilities: [
          { code: "2.1", amount: 398_245_000 },
          { code: "2.3", amount: 12_000_000 },
          { code: "2.4", amount: 0 },
          { code: "2.7", amount: 8_000_000 },
        ],
        liabilitiesTotal,
        surplus,
        covered: surplus >= 0,
        deficit: surplus < 0 ? -surplus : 0,
        feesToWithdraw: 8_000_000,
        ownFundsInCash: ownFunds,
        withdrawable: surplus >= 0 ? 8_000_000 + ownFunds : 0,
      },
    ],
  } as CoverageDto;
}

export function settingsDto(over: Partial<ManagementSettingsDto> = {}): ManagementSettingsDto {
  return {
    receiptPointOfSale: 3,
    agentsCanCollect: false,
    unsettledOwnerAlertDays: 40,
    contractEndAlertDays: 90,
    adjustmentLeadDays: 30,
    alertDigestEnabled: true,
    alertsLastRunOn: "2026-11-13",
    adjustmentsLastRunOn: null,
    ...over,
  };
}

export function statsDto(over: Partial<ManagementStatsDto> = {}): ManagementStatsDto {
  return {
    featureEnabled: true,
    stats: {
      peopleCount: 412,
      managedPropertiesCount: 187,
      activeContractsCount: 148,
      documentsCount: 960,
      ledgerTransactionsCount: 5230,
      lastLedgerActivityAt: "2026-11-13T12:10:00.000Z",
      refreshedAt: "2026-11-13T03:00:00.000Z",
    },
    ...over,
  };
}
