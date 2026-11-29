import { describe, expect, it } from "vitest";
import {
  AccountStatementDtoSchema,
  LEDGER_MAX_BACKDATE_DAYS,
  LedgerAccountDtoSchema,
  LedgerEntriesInputSchema,
  LedgerIdempotencyKeySchema,
  LedgerMovementsQuerySchema,
  MAX_LEDGER_ENTRIES,
  LedgerTransactionDtoSchema,
  LedgerTransactionListQuerySchema,
  OwnerStatementQuerySchema,
  PostTransactionInputSchema,
  PostTransactionResultSchema,
  ReversalSchema,
  TrialBalanceCurrencyDtoSchema,
  TrialBalanceDtoSchema,
  TrialBalanceQuerySchema,
  accountBalance,
  checkLedgerEntries,
  classifyOccurredOn,
  entryEffectOnBalance,
  ledgerIdempotencyKey,
  trialBalanceColumns,
  type LedgerAccountDto,
} from "../../index.js";

const U1 = "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f";
const U2 = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const U3 = "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";
const U4 = "6ba7b810-9dad-41d1-80b4-00c04fd430c8";

const entry = (direction: "debit" | "credit", amount: bigint, currency: "ARS" | "USD" = "ARS") => ({
  accountId: U1,
  direction,
  amount,
  currency,
});

const account: LedgerAccountDto = {
  id: U1,
  code: "1.4",
  name: "Inquilino – a cobrar",
  type: "asset",
  normalBalance: "debit",
  currency: "ARS",
  personId: null,
  contractId: U2,
  cashAccountId: null,
  subjectLabel: "Contrato 12",
  isActive: true,
};

describe("checkLedgerEntries (INV-01)", () => {
  it("válido: asiento A de CO-01 (un débito y un crédito iguales)", () => {
    expect(checkLedgerEntries([entry("debit", 42_447_200n), entry("credit", 42_447_200n)])).toEqual(
      [],
    );
  });

  it("válido: asiento B de CO-01 (cuatro movimientos, dos y dos)", () => {
    expect(
      checkLedgerEntries([
        entry("debit", 42_447_200n),
        entry("credit", 42_447_200n),
        entry("debit", 42_447_200n),
        entry("credit", 40_324_840n),
        entry("credit", 2_122_360n),
      ]),
    ).toEqual([]);
  });

  it("inválido: un solo movimiento, sin lado contrario y desbalanceado", () => {
    expect(checkLedgerEntries([entry("debit", 100n)])).toEqual([{ code: "TOO_FEW_ENTRIES" }]);
    expect(checkLedgerEntries([])).toEqual([{ code: "TOO_FEW_ENTRIES" }]);
    expect(checkLedgerEntries([entry("debit", 100n), entry("debit", 100n)])).toEqual([
      { code: "MISSING_SIDE", currency: "ARS" },
    ]);
    expect(checkLedgerEntries([entry("debit", 100n), entry("credit", 99n)])).toEqual([
      { code: "UNBALANCED", currency: "ARS", debits: 100n, credits: 99n },
    ]);
  });

  it("balancea por moneda: ARS cuadrado y USD no, o ARS compensando a USD", () => {
    expect(
      checkLedgerEntries([
        entry("debit", 100n),
        entry("credit", 100n),
        entry("debit", 50n, "USD"),
        entry("credit", 50n, "USD"),
      ]),
    ).toEqual([]);
    expect(
      checkLedgerEntries([
        entry("debit", 100n),
        entry("credit", 100n),
        entry("debit", 50n, "USD"),
        entry("credit", 40n, "USD"),
      ]),
    ).toEqual([{ code: "UNBALANCED", currency: "USD", debits: 50n, credits: 40n }]);
    // Σ total cuadra (150 = 150) pero cada moneda por separado no: se rechaza.
    expect(checkLedgerEntries([entry("debit", 100n), entry("credit", 100n, "USD")])).toEqual([
      { code: "MISSING_SIDE", currency: "ARS" },
      { code: "MISSING_SIDE", currency: "USD" },
    ]);
  });
});

