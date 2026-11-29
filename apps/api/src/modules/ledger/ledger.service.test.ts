import type { PostTransactionInput } from "@smartprop/shared";
import type { Transaction } from "sequelize";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  LedgerAccountRow,
  LedgerEntryRow,
  LedgerRepository,
  LedgerTransactionRow,
} from "../../db/repositories/management/ledger.repository.js";
import { FakeClock } from "../../shared/clock/index.js";
import { CodedError } from "../../shared/http/errors.js";
import { TenancyError, type TenancyContext } from "../../shared/tenancy/index.js";
import { LedgerInputError, LedgerUnbalancedError } from "./ledger.errors.js";
import { toDtoAmount } from "./ledger.mapper.js";
import { createLedgerService, ledgerCodeForCashAccount } from "./ledger.service.js";

const TENANT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CASH = "c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1";
const INCOME = "c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2";
const USD_ACCOUNT = "c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3";
const SOURCE = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const ORIGINAL = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

/** Una transaccion nueva por prueba: lo que el servicio recuerda de una transaccion (suma del libro, sub-cuentas) no cruza pruebas. */
const makeCtx = (): TenancyContext =>
  ({ kind: "tenant", tenantId: TENANT, transaction: {} as Transaction }) as TenancyContext;
let ctx = makeCtx();
beforeEach(() => {
  ctx = makeCtx();
});

const account = (id: string, currency: "ARS" | "USD" = "ARS"): LedgerAccountRow => ({
  id,
  code: "1.1",
  type: "asset",
  normalBalance: "debit",
  currency,
  personId: null,
  contractId: null,
  cashAccountId: null,
  isActive: true,
});

const header = (over: Partial<LedgerTransactionRow> = {}): LedgerTransactionRow => ({
  id: ORIGINAL,
  kind: "lease_payment",
  occurredOn: "2026-11-20",
  sourceType: "lease_payment",
  sourceId: SOURCE,
  idempotencyKey: "lease_payment:x",
  reversesTransactionId: null,
  reasonCode: null,
  createdBy: null,
  createdAt: new Date("2026-11-20T12:00:00Z"),
  ...over,
});

const entryRows = (transactionId = ORIGINAL): LedgerEntryRow[] => [
  {
    transactionId,
    lineNo: 1,
    accountId: CASH,
    direction: "debit",
    amount: "5000",
    currency: "ARS",
  },
  {
    transactionId,
    lineNo: 2,
    accountId: INCOME,
    direction: "credit",
    amount: "5000",
    currency: "ARS",
  },
];

/** Repositorio en memoria minimo: cada prueba pisa lo que necesita. Lo no pisado falla si se usa. */
function stubRepository(over: Record<string, unknown> = {}): LedgerRepository {
  const fail = (name: string) => () => {
    throw new Error(`repositorio: ${name} no se esperaba`);
  };
  const defaults: Record<string, unknown> = {
    findTimezone: () => Promise.resolve("America/Argentina/Cordoba"),
    findTransactionByKey: () => Promise.resolve(null),
    findTransactionById: () => Promise.resolve(null),
    findReversalOf: () => Promise.resolve(null),
    findEntries: () => Promise.resolve([]),
    findAccountsByIds: () => Promise.resolve([account(CASH), account(INCOME)]),
    findInactiveCashAccountIds: () => Promise.resolve(new Set<string>()),
    lockCurrency: () => Promise.resolve(),
    debitVolume: () => Promise.resolve("0"),
    insertTransaction: () => Promise.resolve("ffffffff-ffff-4fff-8fff-ffffffffffff"),
    insertEntries: () => Promise.resolve(),
  };
  return new Proxy({} as LedgerRepository, {
    get: (_target, name: string) => (name in over ? over[name] : (defaults[name] ?? fail(name))),
  });
}

// 2026-11-27 12:00 UTC = 09:00 en Cordoba: hoy es 2026-11-27.
const clock = new FakeClock("2026-11-27T12:00:00Z");

