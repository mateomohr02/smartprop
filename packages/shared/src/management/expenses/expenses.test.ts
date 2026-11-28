import { describe, expect, it } from "vitest";
import { collectKeys, ID } from "../../collect-keys.fixtures.js";
import {
  ExpenseCreateSchema,
  ExpenseDtoSchema,
  ExpenseListDtoSchema,
  ExpenseListQuerySchema,
  ExpensePaySchema,
  ExpenseVoidSchema,
  canPayExpense,
  canonicalExpensePayRequest,
  canonicalExpenseRequest,
  checkExpensePayment,
  checkExpenseVoid,
  expenseHasOwnerShares,
  expenseRecognitionDebitCode,
  expenseRequiredCustody,
  expenseReversalKey,
  splitExpenseAmongOwners,
} from "../../index.js";

const NOW = "2026-09-12T12:00:00.000Z";

const base = {
  chargedTo: "owner",
  propertyId: ID.a,
  supplierId: ID.b,
  category: "repair",
  description: "Reparación de cañería",
  amount: 4_000_000,
  currency: "ARS",
  incurredOn: "2026-09-12",
};

describe("ExpenseCreateSchema (L19)", () => {
  it("acepta un gasto de propietario y uno de la inmobiliaria sin inmueble ni proveedor", () => {
    expect(ExpenseCreateSchema.safeParse(base).success).toBe(true);
    expect(
      ExpenseCreateSchema.safeParse({
        chargedTo: "agency",
        category: "other",
        description: "Papelería",
        amount: 1,
        currency: "USD",
        incurredOn: "2026-09-12",
      }).success,
    ).toBe(true);
  });

  it("un gasto de propietario o de inquilino exige inmueble y proveedor", () => {
    for (const chargedTo of ["owner", "lessee"]) {
      const noProperty = ExpenseCreateSchema.safeParse({
        ...base,
        chargedTo,
        contractId: ID.c,
        propertyId: undefined,
      });
      expect(noProperty.success).toBe(false);
      expect(noProperty.error?.issues[0]?.path).toEqual(["propertyId"]);
      const noSupplier = ExpenseCreateSchema.safeParse({
        ...base,
        chargedTo,
        contractId: ID.c,
        supplierId: undefined,
      });
      expect(noSupplier.success).toBe(false);
      expect(noSupplier.error?.issues[0]?.path).toEqual(["supplierId"]);
    }
  });

  it("un gasto a cargo del inquilino exige el contrato", () => {
    const bad = ExpenseCreateSchema.safeParse({ ...base, chargedTo: "lessee" });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0]?.path).toEqual(["contractId"]);
    expect(bad.error?.issues[0]?.message).toBe(
      "Un gasto a cargo del inquilino necesita el contrato",
    );
    expect(
      ExpenseCreateSchema.safeParse({ ...base, chargedTo: "lessee", contractId: ID.c }).success,
    ).toBe(true);
  });

  it("el monto es un entero positivo en centavos y no hay decimales ni cero ni tope superado", () => {
    for (const amount of [0, -5, 10.5, 9_000_000_000_000_001, "100"]) {
      expect(ExpenseCreateSchema.safeParse({ ...base, amount }).success).toBe(false);
    }
    expect(ExpenseCreateSchema.safeParse({ ...base, amount: 9_000_000_000_000_000 }).success).toBe(
      true,
    );
  });

  it("la moneda es de gestión (ARS o USD)", () => {
    expect(ExpenseCreateSchema.safeParse({ ...base, currency: "EUR" }).success).toBe(false);
    expect(ExpenseCreateSchema.safeParse({ ...base, currency: "USD" }).success).toBe(true);
  });

  it("la descripción es obligatoria, de hasta 120 y sin caracteres de control", () => {
    expect(ExpenseCreateSchema.safeParse({ ...base, description: "   " }).success).toBe(false);
    expect(ExpenseCreateSchema.safeParse({ ...base, description: "a".repeat(121) }).success).toBe(
      false,
    );
    expect(ExpenseCreateSchema.safeParse({ ...base, description: "a".repeat(120) }).success).toBe(
      true,
    );
    expect(ExpenseCreateSchema.safeParse({ ...base, description: "a\u0007b" }).success).toBe(false);
  });

  it("la fecha debe existir y payNow lleva caja y fecha", () => {
    expect(ExpenseCreateSchema.safeParse({ ...base, incurredOn: "2026-02-30" }).success).toBe(
      false,
    );
    expect(
      ExpenseCreateSchema.safeParse({
        ...base,
        payNow: { cashAccountId: ID.d, paidOn: "2026-09-12" },
      }).success,
    ).toBe(true);
    expect(
      ExpenseCreateSchema.safeParse({ ...base, payNow: { cashAccountId: ID.d } }).success,
    ).toBe(false);
  });

  it("descarta lo que el cliente no puede mandar: el tenant, las partes y el estado", () => {
    const parsed = ExpenseCreateSchema.parse({
      ...base,
      tenantId: ID.d,
      status: "paid",
      shares: [],
    });
    expect(Object.keys(parsed)).not.toContain("tenantId");
    expect(Object.keys(parsed)).not.toContain("status");
    expect(Object.keys(parsed)).not.toContain("shares");
  });

  it("la forma canónica distingue otro cuerpo y es estable", () => {
    const a = ExpenseCreateSchema.parse(base);
    expect(canonicalExpenseRequest(a)).toBe(
      canonicalExpenseRequest(ExpenseCreateSchema.parse(base)),
    );
    expect(canonicalExpenseRequest(a)).not.toBe(
      canonicalExpenseRequest(ExpenseCreateSchema.parse({ ...base, amount: 4_000_001 })),
    );
    expect(canonicalExpenseRequest(a)).not.toBe(
      canonicalExpenseRequest(
        ExpenseCreateSchema.parse({
          ...base,
          payNow: { cashAccountId: ID.d, paidOn: "2026-09-12" },
        }),
      ),
    );
  });
});