describe("LedgerEntriesInputSchema", () => {
  it("válido: dos movimientos balanceados", () => {
    expect(
      LedgerEntriesInputSchema.safeParse([entry("debit", 500n), entry("credit", 500n)]).success,
    ).toBe(true);
  });

  it("tope de movimientos: hasta MAX_LEDGER_ENTRIES pasa; uno más se rechaza", () => {
    const pairs = (count: number) =>
      Array.from({ length: count }, (_, i) => entry(i % 2 === 0 ? "debit" : "credit", 10n));
    expect(MAX_LEDGER_ENTRIES).toBe(100);
    expect(LedgerEntriesInputSchema.safeParse(pairs(MAX_LEDGER_ENTRIES)).success).toBe(true);
    const over = LedgerEntriesInputSchema.safeParse(pairs(MAX_LEDGER_ENTRIES + 2));
    expect(over.success).toBe(false);
    if (!over.success) {
      expect(over.error.issues[0]?.message).toBe(
        "El asiento no puede tener más de 100 movimientos",
      );
    }
  });

  it("inválido: menos de dos movimientos, desbalanceado, monto 0 o negativo", () => {
    const one = LedgerEntriesInputSchema.safeParse([entry("debit", 500n)]);
    expect(one.success).toBe(false);
    if (!one.success)
      expect(one.error.issues[0]?.message).toBe("El asiento necesita al menos dos movimientos");

    const unbalanced = LedgerEntriesInputSchema.safeParse([
      entry("debit", 500n),
      entry("credit", 400n),
    ]);
    expect(unbalanced.success).toBe(false);
    if (!unbalanced.success) {
      expect(unbalanced.error.issues[0]?.message).toBe(
        "El asiento en ARS no está balanceado: los débitos y los créditos deben sumar lo mismo",
      );
    }

    expect(
      LedgerEntriesInputSchema.safeParse([entry("debit", 0n), entry("credit", 0n)]).success,
    ).toBe(false);
    expect(
      LedgerEntriesInputSchema.safeParse([entry("debit", -5n), entry("credit", -5n)]).success,
    ).toBe(false);
    expect(
      LedgerEntriesInputSchema.safeParse([
        { ...entry("debit", 5n), currency: "EUR" },
        entry("credit", 5n),
      ]).success,
    ).toBe(false);
  });
});

describe("PostTransactionInputSchema", () => {
  const base = {
    kind: "installment_issue",
    occurredOn: "2026-04-01",
    source: { type: "installment", id: U3 },
    idempotencyKey: ledgerIdempotencyKey.installmentIssue(U3),
    entries: [entry("debit", 42_447_200n), entry("credit", 42_447_200n)],
    createdBy: null,
  };

  it("válido: cuota emitida por un job (createdBy nulo)", () => {
    expect(PostTransactionInputSchema.safeParse(base).success).toBe(true);
  });

  it("válido: reversa con la transacción revertida y el motivo", () => {
    const reversal = {
      ...base,
      kind: "reversal",
      idempotencyKey: ledgerIdempotencyKey.leasePaymentReversal(U3),
      reversesTransactionId: U4,
      reasonCode: "wrong_amount",
      createdBy: U1,
    };
    expect(PostTransactionInputSchema.safeParse(reversal).success).toBe(true);
  });

  it("inválido: reversa sin transacción o sin motivo; no reversa con motivo o con transacción", () => {
    const noTarget = PostTransactionInputSchema.safeParse({
      ...base,
      kind: "reversal",
      reasonCode: "duplicate",
    });
    expect(noTarget.success).toBe(false);
    if (!noTarget.success) {
      expect(noTarget.error.issues[0]?.message).toBe(
        "La reversa debe indicar qué transacción revierte",
      );
    }
    const noReason = PostTransactionInputSchema.safeParse({
      ...base,
      kind: "reversal",
      reversesTransactionId: U4,
    });
    expect(noReason.success).toBe(false);
    if (!noReason.success)
      expect(noReason.error.issues[0]?.message).toBe("La reversa debe indicar el motivo");

    const stray = PostTransactionInputSchema.safeParse({ ...base, reversesTransactionId: U4 });
    expect(stray.success).toBe(false);
    if (!stray.success) {
      expect(stray.error.issues[0]?.message).toBe(
        "Solo una reversa puede indicar la transacción que revierte",
      );
    }
    const strayReason = PostTransactionInputSchema.safeParse({ ...base, reasonCode: "other" });
    expect(strayReason.success).toBe(false);
    if (!strayReason.success)
      expect(strayReason.error.issues[0]?.message).toBe("Solo una reversa lleva motivo");
  });

  it("inválido: fecha inexistente, origen sin UUID, clave vacía y asiento desbalanceado", () => {
    expect(
      PostTransactionInputSchema.safeParse({ ...base, occurredOn: "2026-02-30" }).success,
    ).toBe(false);
    expect(
      PostTransactionInputSchema.safeParse({ ...base, source: { type: "installment", id: "x" } })
        .success,
    ).toBe(false);
    expect(PostTransactionInputSchema.safeParse({ ...base, idempotencyKey: "" }).success).toBe(
      false,
    );
    expect(
      PostTransactionInputSchema.safeParse({
        ...base,
        entries: [entry("debit", 10n), entry("credit", 9n)],
      }).success,
    ).toBe(false);
  });

  it("PostTransactionResultSchema: transactionId y replayed", () => {
    expect(
      PostTransactionResultSchema.safeParse({ transactionId: U1, replayed: false }).success,
    ).toBe(true);
    expect(
      PostTransactionResultSchema.safeParse({ transactionId: "x", replayed: false }).success,
    ).toBe(false);
    expect(PostTransactionResultSchema.safeParse({ transactionId: U1 }).success).toBe(false);
  });
});