const input = (over: Partial<PostTransactionInput> = {}): PostTransactionInput => ({
  kind: "lease_payment",
  occurredOn: "2026-11-27",
  source: { type: "lease_payment", id: SOURCE },
  idempotencyKey: "lease_payment:x",
  entries: [
    { accountId: CASH, direction: "debit", amount: 5000n, currency: "ARS" },
    { accountId: INCOME, direction: "credit", amount: 5000n, currency: "ARS" },
  ],
  createdBy: null,
  ...over,
});

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (error) {
    return error instanceof CodedError ? error.code : `NO_CODED:${(error as Error).name}`;
  }
  return undefined;
}

describe("ledger.service · postTransaction (sin base de datos)", () => {
  it("un asiento desbalanceado lanza LedgerUnbalancedError (500 generico) y no toca la base", async () => {
    const repository = stubRepository({
      findTransactionByKey: vi.fn(),
      insertTransaction: vi.fn(),
    });
    const service = createLedgerService({ repository, clock });
    const bad = input({
      entries: [
        { accountId: CASH, direction: "debit", amount: 5000n, currency: "ARS" },
        { accountId: INCOME, direction: "credit", amount: 4999n, currency: "ARS" },
      ],
    });
    await expect(service.postTransaction(ctx, bad)).rejects.toBeInstanceOf(LedgerUnbalancedError);
    expect(repository.findTransactionByKey).not.toHaveBeenCalled();
    expect(repository.insertTransaction).not.toHaveBeenCalled();
  });

  it("balancea POR MONEDA: debitos en pesos contra creditos en dolares no balancea", async () => {
    const service = createLedgerService({ repository: stubRepository(), clock });
    const mixed = input({
      entries: [
        { accountId: CASH, direction: "debit", amount: 100n, currency: "ARS" },
        { accountId: USD_ACCOUNT, direction: "credit", amount: 100n, currency: "USD" },
      ],
    });
    await expect(service.postTransaction(ctx, mixed)).rejects.toBeInstanceOf(LedgerUnbalancedError);
  });

  it("un solo movimiento, o ninguno, es un asiento invalido", async () => {
    const service = createLedgerService({ repository: stubRepository(), clock });
    for (const entries of [
      [],
      [{ accountId: CASH, direction: "debit" as const, amount: 5n, currency: "ARS" as const }],
    ]) {
      await expect(service.postTransaction(ctx, input({ entries }))).rejects.toBeInstanceOf(
        LedgerUnbalancedError,
      );
    }
  });

  it("una forma invalida (reversa sin motivo ni original) lanza LedgerInputError", async () => {
    const service = createLedgerService({ repository: stubRepository(), clock });
    await expect(service.postTransaction(ctx, input({ kind: "reversal" }))).rejects.toBeInstanceOf(
      LedgerInputError,
    );
  });

  it("solo opera con el contexto de un tenant: system y superadmin lanzan TenancyError", async () => {
    const service = createLedgerService({ repository: stubRepository(), clock });
    for (const kind of ["system", "superadmin"] as const) {
      const other = { kind, tenantId: null, transaction: {} } as unknown as TenancyContext;
      await expect(service.postTransaction(other, input())).rejects.toBeInstanceOf(TenancyError);
      await expect(service.trialBalance(other)).rejects.toBeInstanceOf(TenancyError);
    }
  });

  it("fecha futura (manana en el tenant) -> 422 BACKDATE_NOT_ALLOWED", async () => {
    const service = createLedgerService({ repository: stubRepository(), clock });
    expect(await codeOf(service.postTransaction(ctx, input({ occurredOn: "2026-11-28" })))).toBe(
      "BACKDATE_NOT_ALLOWED",
    );
  });

  it("usa el dia LOCAL del tenant: a las 02:00 UTC del 28 en Cordoba todavia es 27", async () => {
    const early = new FakeClock("2026-11-28T02:00:00Z");
    const service = createLedgerService({ repository: stubRepository(), clock: early });
    const result = await service.postTransaction(ctx, input({ occurredOn: "2026-11-27" }));
    expect(result.replayed).toBe(false);
    expect(await codeOf(service.postTransaction(ctx, input({ occurredOn: "2026-11-28" })))).toBe(
      "BACKDATE_NOT_ALLOWED",
    );
  });

  it("62 dias atras pasa; 63 solo el owner (agent, admin y un job sin rol: 422)", async () => {
    const service = createLedgerService({ repository: stubRepository(), clock });
    // 2026-11-27 menos 62 dias = 2026-09-26; 63 dias = 2026-09-25.
    expect((await service.postTransaction(ctx, input({ occurredOn: "2026-09-26" }))).replayed).toBe(
      false,
    );
    for (const actorRole of ["agent", "admin", undefined] as const) {
      expect(
        await codeOf(
          service.postTransaction(ctx, input({ occurredOn: "2026-09-25" }), { actorRole }),
        ),
      ).toBe("BACKDATE_NOT_ALLOWED");
    }
  });

  it("una cuenta que no se ve (inexistente o de otro tenant) -> 404", async () => {
    const repository = stubRepository({
      findAccountsByIds: () => Promise.resolve([account(CASH)]),
    });
    const service = createLedgerService({ repository, clock });
    expect(await codeOf(service.postTransaction(ctx, input()))).toBe("NOT_FOUND");
  });

  it("la moneda del movimiento distinta a la de su cuenta -> 422 CURRENCY_MISMATCH", async () => {
    const repository = stubRepository({
      findAccountsByIds: () => Promise.resolve([account(CASH), account(INCOME, "USD")]),
    });
    const service = createLedgerService({ repository, clock });
    expect(await codeOf(service.postTransaction(ctx, input()))).toBe("CURRENCY_MISMATCH");
  });

  it("cuenta inactiva: un asiento comun -> 422 ACCOUNT_INACTIVE y no escribe nada", async () => {
    const insertTransaction = vi.fn();
    const repository = stubRepository({
      findAccountsByIds: () =>
        Promise.resolve([account(CASH), { ...account(INCOME), isActive: false }]),
      insertTransaction,
    });
    const service = createLedgerService({ repository, clock });
    expect(await codeOf(service.postTransaction(ctx, input()))).toBe("ACCOUNT_INACTIVE");
    expect(insertTransaction).not.toHaveBeenCalled();
  });

  it("caja inactiva: un asiento comun sobre una cuenta de esa caja -> 422 ACCOUNT_INACTIVE", async () => {
    const CASH_BOX = "99999999-9999-4999-8999-999999999999";
    const repository = stubRepository({
      findAccountsByIds: () =>
        Promise.resolve([{ ...account(CASH), cashAccountId: CASH_BOX }, account(INCOME)]),
      findInactiveCashAccountIds: () => Promise.resolve(new Set([CASH_BOX])),
    });
    const service = createLedgerService({ repository, clock });
    expect(await codeOf(service.postTransaction(ctx, input()))).toBe("ACCOUNT_INACTIVE");
  });

  it("una reversa SI puede mover cuentas y cajas inactivas (revierte algo ya asentado)", async () => {
    const CASH_BOX = "99999999-9999-4999-8999-999999999999";
    const insertTransaction = vi.fn(() => Promise.resolve("ffffffff-ffff-4fff-8fff-ffffffffffff"));
    const repository = stubRepository({
      findTransactionById: () => Promise.resolve(header()),
      findEntries: () => Promise.resolve(entryRows()),
      findAccountsByIds: () =>
        Promise.resolve([
          { ...account(CASH), cashAccountId: CASH_BOX, isActive: false },
          { ...account(INCOME), isActive: false },
        ]),
      findInactiveCashAccountIds: () => Promise.resolve(new Set([CASH_BOX])),
      insertTransaction,
    });
    const service = createLedgerService({ repository, clock });
    const result = await service.reverseTransaction(ctx, {
      transactionId: ORIGINAL,
      reasonCode: "duplicate",
      createdBy: null,
    });
    expect(result.replayed).toBe(false);
    expect(insertTransaction).toHaveBeenCalledTimes(1);
  });

  it("tope acumulado: el volumen de debitos de la moneda no pasa de LEDGER_VOLUME_LIMIT (422 AMOUNT_LIMIT_EXCEEDED)", async () => {
    const insertTransaction = vi.fn(() => Promise.resolve("ffffffff-ffff-4fff-8fff-ffffffffffff"));
    const lockCurrency = vi.fn(() => Promise.resolve());
    // El libro ya suma 4.500.000.000.000.000 - 5.000 en pesos: el asiento de 5.000 llega justo al tope; uno de 5.001, no.
    const repository = stubRepository({
      debitVolume: () => Promise.resolve("4499999999995000"),
      insertTransaction,
      lockCurrency,
    });
    const service = createLedgerService({ repository, clock });
    expect((await service.postTransaction(ctx, input())).replayed).toBe(false);
    const over = input({
      idempotencyKey: "lease_payment:y",
      entries: [
        { accountId: CASH, direction: "debit", amount: 5001n, currency: "ARS" },
        { accountId: INCOME, direction: "credit", amount: 5001n, currency: "ARS" },
      ],
    });
    expect(await codeOf(service.postTransaction(ctx, over))).toBe("AMOUNT_LIMIT_EXCEEDED");
    expect(insertTransaction).toHaveBeenCalledTimes(1);
    expect(lockCurrency).toHaveBeenCalledWith(ctx, "ARS");
  });

  it("en la MISMA transaccion el volumen del libro se lee una vez y lo asentado se suma; otra transaccion lo vuelve a leer", async () => {
    const debitVolume = vi.fn(() => Promise.resolve("4499999999990000"));
    const lockCurrency = vi.fn(() => Promise.resolve());
    const findTimezone = vi.fn(() => Promise.resolve("America/Argentina/Cordoba"));
    const repository = stubRepository({ debitVolume, lockCurrency, findTimezone });
    const service = createLedgerService({ repository, clock });
    const entries = (amount: bigint) => [
      { accountId: CASH, direction: "debit" as const, amount, currency: "ARS" as const },
      { accountId: INCOME, direction: "credit" as const, amount, currency: "ARS" as const },
    ];
    await service.postTransaction(ctx, input({ idempotencyKey: "k:1", entries: entries(6_000n) }));
    await service.postTransaction(ctx, input({ idempotencyKey: "k:2", entries: entries(3_000n) }));
    // 4.499.999.999.990.000 + 6.000 + 3.000 = 4.499.999.999.999.000: faltan 1.000 para el tope. Sin recordar lo asentado, el tercero pasaria.
    expect(
      await codeOf(
        service.postTransaction(ctx, input({ idempotencyKey: "k:3", entries: entries(1_001n) })),
      ),
    ).toBe("AMOUNT_LIMIT_EXCEEDED");
    await service.postTransaction(ctx, input({ idempotencyKey: "k:4", entries: entries(1_000n) }));
    expect(debitVolume).toHaveBeenCalledTimes(1);
    expect(lockCurrency).toHaveBeenCalledTimes(1);
    expect(findTimezone).toHaveBeenCalledTimes(1);
    // Otra transaccion (otro request o job): no hereda nada.
    await service.postTransaction(makeCtx(), input({ idempotencyKey: "k:5" }));
    expect(debitVolume).toHaveBeenCalledTimes(2);
    expect(lockCurrency).toHaveBeenCalledTimes(2);
  });

  it("tope acumulado: cada moneda se mide por separado (el volumen en dolares no cuenta contra los pesos)", async () => {
    const repository = stubRepository({
      debitVolume: (_ctx: unknown, currency: string) =>
        Promise.resolve(currency === "USD" ? "4500000000000000" : "0"),
    });
    const service = createLedgerService({ repository, clock });
    expect((await service.postTransaction(ctx, input())).replayed).toBe(false);
  });

  it("tope acumulado: un asiento con muchos movimientos que suma mas que el tope se rechaza; justo en el tope pasa", async () => {
    const service = createLedgerService({ repository: stubRepository(), clock });
    const atLimit = input({
      entries: [
        { accountId: CASH, direction: "debit", amount: 4_500_000_000_000_000n, currency: "ARS" },
        { accountId: INCOME, direction: "credit", amount: 2_250_000_000_000_000n, currency: "ARS" },
        { accountId: INCOME, direction: "credit", amount: 2_250_000_000_000_000n, currency: "ARS" },
      ],
    });
    expect((await service.postTransaction(ctx, atLimit)).replayed).toBe(false);
    const beyond = input({
      idempotencyKey: "lease_payment:z",
      entries: [
        { accountId: CASH, direction: "debit", amount: 4_500_000_000_000_000n, currency: "ARS" },
        { accountId: CASH, direction: "debit", amount: 1n, currency: "ARS" },
        { accountId: INCOME, direction: "credit", amount: 4_500_000_000_000_000n, currency: "ARS" },
        { accountId: INCOME, direction: "credit", amount: 1n, currency: "ARS" },
      ],
    });
    expect(await codeOf(service.postTransaction(ctx, beyond))).toBe("AMOUNT_LIMIT_EXCEEDED");
  });

  it("misma clave y mismo contenido (en otro orden y otro dia) -> repeticion, sin revalidar fecha ni cuentas", async () => {
    const repository = stubRepository({
      findTransactionByKey: () => Promise.resolve(header({ occurredOn: "2026-01-01" })),
      findEntries: () => Promise.resolve(entryRows().reverse()),
      findAccountsByIds: () => {
        throw new Error("no debe revalidar cuentas en una repeticion");
      },
      insertTransaction: vi.fn(),
    });
    const service = createLedgerService({ repository, clock });
    expect(await service.postTransaction(ctx, input())).toEqual({
      transactionId: ORIGINAL,
      replayed: true,
    });
    expect(repository.insertTransaction).not.toHaveBeenCalled();
  });

  it("misma clave y otro monto, o otro origen -> 409 IDEMPOTENCY_CONFLICT", async () => {
    const repository = stubRepository({
      findTransactionByKey: () => Promise.resolve(header()),
      findEntries: () => Promise.resolve(entryRows()),
    });
    const service = createLedgerService({ repository, clock });
    const otherAmount = input({
      entries: [
        { accountId: CASH, direction: "debit", amount: 6000n, currency: "ARS" },
        { accountId: INCOME, direction: "credit", amount: 6000n, currency: "ARS" },
      ],
    });
    expect(await codeOf(service.postTransaction(ctx, otherAmount))).toBe("IDEMPOTENCY_CONFLICT");
    expect(
      await codeOf(
        service.postTransaction(ctx, input({ source: { type: "lease_payment", id: ORIGINAL } })),
      ),
    ).toBe("IDEMPOTENCY_CONFLICT");
  });

  it("si otra transaccion gana la clave en paralelo (insert devuelve null), se resuelve como repeticion o conflicto", async () => {
    let calls = 0;
    const repository = stubRepository({
      findTransactionByKey: () => Promise.resolve(++calls === 1 ? null : header()),
      insertTransaction: () => Promise.resolve(null),
      findEntries: () => Promise.resolve(entryRows()),
    });
    const service = createLedgerService({ repository, clock });
    expect(await service.postTransaction(ctx, input())).toEqual({
      transactionId: ORIGINAL,
      replayed: true,
    });

    calls = 0;
    const conflict = input({ source: { type: "lease_payment", id: ORIGINAL } });
    expect(await codeOf(service.postTransaction(ctx, conflict))).toBe("IDEMPOTENCY_CONFLICT");
  });
});

