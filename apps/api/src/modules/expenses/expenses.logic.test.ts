import { describe, expect, it } from "vitest";
import {
  buildPayPosting,
  buildRegisterPosting,
  cashLedgerCode,
  expenseAccountKey,
  nextReimbursementPeriod,
  planExpenseShares,
  reimbursementDescription,
} from "./expenses.logic.js";

const GARCIA = "00000000-0000-4000-8000-00000000a001";
const LOPEZ = "00000000-0000-4000-8000-00000000a002";
const PLOMERO = "00000000-0000-4000-8000-00000000b001";
const BANCO = "00000000-0000-4000-8000-00000000c001";

describe("gastos · reparto y asientos (L19, CO-04)", () => {
  it("L19-02 · 4.000.000 entre García 60 % y López 40 % da 2.400.000 y 1.600.000, sin centavos sueltos", () => {
    const parts = planExpenseShares("owner", 4_000_000n, [
      { personId: LOPEZ, shareBp: 4_000 },
      { personId: GARCIA, shareBp: 6_000 },
    ]);
    expect(parts).toEqual([
      { personId: GARCIA, amount: 2_400_000n },
      { personId: LOPEZ, amount: 1_600_000n },
    ]);
  });

  it("un gasto a cargo del inquilino se reparte igual que el del propietario", () => {
    expect(
      planExpenseShares("lessee", 101n, [
        { personId: GARCIA, shareBp: 6_000 },
        { personId: LOPEZ, shareBp: 4_000 },
      ]).reduce((sum, p) => sum + p.amount, 0n),
    ).toBe(101n);
  });

  it("una parte de monto cero no se guarda y la suma sigue siendo el monto", () => {
    const parts = planExpenseShares("owner", 1n, [
      { personId: GARCIA, shareBp: 6_000 },
      { personId: LOPEZ, shareBp: 4_000 },
    ]);
    expect(parts).toEqual([{ personId: LOPEZ, amount: 1n }]);
  });

  it("L19-04 · un gasto de la inmobiliaria no tiene partes", () => {
    expect(planExpenseShares("agency", 500n, [{ personId: GARCIA, shareBp: 10_000 }])).toEqual([]);
  });

  it("L19-01 · reconocimiento del propietario: Debe 2.1 de cada titular, Haber 2.4 del proveedor (asiento C de CO-04)", () => {
    const plan = buildRegisterPosting({
      chargedTo: "owner",
      supplierId: PLOMERO,
      amount: 4_000_000n,
      shares: [
        { personId: GARCIA, amount: 2_400_000n },
        { personId: LOPEZ, amount: 1_600_000n },
      ],
    });
    expect(plan).toEqual([
      { account: { code: "2.1", personId: GARCIA }, direction: "debit", amount: 2_400_000n },
      { account: { code: "2.1", personId: LOPEZ }, direction: "debit", amount: 1_600_000n },
      { account: { code: "2.4", personId: PLOMERO }, direction: "credit", amount: 4_000_000n },
    ]);
  });

  it("L19-04 · reconocimiento de la inmobiliaria: Debe 5.2, Haber 2.4", () => {
    expect(
      buildRegisterPosting({
        chargedTo: "agency",
        supplierId: PLOMERO,
        amount: 90_000n,
        shares: [],
      }),
    ).toEqual([
      { account: { code: "5.2" }, direction: "debit", amount: 90_000n },
      { account: { code: "2.4", personId: PLOMERO }, direction: "credit", amount: 90_000n },
    ]);
  });

  it("L19-09 · pago: Debe 2.4 del proveedor, Haber la caja", () => {
    expect(
      buildPayPosting({
        supplierId: PLOMERO,
        amount: 4_000_000n,
        cash: { code: "1.2", cashAccountId: BANCO },
      }),
    ).toEqual([
      { account: { code: "2.4", personId: PLOMERO }, direction: "debit", amount: 4_000_000n },
      { account: { code: "1.2", cashAccountId: BANCO }, direction: "credit", amount: 4_000_000n },
    ]);
  });

  it("la clave de cuenta distingue codigo, caja y persona (orden estable del alta de sub-cuentas)", () => {
    const keys = [
      expenseAccountKey({ code: "2.4", personId: PLOMERO }),
      expenseAccountKey({ code: "2.1", personId: GARCIA }),
      expenseAccountKey({ code: "1.2", cashAccountId: BANCO }),
      expenseAccountKey({ code: "5.2" }),
    ];
    expect(new Set(keys).size).toBe(4);
    expect([...keys].sort()[0]).toContain("1.2");
  });

  it("codigo del plan de la caja: efectivo 1.1, banco de terceros 1.2, banco propio 1.3", () => {
    expect(cashLedgerCode("cash", "third_party")).toBe("1.1");
    expect(cashLedgerCode("cash", "own")).toBe("1.1");
    expect(cashLedgerCode("bank", "third_party")).toBe("1.2");
    expect(cashLedgerCode("bank", "own")).toBe("1.3");
  });
});

describe("gastos · proxima cuota del reintegro (L19-03, L15-15)", () => {
  const contract = {
    firstInstallmentPeriod: "2026-08-01",
    endDate: "2028-07-31",
    terminatedOn: null,
  };

  it("es el primer periodo sin cuota no anulada", () => {
    expect(
      nextReimbursementPeriod({ ...contract, existingPeriods: ["2026-08-01", "2026-09-01"] }),
    ).toBe("2026-10-01");
  });

  it("un periodo con la cuota anulada (no figura entre las existentes) vuelve a ser el proximo", () => {
    expect(nextReimbursementPeriod({ ...contract, existingPeriods: ["2026-09-01"] })).toBe(
      "2026-08-01",
    );
  });

  it("sin cuotas todavia, es el primer periodo del contrato", () => {
    expect(nextReimbursementPeriod({ ...contract, existingPeriods: [] })).toBe("2026-08-01");
  });

  it("contrato sin primer periodo (todavia no se activo): no hay donde reintegrar", () => {
    expect(
      nextReimbursementPeriod({ ...contract, firstInstallmentPeriod: null, existingPeriods: [] }),
    ).toBeNull();
  });

  it("con todas las cuotas hasta el fin del contrato: no hay donde reintegrar", () => {
    expect(
      nextReimbursementPeriod({
        firstInstallmentPeriod: "2026-08-01",
        endDate: "2026-10-31",
        terminatedOn: null,
        existingPeriods: ["2026-08-01", "2026-09-01", "2026-10-01"],
      }),
    ).toBeNull();
  });

  it("un contrato rescindido no pasa del mes de la rescision", () => {
    expect(
      nextReimbursementPeriod({
        ...contract,
        terminatedOn: "2026-09-15",
        existingPeriods: ["2026-08-01", "2026-09-01"],
      }),
    ).toBeNull();
    expect(
      nextReimbursementPeriod({
        ...contract,
        terminatedOn: "2026-09-15",
        existingPeriods: ["2026-08-01"],
      }),
    ).toBe("2026-09-01");
  });

  it("la linea de reintegro dice solo la categoria y cabe en 80 caracteres", () => {
    for (const category of [
      "maintenance",
      "repair",
      "taxes",
      "utilities",
      "insurance",
      "other",
    ] as const) {
      const text = reimbursementDescription(category);
      expect(text.length).toBeLessThanOrEqual(80);
      expect(text).toMatch(/^Reintegro de gasto \(/);
    }
  });
});
