import { describe, expect, it } from "vitest";
import { collectKeys } from "../../collect-keys.fixtures.js";
import {
  CASH_ACCOUNT_KINDS,
  CASH_CUSTODIES,
  CashAccountCreateSchema,
  CashAccountDtoSchema,
  CashAccountIdParamSchema,
  CashAccountListDtoSchema,
  CashAccountUpdateSchema,
  CashMovementListDtoSchema,
  CashMovementsQuerySchema,
  cashAccountLedgerCode,
  type CashAccountDto,
} from "../../index.js";

const U1 = "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f";
const U2 = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const NOW = "2026-08-20T12:00:00.000Z";

const create = {
  name: "Banco de terceros",
  kind: "bank",
  custody: "third_party",
  currency: "ARS",
  bankName: "Banco Nación",
  accountLast4: "1234",
};

describe("cuenta del plan de una caja", () => {
  it("efectivo → 1.1 de cualquier custodia; banco de terceros → 1.2; banco propio → 1.3", () => {
    expect(cashAccountLedgerCode("cash", "third_party")).toBe("1.1");
    expect(cashAccountLedgerCode("cash", "own")).toBe("1.1");
    expect(cashAccountLedgerCode("bank", "third_party")).toBe("1.2");
    expect(cashAccountLedgerCode("bank", "own")).toBe("1.3");
    // Las 6 combinaciones tienen cuenta.
    for (const kind of CASH_ACCOUNT_KINDS) {
      for (const custody of CASH_CUSTODIES) {
        expect(["1.1", "1.2", "1.3"]).toContain(cashAccountLedgerCode(kind, custody));
      }
    }
  });
});

describe("CashAccountCreateSchema", () => {
  it("acepta una caja válida y descarta lo que no le corresponde", () => {
    const parsed = CashAccountCreateSchema.parse({ ...create, tenantId: U1, balance: 5 });
    expect(parsed).toEqual(create);
  });

  it("el nombre es obligatorio, de hasta 80 caracteres y sin caracteres de control", () => {
    expect(CashAccountCreateSchema.safeParse({ ...create, name: "   " }).success).toBe(false);
    expect(CashAccountCreateSchema.safeParse({ ...create, name: "a".repeat(81) }).success).toBe(
      false,
    );
    expect(CashAccountCreateSchema.safeParse({ ...create, name: "a".repeat(80) }).success).toBe(
      true,
    );
    expect(CashAccountCreateSchema.safeParse({ ...create, name: "a\u0007b" }).success).toBe(false);
  });

  it("nunca se guarda el CBU completo: solo los últimos 4 dígitos", () => {
    for (const accountLast4 of ["12345", "123", "12a4", "0170012340000012345678"]) {
      expect(
        CashAccountCreateSchema.safeParse({ ...create, accountLast4 }).success,
        accountLast4,
      ).toBe(false);
    }
    expect(CashAccountCreateSchema.safeParse({ ...create, accountLast4: "0000" }).success).toBe(
      true,
    );
    expect(
      CashAccountCreateSchema.parse({ ...create, accountLast4: "" }).accountLast4,
    ).toBeUndefined();
  });

  it("clase, custodia y moneda son del dominio; la moneda es ARS o USD", () => {
    expect(CashAccountCreateSchema.safeParse({ ...create, kind: "wallet" }).success).toBe(false);
    expect(CashAccountCreateSchema.safeParse({ ...create, custody: "shared" }).success).toBe(false);
    expect(CashAccountCreateSchema.safeParse({ ...create, currency: "EUR" }).success).toBe(false);
    expect(CashAccountCreateSchema.safeParse({ ...create, currency: "USD" }).success).toBe(true);
    const missing: Record<string, unknown> = { ...create };
    delete missing.currency;
    expect(CashAccountCreateSchema.safeParse(missing).success).toBe(false);
  });

  it("un banco y un efectivo sin datos del banco son válidos", () => {
    expect(
      CashAccountCreateSchema.safeParse({
        name: "Caja chica",
        kind: "cash",
        custody: "own",
        currency: "ARS",
      }).success,
    ).toBe(true);
  });
});