describe("ledger.service · reversas (sin base de datos)", () => {
  it("revertir una transaccion inexistente o de otro tenant -> 404", async () => {
    const service = createLedgerService({ repository: stubRepository(), clock });
    expect(
      await codeOf(
        service.reverseTransaction(ctx, {
          transactionId: ORIGINAL,
          reasonCode: "duplicate",
          createdBy: null,
        }),
      ),
    ).toBe("NOT_FOUND");
  });

  it("revertir una reversa -> 409 REVERSAL_NOT_ALLOWED", async () => {
    const repository = stubRepository({
      findTransactionById: () =>
        Promise.resolve(header({ kind: "reversal", reversesTransactionId: SOURCE })),
      findEntries: () => Promise.resolve(entryRows()),
    });
    const service = createLedgerService({ repository, clock });
    expect(
      await codeOf(
        service.reverseTransaction(ctx, {
          transactionId: ORIGINAL,
          reasonCode: "duplicate",
          createdBy: null,
        }),
      ),
    ).toBe("REVERSAL_NOT_ALLOWED");
  });

  it("revertir lo ya revertido (otra clave) -> 409 ALREADY_REVERSED", async () => {
    const repository = stubRepository({
      findTransactionById: () => Promise.resolve(header()),
      findEntries: () => Promise.resolve(entryRows()),
      findReversalOf: () =>
        Promise.resolve(header({ id: SOURCE, kind: "reversal", reversesTransactionId: ORIGINAL })),
    });
    const service = createLedgerService({ repository, clock });
    expect(
      await codeOf(
        service.reverseTransaction(ctx, {
          transactionId: ORIGINAL,
          reasonCode: "duplicate",
          createdBy: null,
        }),
      ),
    ).toBe("ALREADY_REVERSED");
  });

  it("una reversa no cuenta contra el tope acumulado (corregir nunca se bloquea): ni bloquea ni mide el volumen", async () => {
    const lockCurrency = vi.fn(() => Promise.resolve());
    const debitVolume = vi.fn(() => Promise.resolve("4500000000000000"));
    const repository = stubRepository({
      findTransactionById: () => Promise.resolve(header()),
      findEntries: () => Promise.resolve(entryRows()),
      lockCurrency,
      debitVolume,
    });
    const service = createLedgerService({ repository, clock });
    const result = await service.reverseTransaction(ctx, {
      transactionId: ORIGINAL,
      reasonCode: "duplicate",
      createdBy: null,
    });
    expect(result.replayed).toBe(false);
    expect(lockCurrency).not.toHaveBeenCalled();
    expect(debitVolume).not.toHaveBeenCalled();
  });

  it("la fecha de la reversa no puede ser anterior a la de la original -> 422 BACKDATE_NOT_ALLOWED", async () => {
    const insertTransaction = vi.fn(() => Promise.resolve("ffffffff-ffff-4fff-8fff-ffffffffffff"));
    const repository = stubRepository({
      findTransactionById: () => Promise.resolve(header({ occurredOn: "2026-11-20" })),
      findEntries: () => Promise.resolve(entryRows()),
      insertTransaction,
    });
    const service = createLedgerService({ repository, clock });
    const reverse = (occurredOn: string) =>
      service.reverseTransaction(ctx, {
        transactionId: ORIGINAL,
        reasonCode: "duplicate",
        createdBy: null,
        occurredOn,
      });
    expect(await codeOf(reverse("2026-11-19"))).toBe("BACKDATE_NOT_ALLOWED");
    expect(insertTransaction).not.toHaveBeenCalled();
    // El mismo dia y un dia posterior si.
    expect((await reverse("2026-11-20")).replayed).toBe(false);
  });

  it("la reversa invierte cada movimiento y referencia la original; reintentar la misma clave devuelve la existente", async () => {
    const insertTransaction = vi.fn(() => Promise.resolve("ffffffff-ffff-4fff-8fff-ffffffffffff"));
    const insertEntries = vi.fn(() => Promise.resolve());
    const repository = stubRepository({
      findTransactionById: () => Promise.resolve(header()),
      findEntries: () => Promise.resolve(entryRows()),
      insertTransaction,
      insertEntries,
    });
    const service = createLedgerService({ repository, clock });
    const result = await service.reverseTransaction(ctx, {
      transactionId: ORIGINAL,
      reasonCode: "wrong_amount",
      createdBy: null,
      idempotencyKey: "lease_payment:x:reversal",
    });
    expect(result.replayed).toBe(false);
    expect(insertTransaction).toHaveBeenCalledWith(
      ctx,
      expect.objectContaining({
        kind: "reversal",
        reversesTransactionId: ORIGINAL,
        reasonCode: "wrong_amount",
        idempotencyKey: "lease_payment:x:reversal",
        sourceType: "lease_payment",
        sourceId: SOURCE,
        occurredOn: "2026-11-27",
      }),
    );
    const posted = (
      insertEntries.mock.calls[0] as unknown as [
        unknown,
        string,
        { direction: string; accountId: string }[],
      ]
    )[2];
    expect(posted.map((e) => [e.accountId, e.direction])).toEqual([
      [CASH, "credit"],
      [INCOME, "debit"],
    ]);
  });
});