describe("claves idempotentes del libro", () => {
  it("siguen la convención del modelo de datos", () => {
    expect(ledgerIdempotencyKey.installmentIssue(U1)).toBe(`installment:${U1}:issue`);
    expect(ledgerIdempotencyKey.leasePayment(U1)).toBe(`lease_payment:${U1}`);
    expect(ledgerIdempotencyKey.leasePaymentReversal(U1)).toBe(`lease_payment:${U1}:reversal`);
    expect(ledgerIdempotencyKey.expenseRegister(U1)).toBe(`expense:${U1}:register`);
    expect(ledgerIdempotencyKey.expensePay(U1)).toBe(`expense:${U1}:pay`);
    expect(ledgerIdempotencyKey.settlementPay(U1)).toBe(`settlement:${U1}:pay`);
    expect(ledgerIdempotencyKey.cashTransfer(U1)).toBe(`cash_transfer:${U1}`);
    expect(ledgerIdempotencyKey.depositReceived(U1)).toBe(`deposit:${U1}:received`);
    expect(ledgerIdempotencyKey.depositReturned(U1)).toBe(`deposit:${U1}:returned`);
    expect(ledgerIdempotencyKey.importOpening(U1, "ARS", 1)).toBe(`import:${U1}:opening:ARS:1`);
    expect(ledgerIdempotencyKey.importOpening(U1, "USD", 12)).toBe(`import:${U1}:opening:USD:12`);
  });

  it("son estables y cada una pasa el schema de la clave del asiento", () => {
    expect(ledgerIdempotencyKey.leasePayment(U1)).toBe(ledgerIdempotencyKey.leasePayment(U1));
    expect(ledgerIdempotencyKey.leasePayment(U1)).not.toBe(ledgerIdempotencyKey.leasePayment(U2));
    const { importOpening, ...single } = ledgerIdempotencyKey;
    const keys = [...Object.values(single).map((build) => build(U1)), importOpening(U1, "ARS", 1)];
    for (const key of keys) {
      expect(LedgerIdempotencyKeySchema.safeParse(key).success).toBe(true);
    }
    expect(() => importOpening(U1, "ARS", 0)).toThrow(RangeError);
    expect(() => importOpening(U1, "ARS", 1.5)).toThrow(RangeError);
  });

  it("rechazan un ID que no es UUID (nunca texto libre ni datos personales en la clave)", () => {
    expect(() => ledgerIdempotencyKey.leasePayment("García 123")).toThrow();
    expect(() => ledgerIdempotencyKey.installmentIssue("")).toThrow();
  });

  it("LedgerIdempotencyKeySchema: válido 1 a 200 caracteres; inválido vacío, 201 o con espacios", () => {
    expect(LedgerIdempotencyKeySchema.safeParse("x").success).toBe(true);
    expect(LedgerIdempotencyKeySchema.safeParse("a".repeat(200)).success).toBe(true);
    const empty = LedgerIdempotencyKeySchema.safeParse("");
    expect(empty.success).toBe(false);
    if (!empty.success) {
      expect(empty.error.issues[0]?.message).toBe("La clave de idempotencia no puede estar vacía");
    }
    const long = LedgerIdempotencyKeySchema.safeParse("a".repeat(201));
    expect(long.success).toBe(false);
    if (!long.success)
      expect(long.error.issues[0]?.message).toBe("La clave de idempotencia es demasiado larga");
    expect(LedgerIdempotencyKeySchema.safeParse("con espacio").success).toBe(false);
  });
});

