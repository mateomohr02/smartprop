import type { PostTransactionInput } from "@smartprop/shared";
import type { Transaction } from "sequelize";
import { describe, expect, it, vi } from "vitest";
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

const ctx = { kind: "tenant", tenantId: TENANT, transaction: {} as Transaction } as TenancyContext;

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
