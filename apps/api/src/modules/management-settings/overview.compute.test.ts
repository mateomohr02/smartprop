import { ManagementOverviewDtoSchema, type DelinquencyRowDto } from "@smartprop/shared";
import { describe, expect, it } from "vitest";
import type { OwnerBalanceRow } from "../../db/repositories/management/owners-balance.repository.js";
import {
  buildOverview,
  installmentsByCurrency,
  installmentsByStatus,
  overdueByCurrency,
  toSettleByCurrency,
} from "./overview.compute.js";

/** Resumen `GET /overview` (G1; O-72): cuentas PURAS, siempre por moneda. */

const ID = "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f";

const delinquent = (over: Partial<DelinquencyRowDto> = {}): DelinquencyRowDto => ({
  contractId: ID,
  contractNumber: 1,
  property: { id: ID, address: "Calle 1" },
  lessee: { id: ID, name: "Inquilino" },
  currency: "ARS",
  oldestDueDate: "2026-05-10",
  daysOverdue: 20,
  overdueInstallments: 2,
  capitalOverdue: 100,
  lateFeeAccrued: 5,
  totalDue: 105,
  lastPaymentOn: null,
  ...over,
});

const owner = (over: Partial<OwnerBalanceRow> = {}): OwnerBalanceRow => ({
  personId: ID,
  currency: "ARS",
  balance: 100n,
  lastSettledOn: null,
  firstCreditOn: "2026-01-01",
  ...over,
});

describe("overview.compute", () => {
  it("installmentsByStatus: todos los estados figuran, con cero si no hay cuotas", () => {
    expect(installmentsByStatus([{ status: "issued", count: 3 }])).toEqual({
      draft: 0,
      issued: 3,
      partial: 0,
      paid: 0,
      void: 0,
    });
  });

  it("installmentsByCurrency: ordenado por moneda, importes como numeros", () => {
    expect(
      installmentsByCurrency([
        { currency: "USD", billed: 10n, collected: 4n },
        { currency: "ARS", billed: 1000n, collected: 250n },
      ]),
    ).toEqual([
      { currency: "ARS", billedAmount: 1000, collectedAmount: 250 },
      { currency: "USD", billedAmount: 10, collectedAmount: 4 },
    ]);
  });

  it("overdueByCurrency: suma contratos, cuotas, capital y punitorios por moneda sin mezclar monedas", () => {
    expect(
      overdueByCurrency([
        delinquent(),
        delinquent({ overdueInstallments: 1, capitalOverdue: 50, lateFeeAccrued: 0 }),
        delinquent({ currency: "USD", capitalOverdue: 7, lateFeeAccrued: 1 }),
      ]),
    ).toEqual([
      { currency: "ARS", contracts: 2, installments: 3, capitalOverdue: 150, lateFeeAccrued: 5 },
      { currency: "USD", contracts: 1, installments: 2, capitalOverdue: 7, lateFeeAccrued: 1 },
    ]);
    expect(overdueByCurrency([])).toEqual([]);
  });

  it("toSettleByCurrency: solo saldos positivos, uno por propietario y moneda", () => {
    expect(
      toSettleByCurrency([
        owner(),
        owner({ balance: 50n }),
        owner({ balance: -9n }),
        owner({ currency: "USD", balance: 3n }),
      ]),
    ).toEqual([
      { currency: "ARS", owners: 2, amount: 150 },
      { currency: "USD", owners: 1, amount: 3 },
    ]);
  });

  it("buildOverview cumple el contrato de packages/shared (periodo = dia 1 del mes en curso)", () => {
    const dto = buildOverview({
      asOf: "2026-08-17",
      activeContracts: 4,
      statusCounts: [{ status: "paid", count: 1 }],
      billed: [{ currency: "ARS", billed: 10n, collected: 10n }],
      delinquency: [delinquent()],
      owners: [owner()],
      criticalAlerts: 2,
    });
    expect(ManagementOverviewDtoSchema.parse(dto)).toEqual(dto);
    expect(dto.period).toBe("2026-08-01");
  });
});