describe("ExpensePaySchema, ExpenseVoidSchema y listado", () => {
  it("el pago lleva caja y día; la forma canónica los distingue", () => {
    const pay = ExpensePaySchema.parse({ cashAccountId: ID.d, paidOn: "2026-09-12" });
    expect(ExpensePaySchema.safeParse({ cashAccountId: "x", paidOn: "2026-09-12" }).success).toBe(
      false,
    );
    expect(ExpensePaySchema.safeParse({ cashAccountId: ID.d, paidOn: "12/09/2026" }).success).toBe(
      false,
    );
    expect(canonicalExpensePayRequest(pay)).not.toBe(
      canonicalExpensePayRequest({ ...pay, paidOn: "2026-09-13" }),
    );
  });

  it("la anulación lleva solo el motivo codificado, sin texto libre", () => {
    expect(ExpenseVoidSchema.safeParse({ reasonCode: "entered_in_error" }).success).toBe(true);
    expect(ExpenseVoidSchema.safeParse({}).success).toBe(false);
    expect(ExpenseVoidSchema.safeParse({ reasonCode: "porque sí" }).success).toBe(false);
  });

  it("la consulta del listado valida ids, estado y paginación", () => {
    expect(ExpenseListQuerySchema.parse({}).page).toBe(1);
    expect(ExpenseListQuerySchema.safeParse({ status: "paid", propertyId: ID.a }).success).toBe(
      true,
    );
    expect(ExpenseListQuerySchema.safeParse({ status: "pagado" }).success).toBe(false);
    expect(ExpenseListQuerySchema.safeParse({ supplierId: "x" }).success).toBe(false);
  });
});