describe("CashAccountUpdateSchema", () => {
  it("solo cambian el nombre y el estado, y hace falta al menos uno", () => {
    expect(CashAccountUpdateSchema.parse({ name: "Nuevo", isActive: false })).toEqual({
      name: "Nuevo",
      isActive: false,
    });
    expect(CashAccountUpdateSchema.safeParse({ isActive: false }).success).toBe(true);
    expect(CashAccountUpdateSchema.safeParse({}).success).toBe(false);
    expect(
      CashAccountUpdateSchema.parse({ name: "x", currency: "USD", kind: "cash", custody: "own" }),
    ).toEqual({
      name: "x",
    });
    expect(CashAccountUpdateSchema.safeParse({ name: "" }).success).toBe(false);
    expect(CashAccountUpdateSchema.safeParse({ isActive: "no" }).success).toBe(false);
  });
});

const dto: CashAccountDto = {
  id: U1,
  name: "Banco de terceros",
  kind: "bank",
  custody: "third_party",
  currency: "ARS",
  bankName: "Banco Nación",
  accountLast4: "1234",
  isActive: true,
  ledgerAccountCode: "1.2",
  balance: 50_805_000,
  createdAt: NOW,
};

describe("DTOs de cajas", () => {
  it("la caja con su saldo; el saldo puede ser negativo tras una reversa", () => {
    expect(CashAccountDtoSchema.safeParse(dto).success).toBe(true);
    expect(CashAccountDtoSchema.safeParse({ ...dto, balance: -100 }).success).toBe(true);
    expect(CashAccountDtoSchema.safeParse({ ...dto, balance: 10.5 }).success).toBe(false);
  });

  it("la cuenta del plan debe corresponder a la clase y la custodia", () => {
    expect(CashAccountDtoSchema.safeParse({ ...dto, ledgerAccountCode: "1.3" }).success).toBe(
      false,
    );
    expect(
      CashAccountDtoSchema.safeParse({
        ...dto,
        kind: "cash",
        custody: "own",
        ledgerAccountCode: "1.1",
        accountLast4: null,
        bankName: null,
      }).success,
    ).toBe(true);
    expect(CashAccountDtoSchema.safeParse({ ...dto, ledgerAccountCode: "1.4" }).success).toBe(
      false,
    );
  });

  it("nunca devuelve el CBU completo ni claves internas", () => {
    expect(CashAccountDtoSchema.safeParse({ ...dto, accountLast4: "12345" }).success).toBe(false);
    const keys = collectKeys(CashAccountDtoSchema);
    for (const forbidden of ["tenantId", "cbu", "accountNumber", "ledgerAccountId"]) {
      expect(keys, forbidden).not.toContain(forbidden);
    }
    expect(CashAccountDtoSchema.parse({ ...dto, tenantId: U2 })).not.toHaveProperty("tenantId");
  });

  it("el listado es una lista de cajas", () => {
    expect(CashAccountListDtoSchema.safeParse([dto]).success).toBe(true);
    expect(CashAccountListDtoSchema.safeParse([{ id: U1 }]).success).toBe(false);
  });

  it("los movimientos de una caja son una página de filas del libro; el rango al revés es inválido", () => {
    const line = {
      transactionId: U1,
      lineNo: 1,
      occurredOn: "2026-08-20",
      kind: "lease_payment",
      source: { type: "lease_payment", id: U2 },
      direction: "debit",
      amount: 20_000_000,
      currency: "ARS",
      createdAt: NOW,
    };
    expect(
      CashMovementListDtoSchema.safeParse({
        items: [line],
        page: 1,
        pageSize: 20,
        total: 1,
        totalPages: 1,
      }).success,
    ).toBe(true);
    expect(
      CashMovementListDtoSchema.safeParse({
        items: [{ ...line, amount: 0 }],
        page: 1,
        pageSize: 20,
        total: 1,
        totalPages: 1,
      }).success,
    ).toBe(false);
    expect(
      CashMovementsQuerySchema.safeParse({ from: "2026-08-01", to: "2026-08-31" }).success,
    ).toBe(true);
    expect(
      CashMovementsQuerySchema.safeParse({ from: "2026-09-01", to: "2026-08-01" }).success,
    ).toBe(false);
    expect(CashAccountIdParamSchema.safeParse({ id: U1 }).success).toBe(true);
    expect(CashAccountIdParamSchema.safeParse({ id: "x" }).success).toBe(false);
  });
});