describe("classifyOccurredOn (O-15)", () => {
  const today = "2026-04-08";

  it("hoy y hasta 62 días atrás es válido", () => {
    expect(LEDGER_MAX_BACKDATE_DAYS).toBe(62);
    expect(classifyOccurredOn("2026-04-08", today)).toBe("ok");
    expect(classifyOccurredOn("2026-04-07", today)).toBe("ok");
    expect(classifyOccurredOn("2026-02-05", today)).toBe("ok"); // exactamente 62 días
  });

  it("mañana es futuro; 63 días atrás es demasiado antiguo (solo el owner)", () => {
    expect(classifyOccurredOn("2026-04-09", today)).toBe("future");
    expect(classifyOccurredOn("2027-01-01", today)).toBe("future");
    expect(classifyOccurredOn("2026-02-04", today)).toBe("too_old"); // 63 días
    expect(classifyOccurredOn("2025-01-01", today)).toBe("too_old");
  });

  it("cuenta días de calendario a través de un año bisiesto", () => {
    expect(classifyOccurredOn("2028-01-01", "2028-03-03")).toBe("ok"); // 62 días con el 29/02
    expect(classifyOccurredOn("2027-12-31", "2028-03-03")).toBe("too_old"); // 63
  });

  it("lanza con una fecha que no existe", () => {
    expect(() => classifyOccurredOn("2026-02-30", today)).toThrow(RangeError);
  });
});

describe("saldos (INV-04)", () => {
  it("accountBalance: deudor = débitos − créditos; acreedor = créditos − débitos; puede ser negativo", () => {
    expect(accountBalance("debit", 42_447_200n, 42_447_200n)).toBe(0n);
    expect(accountBalance("debit", 100n, 30n)).toBe(70n);
    expect(accountBalance("credit", 30n, 100n)).toBe(70n);
    expect(accountBalance("credit", 100n, 30n)).toBe(-70n);
    expect(accountBalance("debit", 0n, 5n)).toBe(-5n);
  });

  it("entryEffectOnBalance: suma si va del lado normal, resta si no", () => {
    expect(entryEffectOnBalance("debit", "debit", 10n)).toBe(10n);
    expect(entryEffectOnBalance("debit", "credit", 10n)).toBe(-10n);
    expect(entryEffectOnBalance("credit", "credit", 10n)).toBe(10n);
    expect(entryEffectOnBalance("credit", "debit", 10n)).toBe(-10n);
  });

  it("acumular los efectos de los movimientos da el saldo (CO-01: 1.4 queda en 0 tras el cobro)", () => {
    const movements = [
      { direction: "debit", amount: 42_447_200n }, // cuota
      { direction: "credit", amount: 42_447_200n }, // cobro
    ] as const;
    const byEffect = movements.reduce(
      (acc, m) => acc + entryEffectOnBalance("debit", m.direction, m.amount),
      0n,
    );
    const byTotals = accountBalance("debit", 42_447_200n, 42_447_200n);
    expect(byEffect).toBe(0n);
    expect(byEffect).toBe(byTotals);
  });

  it("trialBalanceColumns: el neto va a la columna del lado en que quedó", () => {
    expect(trialBalanceColumns(100n, 30n)).toEqual({ debitBalance: 70n, creditBalance: 0n });
    expect(trialBalanceColumns(30n, 100n)).toEqual({ debitBalance: 0n, creditBalance: 70n });
    expect(trialBalanceColumns(50n, 50n)).toEqual({ debitBalance: 0n, creditBalance: 0n });
  });
});

