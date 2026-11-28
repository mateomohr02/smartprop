import { describe, expect, it } from "vitest";
import { collectKeys } from "../../collect-keys.fixtures.js";
import {
  AccountStatementDtoSchema,
  LesseeStatementDtoSchema,
  OwnerStatementDtoSchema,
  StatementLineDtoSchema,
  type LesseeStatementDto,
  type OwnerStatementDto,
} from "../../index.js";

const U1 = "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f";
const U2 = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const U3 = "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";
const NOW = "2026-08-20T12:00:00.000Z";

const account = {
  id: U1,
  code: "1.4",
  name: "Inquilino – a cobrar",
  type: "asset",
  normalBalance: "debit",
  currency: "ARS",
  personId: null,
  contractId: U2,
  cashAccountId: null,
  subjectLabel: "Contrato 3",
  isActive: true,
} as const;

const line = (over: Record<string, unknown> = {}) => ({
  transactionId: U1,
  lineNo: 1,
  occurredOn: "2026-08-01",
  kind: "installment_issue",
  source: { type: "installment", id: U2 },
  direction: "debit",
  amount: 50_000_000,
  currency: "ARS",
  createdAt: NOW,
  balanceAfter: 50_000_000,
  label: "Cuota 08/2026",
  ...over,
});

const lessee: LesseeStatementDto = {
  from: "2026-08-01",
  to: "2026-08-31",
  currency: "ARS",
  contract: {
    id: U2,
    number: 3,
    property: { id: U3, address: "Av. Siempreviva 742" },
    lessee: { id: U1, name: "Inés Pérez" },
  },
  sections: [
    {
      account,
      openingBalance: 0,
      totalDebit: 50_000_000,
      totalCredit: 20_000_000,
      closingBalance: 30_000_000,
      lines: [
        line() as never,
        line({
          lineNo: 2,
          occurredOn: "2026-08-20",
          kind: "lease_payment",
          source: { type: "lease_payment", id: U3 },
          direction: "credit",
          amount: 20_000_000,
          balanceAfter: 30_000_000,
          label: "Cobro R 0001-00000001",
        }) as never,
      ],
    },
  ],
  balanceDue: 30_000_000,
};

describe("cuenta corriente del inquilino", () => {
  it("es válida con sus filas etiquetadas y el saldo adeudado", () => {
    expect(LesseeStatementDtoSchema.safeParse(lessee).success).toBe(true);
  });

  it("es un expand de AccountStatementDto: un cliente de GM1 la sigue leyendo", () => {
    expect(AccountStatementDtoSchema.safeParse(lessee).success).toBe(true);
  });

  it("cada fila necesita su etiqueta y los montos son enteros", () => {
    expect(StatementLineDtoSchema.safeParse(line()).success).toBe(true);
    expect(StatementLineDtoSchema.safeParse(line({ label: "" })).success).toBe(false);
    expect(StatementLineDtoSchema.safeParse(line({ label: undefined })).success).toBe(false);
    expect(StatementLineDtoSchema.safeParse(line({ amount: 10.5 })).success).toBe(false);
    expect(StatementLineDtoSchema.safeParse(line({ balanceAfter: 0.5 })).success).toBe(false);
    expect(StatementLineDtoSchema.safeParse(line({ direction: "left" })).success).toBe(false);
  });

  it("el saldo adeudado puede ser negativo (pagó de más tras una reversa) pero siempre entero", () => {
    expect(LesseeStatementDtoSchema.safeParse({ ...lessee, balanceDue: -500 }).success).toBe(true);
    expect(LesseeStatementDtoSchema.safeParse({ ...lessee, balanceDue: 0.5 }).success).toBe(false);
  });

  it("la moneda es ARS o USD", () => {
    expect(LesseeStatementDtoSchema.safeParse({ ...lessee, currency: "EUR" }).success).toBe(false);
  });
});

describe("cuenta corriente del propietario", () => {
  const owner: OwnerStatementDto = {
    from: "2026-08-01",
    to: "2026-08-31",
    currency: "ARS",
    owner: { id: U3, name: "García" },
    sections: [
      {
        account: {
          ...account,
          code: "2.1",
          name: "Propietario – a pagar",
          type: "liability",
          normalBalance: "credit",
          personId: U3,
          contractId: null,
          subjectLabel: "García",
        },
        openingBalance: 0,
        totalDebit: 0,
        totalCredit: 18_330_000,
        closingBalance: 18_330_000,
        lines: [
          line({
            kind: "lease_payment",
            source: { type: "lease_payment", id: U3 },
            direction: "credit",
            amount: 18_330_000,
            balanceAfter: 18_330_000,
            label: "Cobro R 0001-00000001 · Contrato 3",
          }) as never,
        ],
      },
    ],
    payable: 18_330_000,
  };

  it("es válida y lleva al propietario y lo que se le debe", () => {
    expect(OwnerStatementDtoSchema.safeParse(owner).success).toBe(true);
    expect(OwnerStatementDtoSchema.safeParse({ ...owner, payable: 1.5 }).success).toBe(false);
    expect(
      OwnerStatementDtoSchema.safeParse({ ...owner, owner: { id: "x", name: "García" } }).success,
    ).toBe(false);
  });

  it("ninguna cuenta corriente declara claves internas ni datos de identidad", () => {
    const keys = [
      ...collectKeys(LesseeStatementDtoSchema),
      ...collectKeys(OwnerStatementDtoSchema),
    ];
    for (const forbidden of [
      "tenantId",
      "idempotencyKey",
      "txid",
      "documentNumber",
      "email",
      "phone",
      "cbu",
    ]) {
      expect(keys, forbidden).not.toContain(forbidden);
    }
    expect(OwnerStatementDtoSchema.parse({ ...owner, tenantId: U1 })).not.toHaveProperty(
      "tenantId",
    );
  });
});