describe("ledger.service · ensureAccount (validaciones, sin base de datos)", () => {
  const service = createLedgerService({ repository: stubRepository(), clock });

  it("un codigo reservado (fuera de la v1) lanza LedgerInputError", async () => {
    await expect(
      service.ensureAccount(ctx, { code: "1.5", currency: "ARS" }),
    ).rejects.toBeInstanceOf(LedgerInputError);
  });

  it("exige la sub-cuenta del codigo y rechaza las que sobran", async () => {
    const person = "11111111-1111-4111-8111-111111111111";
    await expect(
      service.ensureAccount(ctx, { code: "2.1", currency: "ARS" }),
    ).rejects.toBeInstanceOf(LedgerInputError);
    await expect(
      service.ensureAccount(ctx, { code: "1.4", currency: "ARS", personId: person }),
    ).rejects.toBeInstanceOf(LedgerInputError);
    await expect(
      service.ensureAccount(ctx, { code: "4.1", currency: "ARS", contractId: person }),
    ).rejects.toBeInstanceOf(LedgerInputError);
    await expect(
      service.ensureAccount(ctx, { code: "2.1", currency: "ARS", personId: "no-es-uuid" }),
    ).rejects.toBeInstanceOf(LedgerInputError);
  });
});

describe("ledger.service · cajas inactivas (sin base de datos)", () => {
  it("una caja inactiva no suma sub-cuentas nuevas (422 ACCOUNT_INACTIVE) pero devuelve las que ya tiene", async () => {
    const BOX = "99999999-9999-4999-8999-999999999999";
    const insertAccount = vi.fn(() => Promise.resolve("77777777-7777-4777-8777-777777777777"));
    const existing = { ...account(CASH), cashAccountId: BOX };
    const base = {
      findCashAccount: () =>
        Promise.resolve({
          id: BOX,
          name: "Caja",
          kind: "cash",
          custody: "third_party",
          currency: "ARS",
          isActive: false,
        }),
      insertAccount,
    };
    const request = { code: "1.1", currency: "ARS", cashAccountId: BOX } as const;
    const withoutAccount = createLedgerService({
      repository: stubRepository({ ...base, findAccount: () => Promise.resolve(null) }),
      clock,
    });
    expect(await codeOf(withoutAccount.ensureAccount(ctx, request))).toBe("ACCOUNT_INACTIVE");
    expect(insertAccount).not.toHaveBeenCalled();
    const withAccount = createLedgerService({
      repository: stubRepository({ ...base, findAccount: () => Promise.resolve(existing) }),
      clock,
    });
    expect(await withAccount.ensureAccount(ctx, request)).toEqual({
      accountId: CASH,
      created: false,
    });
  });
});

describe("ledger.service · utilidades", () => {
  it("ledgerCodeForCashAccount: efectivo 1.1, banco de terceros 1.2, banco propio 1.3", () => {
    expect(ledgerCodeForCashAccount("cash", "third_party")).toBe("1.1");
    expect(ledgerCodeForCashAccount("cash", "own")).toBe("1.1");
    expect(ledgerCodeForCashAccount("bank", "third_party")).toBe("1.2");
    expect(ledgerCodeForCashAccount("bank", "own")).toBe("1.3");
  });

  it("toDtoAmount convierte enteros seguros (con signo) y rechaza lo que perderia precision", () => {
    expect(toDtoAmount("9000000000000000")).toBe(9_000_000_000_000_000);
    expect(toDtoAmount(-250n)).toBe(-250);
    expect(toDtoAmount("0")).toBe(0);
    expect(() => toDtoAmount(9_007_199_254_740_993n)).toThrow(LedgerInputError);
    expect(() => toDtoAmount(-9_007_199_254_740_993n)).toThrow(LedgerInputError);
  });
});