describe("ReversalSchema", () => {
  it("válido: un motivo codificado", () => {
    expect(ReversalSchema.safeParse({ reasonCode: "wrong_amount" }).success).toBe(true);
    expect(ReversalSchema.safeParse({ reasonCode: "other" }).success).toBe(true);
  });

  it("inválido: sin motivo, motivo desconocido y texto libre (no se admite)", () => {
    expect(ReversalSchema.safeParse({}).success).toBe(false);
    const unknown = ReversalSchema.safeParse({ reasonCode: "me_equivoque" });
    expect(unknown.success).toBe(false);
    if (!unknown.success)
      expect(unknown.error.issues[0]?.message).toBe("El motivo de la reversa no es válido");
    // Zod descarta lo no declarado: el texto libre nunca llega al servicio.
    const parsed = ReversalSchema.parse({ reasonCode: "duplicate", note: "Pérez pagó dos veces" });
    expect(parsed).toEqual({ reasonCode: "duplicate" });
  });
});

describe("consultas del libro", () => {
  it("LedgerTransactionListQuerySchema: válida con rango y tipo; la paginación llega como texto", () => {
    const parsed = LedgerTransactionListQuerySchema.parse({
      from: "2026-04-01",
      to: "2026-04-30",
      kind: "lease_payment",
      page: "2",
    });
    expect(parsed.page).toBe(2);
    expect(parsed.kind).toBe("lease_payment");
    expect(LedgerTransactionListQuerySchema.safeParse({}).success).toBe(true);
  });

  it("LedgerTransactionListQuerySchema: inválida con «desde» posterior a «hasta», fecha mala o tipo desconocido", () => {
    const reversed = LedgerTransactionListQuerySchema.safeParse({
      from: "2026-05-01",
      to: "2026-04-01",
    });
    expect(reversed.success).toBe(false);
    if (!reversed.success) {
      expect(reversed.error.issues[0]?.message).toBe(
        "La fecha «desde» no puede ser posterior a «hasta»",
      );
    }
    expect(LedgerTransactionListQuerySchema.safeParse({ from: "2026-02-30" }).success).toBe(false);
    expect(LedgerTransactionListQuerySchema.safeParse({ kind: "otro" }).success).toBe(false);
    expect(
      LedgerTransactionListQuerySchema.safeParse({ from: "2026-04-01", to: "2026-04-01" }).success,
    ).toBe(true);
  });

  it("LedgerMovementsQuerySchema: mismo rango coherente", () => {
    expect(
      LedgerMovementsQuerySchema.safeParse({ from: "2026-04-01", to: "2026-04-30" }).success,
    ).toBe(true);
    expect(
      LedgerMovementsQuerySchema.safeParse({ from: "2026-04-30", to: "2026-04-01" }).success,
    ).toBe(false);
  });

  it("OwnerStatementQuerySchema: exige la moneda de gestión", () => {
    expect(OwnerStatementQuerySchema.safeParse({ currency: "ARS" }).success).toBe(true);
    expect(OwnerStatementQuerySchema.safeParse({}).success).toBe(false);
    expect(OwnerStatementQuerySchema.safeParse({ currency: "BRL" }).success).toBe(false);
  });

  it("TrialBalanceQuerySchema: asOf opcional y con fecha real", () => {
    expect(TrialBalanceQuerySchema.safeParse({}).success).toBe(true);
    expect(TrialBalanceQuerySchema.safeParse({ asOf: "2026-04-30" }).success).toBe(true);
    expect(TrialBalanceQuerySchema.safeParse({ asOf: "30/04/2026" }).success).toBe(false);
  });
});

