import { describe, expect, it } from "vitest";
import { collectKeys } from "../../collect-keys.fixtures.js";
import {
  ManagementOverviewDtoSchema,
  ManagementStatsCountsSchema,
  ManagementStatsDtoSchema,
} from "../../index.js";

const NOW = "2026-11-29T12:00:00.000Z";

const counts = {
  peopleCount: 12,
  managedPropertiesCount: 8,
  activeContractsCount: 6,
  documentsCount: 20,
  ledgerTransactionsCount: 140,
  lastLedgerActivityAt: NOW,
  refreshedAt: NOW,
};

describe("ManagementStatsDto: solo conteos para el backoffice (D47.5, SEC-19)", () => {
  it("válido con y sin conteos calculados", () => {
    expect(ManagementStatsDtoSchema.parse({ featureEnabled: true, stats: counts })).toMatchObject({
      featureEnabled: true,
      stats: { peopleCount: 12 },
    });
    expect(ManagementStatsDtoSchema.parse({ featureEnabled: false, stats: null }).stats).toBeNull();
    expect(
      ManagementStatsCountsSchema.parse({ ...counts, lastLedgerActivityAt: null })
        .lastLedgerActivityAt,
    ).toBeNull();
  });

  it("inválido: conteos negativos o decimales, y cualquier clave de más (un nombre, un monto)", () => {
    expect(ManagementStatsCountsSchema.safeParse({ ...counts, peopleCount: -1 }).success).toBe(
      false,
    );
    expect(ManagementStatsCountsSchema.safeParse({ ...counts, documentsCount: 1.5 }).success).toBe(
      false,
    );
    expect(
      ManagementStatsCountsSchema.safeParse({ ...counts, lastLedgerActivityAt: "ayer" }).success,
    ).toBe(false);
    expect(ManagementStatsCountsSchema.safeParse({ ...counts, totalBalance: 100 }).success).toBe(
      false,
    );
    expect(
      ManagementStatsDtoSchema.safeParse({ featureEnabled: true, stats: counts, tenantName: "X" })
        .success,
    ).toBe(false);
  });

  it("no declara ninguna clave de datos personales, importes ni identificadores", () => {
    const keys = collectKeys(ManagementStatsDtoSchema);
    expect(keys.sort()).toEqual(
      [
        "featureEnabled",
        "stats",
        "peopleCount",
        "managedPropertiesCount",
        "activeContractsCount",
        "documentsCount",
        "ledgerTransactionsCount",
        "lastLedgerActivityAt",
        "refreshedAt",
      ].sort(),
    );
    for (const key of keys)
      expect(key).not.toMatch(/name|email|phone|document(?!s)|amount|balance|id$/i);
  });
});

describe("ManagementOverviewDto (G1)", () => {
  const overview = {
    asOf: "2026-11-29",
    period: "2026-11-01",
    activeContracts: 6,
    installments: {
      byStatus: { draft: 1, issued: 3, partial: 1, paid: 1, void: 0 },
      byCurrency: [{ currency: "ARS", billedAmount: 300_000_000, collectedAmount: 100_000_000 }],
    },
    overdue: [
      {
        currency: "ARS",
        contracts: 2,
        installments: 3,
        capitalOverdue: 90_000_000,
        lateFeeAccrued: 1_000_000,
      },
    ],
    toSettle: [{ currency: "ARS", owners: 4, amount: 47_000_000 }],
    criticalAlerts: 2,
  };

  it("válido", () => {
    expect(ManagementOverviewDtoSchema.parse(overview)).toMatchObject({
      activeContracts: 6,
      criticalAlerts: 2,
    });
    expect(
      ManagementOverviewDtoSchema.parse({
        ...overview,
        overdue: [],
        toSettle: [],
        installments: { ...overview.installments, byCurrency: [] },
      }).overdue,
    ).toEqual([]);
  });

  it("inválido: período que no es día 1, estado de cuota desconocido, moneda repetida, monto decimal", () => {
    expect(
      ManagementOverviewDtoSchema.safeParse({ ...overview, period: "2026-11-15" }).success,
    ).toBe(false);
    expect(
      ManagementOverviewDtoSchema.safeParse({
        ...overview,
        installments: {
          ...overview.installments,
          byStatus: { ...overview.installments.byStatus, late: 1 },
        },
      }).success,
    ).toBe(false);
    expect(
      ManagementOverviewDtoSchema.safeParse({
        ...overview,
        toSettle: [overview.toSettle[0], overview.toSettle[0]],
      }).success,
    ).toBe(false);
    expect(
      ManagementOverviewDtoSchema.safeParse({
        ...overview,
        overdue: [{ ...overview.overdue[0], capitalOverdue: 10.5 }],
      }).success,
    ).toBe(false);
    expect(ManagementOverviewDtoSchema.safeParse({ ...overview, criticalAlerts: -1 }).success).toBe(
      false,
    );
  });

  it("no lleva nombres, documentos ni ids de personas o contratos", () => {
    for (const key of collectKeys(ManagementOverviewDtoSchema)) {
      expect(key).not.toMatch(/name|email|phone|document|person|contractId|^id$/i);
    }
  });
});