describe("reglas de los gastos", () => {
  it("el gasto de la inmobiliaria no tiene partes y se reconoce en 5.2; los otros en 2.1", () => {
    expect(expenseHasOwnerShares("owner")).toBe(true);
    expect(expenseHasOwnerShares("lessee")).toBe(true);
    expect(expenseHasOwnerShares("agency")).toBe(false);
    expect(expenseRecognitionDebitCode("owner")).toBe("2.1");
    expect(expenseRecognitionDebitCode("lessee")).toBe("2.1");
    expect(expenseRecognitionDebitCode("agency")).toBe("5.2");
  });

  it("la custodia de pago: terceros para propietario e inquilino, propia para la inmobiliaria", () => {
    expect(expenseRequiredCustody("owner")).toBe("third_party");
    expect(expenseRequiredCustody("lessee")).toBe("third_party");
    expect(expenseRequiredCustody("agency")).toBe("own");
  });

  it("el pago se valida en el orden del diagrama: moneda, custodia, saldo", () => {
    const ok = {
      chargedTo: "owner",
      currency: "ARS",
      amount: 4_000_000n,
      cashAccount: { currency: "ARS", custody: "third_party" },
      cashBalance: 4_000_000n,
    } as const;
    expect(checkExpensePayment(ok)).toBeNull();
    expect(checkExpensePayment({ ...ok, cashBalance: undefined })).toBeNull();
    expect(checkExpensePayment({ ...ok, cashAccount: { currency: "USD", custody: "own" } })).toBe(
      "CURRENCY_MISMATCH",
    );
    // L19-10: gasto de propietario con caja propia, y gasto de la inmobiliaria con caja de terceros.
    expect(checkExpensePayment({ ...ok, cashAccount: { currency: "ARS", custody: "own" } })).toBe(
      "EXPENSE_CUSTODY_MISMATCH",
    );
    expect(checkExpensePayment({ ...ok, chargedTo: "agency" })).toBe("EXPENSE_CUSTODY_MISMATCH");
    expect(
      checkExpensePayment({
        ...ok,
        chargedTo: "agency",
        cashAccount: { currency: "ARS", custody: "own" },
      }),
    ).toBeNull();
    // L19-11: caja sin saldo.
    expect(checkExpensePayment({ ...ok, cashBalance: 3_999_999n })).toBe(
      "INSUFFICIENT_THIRD_PARTY_FUNDS",
    );
  });

  it("solo se paga un gasto registrado", () => {
    expect(canPayExpense("registered")).toBe(true);
    expect(canPayExpense("paid")).toBe(false);
    expect(canPayExpense("void")).toBe(false);
  });

  it("anular: vale registrado o pagado; ya anulado es transición inválida; en liquidación emitida, 409", () => {
    expect(checkExpenseVoid({ status: "registered", inIssuedOrPaidSettlement: false })).toBeNull();
    expect(checkExpenseVoid({ status: "paid", inIssuedOrPaidSettlement: false })).toBeNull();
    expect(checkExpenseVoid({ status: "void", inIssuedOrPaidSettlement: false })).toBe(
      "INVALID_TRANSITION",
    );
    expect(checkExpenseVoid({ status: "paid", inIssuedOrPaidSettlement: true })).toBe(
      "IN_ISSUED_SETTLEMENT",
    );
  });

  it("las claves de las reversas derivan de las del asiento y solo admiten UUID", () => {
    expect(expenseReversalKey.register(ID.a)).toBe(`expense:${ID.a}:register:reversal`);
    expect(expenseReversalKey.pay(ID.a)).toBe(`expense:${ID.a}:pay:reversal`);
    expect(() => expenseReversalKey.pay("juan@example.com")).toThrow();
  });
});

describe("reparto de un gasto entre propietarios (CO-04)", () => {
  const garcia = { personId: "00000000-0000-4000-8000-000000000001", shareBp: 6000 };
  const lopez = { personId: "00000000-0000-4000-8000-000000000002", shareBp: 4000 };

  it("4.000.000 entre García 60 % y López 40 % son 2.400.000 y 1.600.000", () => {
    // El orden de entrada no importa: el reparto es por personId.
    for (const owners of [
      [garcia, lopez],
      [lopez, garcia],
    ]) {
      expect(splitExpenseAmongOwners("owner", 4_000_000n, owners)).toEqual([
        { personId: garcia.personId, amount: 2_400_000n },
        { personId: lopez.personId, amount: 1_600_000n },
      ]);
    }
  });

  it("nunca queda un centavo suelto, aunque no divida exacto", () => {
    const thirds = [
      { personId: "00000000-0000-4000-8000-000000000001", shareBp: 3334 },
      { personId: "00000000-0000-4000-8000-000000000002", shareBp: 3333 },
      { personId: "00000000-0000-4000-8000-000000000003", shareBp: 3333 },
    ];
    for (const amount of [1n, 2n, 3n, 100n, 99_999n, 4_000_001n]) {
      const parts = splitExpenseAmongOwners("lessee", amount, thirds);
      expect(parts.reduce((s, p) => s + p.amount, 0n)).toBe(amount);
    }
  });

  it("un gasto de la inmobiliaria no tiene partes; uno de propietario sin titulares falla", () => {
    expect(splitExpenseAmongOwners("agency", 1_000n, [])).toEqual([]);
    expect(() => splitExpenseAmongOwners("owner", 1_000n, [])).toThrow(RangeError);
    expect(() =>
      splitExpenseAmongOwners("owner", 1_000n, [{ personId: garcia.personId, shareBp: 9000 }]),
    ).toThrow(RangeError);
  });
});