describe("DTOs del libro", () => {
  const transaction = {
    id: U1,
    kind: "lease_payment",
    occurredOn: "2026-04-08",
    source: { type: "lease_payment", id: U3 },
    reversesTransactionId: null,
    reversedByTransactionId: null,
    reasonCode: null,
    createdBy: U2,
    createdAt: "2026-04-08T15:30:00.000Z",
    entries: [
      { lineNo: 1, account, direction: "credit", amount: 42_447_200, currency: "ARS" },
      {
        lineNo: 2,
        account: { ...account, id: U4, code: "1.2", name: "Banco – fondos de terceros" },
        direction: "debit",
        amount: 42_447_200,
        currency: "ARS",
      },
    ],
  };

  it("LedgerTransactionDtoSchema: válido con sus movimientos; el tenant y la clave no salen", () => {
    expect(LedgerTransactionDtoSchema.safeParse(transaction).success).toBe(true);
    const parsed = LedgerTransactionDtoSchema.parse({
      ...transaction,
      tenantId: U4,
      idempotencyKey: "lease_payment:x",
      txid: 77,
    });
    expect(parsed).not.toHaveProperty("tenantId");
    expect(parsed).not.toHaveProperty("idempotencyKey");
    expect(parsed).not.toHaveProperty("txid");
  });

  it("LedgerTransactionDtoSchema: inválido con un solo movimiento, monto negativo o decimal", () => {
    expect(
      LedgerTransactionDtoSchema.safeParse({
        ...transaction,
        entries: transaction.entries.slice(0, 1),
      }).success,
    ).toBe(false);
    const negative = {
      ...transaction,
      entries: [{ ...transaction.entries[0], amount: -1 }, transaction.entries[1]],
    };
    expect(LedgerTransactionDtoSchema.safeParse(negative).success).toBe(false);
    const decimal = {
      ...transaction,
      entries: [{ ...transaction.entries[0], amount: 10.5 }, transaction.entries[1]],
    };
    expect(LedgerTransactionDtoSchema.safeParse(decimal).success).toBe(false);
  });

  it("LedgerAccountDtoSchema: válido; inválido con código fuera del plan", () => {
    expect(LedgerAccountDtoSchema.safeParse(account).success).toBe(true);
    expect(LedgerAccountDtoSchema.safeParse({ ...account, code: "9.9" }).success).toBe(false);
  });

  it("AccountStatementDtoSchema: sección con saldo inicial, movimientos y saldo final", () => {
    const statement = {
      from: "2026-04-01",
      to: "2026-04-30",
      currency: "ARS",
      sections: [
        {
          account,
          openingBalance: 0,
          totalDebit: 42_447_200,
          totalCredit: 42_447_200,
          closingBalance: 0,
          lines: [
            {
              transactionId: U3,
              lineNo: 1,
              occurredOn: "2026-04-01",
              kind: "installment_issue",
              source: { type: "installment", id: U4 },
              direction: "debit",
              amount: 42_447_200,
              currency: "ARS",
              createdAt: "2026-04-01T03:00:00.000Z",
              balanceAfter: 42_447_200,
            },
          ],
        },
      ],
    };
    expect(AccountStatementDtoSchema.safeParse(statement).success).toBe(true);
    expect(AccountStatementDtoSchema.safeParse({ ...statement, to: "2026-04-31" }).success).toBe(
      false,
    );
    const noBalance = {
      ...statement,
      sections: [{ ...statement.sections[0], closingBalance: 1.5 }],
    };
    expect(AccountStatementDtoSchema.safeParse(noBalance).success).toBe(false);
  });

  it("TrialBalanceDto: la suma cuadra y `balanced` debe coincidir con los totales", () => {
    const currency = {
      currency: "ARS",
      rows: [
        { account, debitTotal: 100, creditTotal: 0, debitBalance: 100, creditBalance: 0 },
        {
          account: { ...account, id: U4, code: "2.1", type: "liability", normalBalance: "credit" },
          debitTotal: 0,
          creditTotal: 100,
          debitBalance: 0,
          creditBalance: 100,
        },
      ],
      totalDebitBalance: 100,
      totalCreditBalance: 100,
      balanced: true,
    };
    expect(TrialBalanceCurrencyDtoSchema.safeParse(currency).success).toBe(true);
    expect(
      TrialBalanceDtoSchema.safeParse({ asOf: "2026-04-30", currencies: [currency] }).success,
    ).toBe(true);

    const lying = TrialBalanceCurrencyDtoSchema.safeParse({ ...currency, totalCreditBalance: 90 });
    expect(lying.success).toBe(false);
    if (!lying.success) {
      expect(lying.error.issues[0]?.message).toBe(
        "El indicador de balance no coincide con los totales",
      );
    }
    expect(
      TrialBalanceCurrencyDtoSchema.safeParse({
        ...currency,
        totalCreditBalance: 90,
        balanced: false,
      }).success,
    ).toBe(true);
    expect(TrialBalanceDtoSchema.safeParse({ asOf: "ayer", currencies: [currency] }).success).toBe(
      false,
    );
  });
});