describe("ExpenseDtoSchema", () => {
  const person = (id: string, name: string) => ({ id, name });
  const dto = {
    id: ID.a,
    chargedTo: "owner",
    category: "repair",
    description: "Plomero",
    amount: 4_000_000,
    currency: "ARS",
    incurredOn: "2026-09-12",
    status: "paid",
    property: { id: ID.b, address: "Av. Siempreviva 742" },
    contract: { id: ID.c, number: 4 },
    supplier: person(ID.d, "Plomero SRL"),
    paidOn: "2026-09-12",
    createdAt: NOW,
    paidCashAccount: { id: ID.a, name: "Banco de terceros" },
    shares: [
      {
        id: ID.b,
        owner: person(ID.c, "García"),
        amount: 2_400_000,
        settlementId: null,
        voidedAt: null,
      },
      {
        id: ID.c,
        owner: person(ID.d, "López"),
        amount: 1_600_000,
        settlementId: null,
        voidedAt: null,
      },
    ],
    reimbursement: null,
    voidedAt: null,
  };

  it("acepta un gasto pagado con sus partes", () => {
    expect(ExpenseDtoSchema.safeParse(dto).success).toBe(true);
  });

  it("las partes deben sumar el monto", () => {
    const bad = ExpenseDtoSchema.safeParse({
      ...dto,
      shares: [{ ...dto.shares[0], amount: 2_400_001 }, dto.shares[1]],
    });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0]?.message).toBe("Las partes deben sumar el monto del gasto");
  });

  it("un gasto de la inmobiliaria no lleva partes y uno de propietario sí", () => {
    expect(ExpenseDtoSchema.safeParse({ ...dto, chargedTo: "agency", shares: [] }).success).toBe(
      true,
    );
    expect(ExpenseDtoSchema.safeParse({ ...dto, chargedTo: "agency" }).success).toBe(false);
    expect(ExpenseDtoSchema.safeParse({ ...dto, shares: [] }).success).toBe(false);
  });

  it("el reintegro es solo de un gasto a cargo del inquilino", () => {
    const reimbursement = { templateId: ID.a, periodMonth: "2026-10-01", amount: 4_000_000 };
    expect(ExpenseDtoSchema.safeParse({ ...dto, reimbursement }).success).toBe(false);
    expect(ExpenseDtoSchema.safeParse({ ...dto, chargedTo: "lessee", reimbursement }).success).toBe(
      true,
    );
  });

  it("la caja y el día de pago existen solo si se pagó; uno anulado después de pagarse los conserva", () => {
    expect(ExpenseDtoSchema.safeParse({ ...dto, status: "registered" }).success).toBe(false);
    expect(
      ExpenseDtoSchema.safeParse({
        ...dto,
        status: "registered",
        paidOn: null,
        paidCashAccount: null,
      }).success,
    ).toBe(true);
    expect(ExpenseDtoSchema.safeParse({ ...dto, paidOn: null }).success).toBe(false);
    expect(ExpenseDtoSchema.safeParse({ ...dto, status: "void", voidedAt: NOW }).success).toBe(
      true,
    );
  });

  it("el listado pagina filas sin las partes ni la caja", () => {
    const { shares, reimbursement, paidCashAccount, voidedAt, ...summary } = dto;
    void shares;
    void reimbursement;
    void paidCashAccount;
    void voidedAt;
    expect(
      ExpenseListDtoSchema.safeParse({
        items: [summary],
        page: 1,
        pageSize: 20,
        total: 1,
        totalPages: 1,
      }).success,
    ).toBe(true);
  });

  it("ningún DTO expone el tenant, asientos ni la clave de idempotencia", () => {
    const keys = collectKeys(ExpenseDtoSchema);
    for (const forbidden of [
      "tenantId",
      "idempotencyKey",
      "registerTransactionId",
      "payTransactionId",
      "transactionId",
    ]) {
      expect(keys).not.toContain(forbidden);
    }
  });
});
