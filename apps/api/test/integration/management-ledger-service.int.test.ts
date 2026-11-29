import { randomUUID } from "node:crypto";
import {
  ApiErrorResponseSchema,
  LedgerTransactionDtoSchema,
  LedgerTransactionListDtoSchema,
  TrialBalanceDtoSchema,
  apiSuccessSchema,
  type LedgerAccountCode,
  type ManagementCurrency,
  type PostTransactionInput,
  type TrialBalanceDto,
  type UserRole,
} from "@smartprop/shared";
import express, { type RequestHandler } from "express";
import type { Client } from "pg";
import type { Sequelize } from "sequelize";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initModels } from "../../src/db/models/index.js";
import { createLedgerRepository } from "../../src/db/repositories/management/ledger.repository.js";
import {
  alreadyReversed,
  createLedgerService,
  IdempotencyConflictError,
  LEDGER_VOLUME_LIMIT,
  LedgerInputError,
  LedgerUnbalancedError,
  registerLedgerRoutes,
  type LedgerService,
  type PostTransactionOptions,
  type ReverseTransactionInput,
} from "../../src/modules/ledger/index.js";
import { FakeClock } from "../../src/shared/clock/index.js";
import {
  createManagementRouteRegistry,
  findUngatedManagementRoutes,
} from "../../src/modules/management/management.registry.js";
import { CodedError } from "../../src/shared/http/errors.js";
import { createRouteRegistry } from "../../src/shared/http/route-registry.js";
import { createErrorHandler, notFoundHandler } from "../../src/shared/middlewares/errorHandler.js";
import {
  createTenantTransactionMiddleware,
  withSuperadminContext,
  withSystemContext,
  withTenantContext,
  type TenancyContext,
} from "../../src/shared/tenancy/index.js";
import { connectSequelize } from "../../test-utils/migrations.js";
import { seedDraftContract, seedPerson } from "../../test-utils/management-fixtures.js";
import { startPostgres, type TestPostgres } from "../../test-utils/postgres.js";

/**
 * Modulo `ledger` (D47, GM1-03) contra un Postgres real con RLS: el servicio corre con el rol `app`, igual que en produccion. Cubre
 * INV-01 (balance por moneda), INV-03 (a lo sumo una reversa, saldo neto cero), INV-04 (saldo = suma de movimientos), SEC-23
 * (asiento desbalanceado), L22-03, L22-04, L22-14 (reversa idempotente), O-15 (fechas hacia atras) y el aislamiento basico.
 * Hoy es el 2026-11-27 en `America/Argentina/Cordoba` (reloj falso).
 */

const TODAY = "2026-11-27";
const NOW = "2026-11-27T12:00:00Z";

interface World {
  tenantId: string;
  ownerId: string;
  agentId: string;
  cashArs: string;
  cashUsd: string;
  bankOwnArs: string;
}

type Entry = PostTransactionInput["entries"][number];

describe("modulo ledger · servicio y lectura (Postgres real)", () => {
  let pg: TestPostgres;
  let migrator: Client;
  let sequelize: Sequelize;
  let ledger: LedgerService;
  const clock = new FakeClock(NOW);
  let counter = 0;

  const key = (): string => `test:${String(++counter)}:${randomUUID()}`;
  const scalar = async <T>(sql: string, params: unknown[] = []): Promise<T> =>
    (await migrator.query<{ v: T }>(sql, params)).rows[0]!.v;
  const countTransactions = async (idempotencyKey: string): Promise<number> =>
    Number(
      await scalar<string>(
        `SELECT count(*) AS v FROM "LedgerTransaction" WHERE "idempotencyKey" = $1`,
        [idempotencyKey],
      ),
    );

  async function newWorld(label: string): Promise<World> {
    const tenantId = (
      await migrator.query<{ id: string }>(
        `INSERT INTO "Tenant" ("slug","timezone") VALUES ($1,'America/Argentina/Cordoba') RETURNING "id"`,
        [`ledger-${label}-${randomUUID().slice(0, 8)}`],
      )
    ).rows[0]!.id;
    const user = async (role: string): Promise<string> =>
      (
        await migrator.query<{ id: string }>(
          `INSERT INTO "User" ("tenantId","role","email","emailNorm","name","passwordHash")
           VALUES ($1,$2,$3,$3,$4,'hash-de-prueba') RETURNING "id"`,
          [tenantId, role, `${role}-${randomUUID().slice(0, 8)}@example.com`, `Usuario ${role}`],
        )
      ).rows[0]!.id;
    const cash = async (
      kind: string,
      custody: string,
      currency: string,
      name: string,
    ): Promise<string> =>
      (
        await migrator.query<{ id: string }>(
          `INSERT INTO "CashAccount" ("tenantId","name","kind","custody","currency") VALUES ($1,$2,$3,$4,$5) RETURNING "id"`,
          [tenantId, name, kind, custody, currency],
        )
      ).rows[0]!.id;
    return {
      tenantId,
      ownerId: await user("owner"),
      agentId: await user("agent"),
      cashArs: await cash("cash", "third_party", "ARS", "Caja pesos"),
      cashUsd: await cash("cash", "third_party", "USD", "Caja dolares"),
      bankOwnArs: await cash("bank", "own", "ARS", "Banco propio"),
    };
  }

  const inTenant = <T>(w: World, fn: (ctx: TenancyContext) => Promise<T>): Promise<T> =>
    withTenantContext(sequelize, w.tenantId, fn);

  async function account(
    w: World,
    code: LedgerAccountCode,
    currency: ManagementCurrency,
    subject: { personId?: string; contractId?: string; cashAccountId?: string } = {},
  ): Promise<string> {
    return (await inTenant(w, (ctx) => ledger.ensureAccount(ctx, { code, currency, ...subject })))
      .accountId;
  }

  const cashAccount = (w: World, currency: ManagementCurrency = "ARS"): Promise<string> =>
    account(w, "1.1", currency, { cashAccountId: currency === "ARS" ? w.cashArs : w.cashUsd });
  const incomeAccount = (w: World, currency: ManagementCurrency = "ARS"): Promise<string> =>
    account(w, "4.1", currency);

  const pair = (
    debit: string,
    credit: string,
    amount: bigint,
    currency: ManagementCurrency = "ARS",
  ): Entry[] => [
    { accountId: debit, direction: "debit", amount, currency },
    { accountId: credit, direction: "credit", amount, currency },
  ];

  function post(
    w: World,
    entries: Entry[],
    over: Partial<PostTransactionInput> = {},
    options: PostTransactionOptions = {},
  ): Promise<{ transactionId: string; replayed: boolean }> {
    return inTenant(w, (ctx) =>
      ledger.postTransaction(
        ctx,
        {
          kind: "lease_payment",
          occurredOn: TODAY,
          source: { type: "lease_payment", id: randomUUID() },
          idempotencyKey: key(),
          entries,
          createdBy: null,
          ...over,
        },
        options,
      ),
    );
  }

  async function codeOf(promise: Promise<unknown>): Promise<string> {
    try {
      await promise;
    } catch (error) {
      return error instanceof CodedError ? error.code : `NO_CODED:${(error as Error).name}`;
    }
    return "OK";
  }

  beforeAll(async () => {
    pg = await startPostgres();
    migrator = await pg.connect("migrator");
    sequelize = connectSequelize(pg.appUri, { poolMax: 10 });
    initModels(sequelize);
    ledger = createLedgerService({ repository: createLedgerRepository(sequelize), clock });
  }, 240_000);

  afterAll(async () => {
    await sequelize?.close();
    await migrator?.end();
    await pg?.stop();
  });

  describe("ensureAccount", () => {
    let w: World;
    beforeAll(async () => {
      w = await newWorld("ensure");
    });

    it("crea la sub-cuenta y la devuelve igual la segunda vez (idempotente)", async () => {
      const first = await inTenant(w, (ctx) =>
        ledger.ensureAccount(ctx, { code: "1.1", currency: "ARS", cashAccountId: w.cashArs }),
      );
      const second = await inTenant(w, (ctx) =>
        ledger.ensureAccount(ctx, { code: "1.1", currency: "ARS", cashAccountId: w.cashArs }),
      );
      expect(first.created).toBe(true);
      expect(second).toEqual({ accountId: first.accountId, created: false });
      const row = (
        await migrator.query(`SELECT * FROM "LedgerAccount" WHERE "id" = $1`, [first.accountId])
      ).rows[0];
      expect(row).toMatchObject({
        code: "1.1",
        type: "asset",
        normalBalance: "debit",
        currency: "ARS",
      });
    });

    it("deriva tipo y saldo normal del plan: pasivo e ingreso son acreedores, gasto es deudor", async () => {
      const person = await seedPerson(migrator, w.tenantId);
      const ids = {
        liability: await account(w, "2.1", "ARS", { personId: person }),
        income: await account(w, "4.4", "ARS"),
        expense: await account(w, "5.2", "ARS"),
        equity: await account(w, "3.1", "ARS"),
      };
      const rows = (
        await migrator.query<{ id: string; type: string; normalBalance: string }>(
          `SELECT "id","type","normalBalance" FROM "LedgerAccount" WHERE "id" = ANY($1)`,
          [Object.values(ids)],
        )
      ).rows;
      const by = (id: string) => rows.find((r) => r.id === id);
      expect(by(ids.liability)).toMatchObject({ type: "liability", normalBalance: "credit" });
      expect(by(ids.income)).toMatchObject({ type: "income", normalBalance: "credit" });
      expect(by(ids.expense)).toMatchObject({ type: "expense", normalBalance: "debit" });
      expect(by(ids.equity)).toMatchObject({ type: "equity", normalBalance: "credit" });
    });

    it("cuentas distintas por persona, contrato, caja y moneda", async () => {
      const [p1, p2] = [
        await seedPerson(migrator, w.tenantId),
        await seedPerson(migrator, w.tenantId),
      ];
      const c1 = await seedDraftContract(migrator, w.tenantId);
      const ids = new Set([
        await account(w, "2.1", "ARS", { personId: p1 }),
        await account(w, "2.1", "ARS", { personId: p2 }),
        await account(w, "2.1", "USD", { personId: p1 }),
        await account(w, "1.4", "ARS", { contractId: c1 }),
      ]);
      expect(ids.size).toBe(4);
    });

    it("varias llamadas en paralelo crean UNA sola cuenta", async () => {
      const person = await seedPerson(migrator, w.tenantId);
      const results = await Promise.all(
        Array.from({ length: 6 }, () =>
          inTenant(w, (ctx) =>
            ledger.ensureAccount(ctx, { code: "2.2", currency: "ARS", personId: person }),
          ),
        ),
      );
      expect(new Set(results.map((r) => r.accountId)).size).toBe(1);
      expect(results.filter((r) => r.created)).toHaveLength(1);
      expect(
        Number(
          await scalar<string>(`SELECT count(*) AS v FROM "LedgerAccount" WHERE "personId" = $1`, [
            person,
          ]),
        ),
      ).toBe(1);
    });

    it("la cuenta de una caja debe ser de su clase, custodia y moneda", async () => {
      // banco propio en pesos: 1.3 si; 1.1 y 1.2 no.
      expect(
        (
          await inTenant(w, (ctx) =>
            ledger.ensureAccount(ctx, {
              code: "1.3",
              currency: "ARS",
              cashAccountId: w.bankOwnArs,
            }),
          )
        ).created,
      ).toBe(true);
      for (const code of ["1.1", "1.2"] as const) {
        await expect(
          inTenant(w, (ctx) =>
            ledger.ensureAccount(ctx, { code, currency: "ARS", cashAccountId: w.bankOwnArs }),
          ),
        ).rejects.toBeInstanceOf(LedgerInputError);
      }
      expect(
        await codeOf(
          inTenant(w, (ctx) =>
            ledger.ensureAccount(ctx, { code: "1.1", currency: "USD", cashAccountId: w.cashArs }),
          ),
        ),
      ).toBe("CURRENCY_MISMATCH");
    });

    it("una caja de otro tenant o inexistente -> 404", async () => {
      const other = await newWorld("ensure-other");
      expect(
        await codeOf(
          inTenant(w, (ctx) =>
            ledger.ensureAccount(ctx, {
              code: "1.1",
              currency: "ARS",
              cashAccountId: other.cashArs,
            }),
          ),
        ),
      ).toBe("NOT_FOUND");
      expect(
        await codeOf(
          inTenant(w, (ctx) =>
            ledger.ensureAccount(ctx, {
              code: "1.1",
              currency: "ARS",
              cashAccountId: randomUUID(),
            }),
          ),
        ),
      ).toBe("NOT_FOUND");
    });
  });

  describe("postTransaction · balance (INV-01, SEC-23) y saldos (INV-04)", () => {
    let w: World;
    let cashArs: string;
    let cashUsd: string;
    let incomeArs: string;
    let incomeUsd: string;
    beforeAll(async () => {
      w = await newWorld("post");
      [cashArs, cashUsd, incomeArs, incomeUsd] = await Promise.all([
        cashAccount(w),
        cashAccount(w, "USD"),
        incomeAccount(w),
        incomeAccount(w, "USD"),
      ]);
    });

    it("persiste el asiento con sus movimientos numerados y el origen; el DTO cumple el contrato", async () => {
      const source = randomUUID();
      const result = await post(w, pair(cashArs, incomeArs, 150_000n), {
        source: { type: "lease_payment", id: source },
      });
      expect(result.replayed).toBe(false);
      const entries = (
        await migrator.query(
          `SELECT "lineNo","direction","amount"::text AS amount,"currency","occurredOn"::text AS "occurredOn"
             FROM "LedgerEntry" WHERE "transactionId" = $1 ORDER BY "lineNo"`,
          [result.transactionId],
        )
      ).rows;
      expect(entries).toEqual([
        { lineNo: 1, direction: "debit", amount: "150000", currency: "ARS", occurredOn: TODAY },
        { lineNo: 2, direction: "credit", amount: "150000", currency: "ARS", occurredOn: TODAY },
      ]);
      const dto = await inTenant(w, (ctx) => ledger.getTransaction(ctx, result.transactionId));
      expect(LedgerTransactionDtoSchema.parse(dto)).toMatchObject({
        kind: "lease_payment",
        occurredOn: TODAY,
        source: { type: "lease_payment", id: source },
        reversesTransactionId: null,
        reversedByTransactionId: null,
      });
      expect(
        dto.entries.map((e) => [e.account.code, e.account.name, e.direction, e.amount]),
      ).toEqual([
        ["1.1", "Caja – efectivo", "debit", 150_000],
        ["4.1", "Honorarios de administración", "credit", 150_000],
      ]);
      expect(dto.entries[0]!.account.subjectLabel).toBe("Caja pesos");
      expect(JSON.stringify(dto)).not.toContain(w.tenantId);
      expect(JSON.stringify(dto)).not.toContain("idempotencyKey");
    });

    it("un asiento desbalanceado, de un solo lado o de un solo movimiento no se inserta (LedgerUnbalancedError)", async () => {
      const before = Number(
        await scalar<string>(
          `SELECT count(*) AS v FROM "LedgerTransaction" WHERE "tenantId" = $1`,
          [w.tenantId],
        ),
      );
      const cases: Entry[][] = [
        pair(cashArs, incomeArs, 100n).map((e, i) => (i === 1 ? { ...e, amount: 99n } : e)),
        [
          { accountId: cashArs, direction: "debit", amount: 100n, currency: "ARS" },
          { accountId: incomeArs, direction: "debit", amount: 100n, currency: "ARS" },
        ],
        [{ accountId: cashArs, direction: "debit", amount: 100n, currency: "ARS" }],
        [
          { accountId: cashArs, direction: "debit", amount: 100n, currency: "ARS" },
          { accountId: incomeUsd, direction: "credit", amount: 100n, currency: "USD" },
        ],
      ];
      for (const entries of cases) {
        await expect(post(w, entries)).rejects.toBeInstanceOf(LedgerUnbalancedError);
      }
      expect(
        Number(
          await scalar<string>(
            `SELECT count(*) AS v FROM "LedgerTransaction" WHERE "tenantId" = $1`,
            [w.tenantId],
          ),
        ),
      ).toBe(before);
    });

    it("un asiento multi-moneda balanceado por moneda se acepta", async () => {
      const entries: Entry[] = [
        ...pair(cashArs, incomeArs, 700n),
        ...pair(cashUsd, incomeUsd, 5n, "USD"),
      ];
      expect((await post(w, entries)).replayed).toBe(false);
    });

    it("la moneda del movimiento debe ser la de la cuenta (CURRENCY_MISMATCH) y las cuentas ajenas no existen (404)", async () => {
      expect(await codeOf(post(w, pair(cashArs, incomeArs, 10n, "USD")))).toBe("CURRENCY_MISMATCH");
      const other = await newWorld("post-other");
      const foreign = await cashAccount(other);
      expect(await codeOf(post(w, pair(foreign, incomeArs, 10n)))).toBe("NOT_FOUND");
    });

    it("saldos por moneda desde la vista LedgerBalance: coinciden con la suma de los movimientos (INV-04)", async () => {
      const fresh = await newWorld("balances");
      const [cA, cU, iA, iU] = await Promise.all([
        cashAccount(fresh),
        cashAccount(fresh, "USD"),
        incomeAccount(fresh),
        incomeAccount(fresh, "USD"),
      ]);
      await post(fresh, pair(cA, iA, 1_000n));
      await post(fresh, pair(cA, iA, 250n));
      await post(fresh, pair(iA, cA, 100n)); // devolucion: debita ingreso, acredita caja
      await post(fresh, pair(cU, iU, 40n, "USD"));

      const balances = await inTenant(fresh, (ctx) => ledger.balances(ctx));
      const by = new Map(balances.map((b) => [b.accountId, b]));
      expect(by.get(cA)).toMatchObject({
        currency: "ARS",
        debitTotal: 1_250,
        creditTotal: 100,
        balance: 1_150,
      });
      expect(by.get(iA)).toMatchObject({
        currency: "ARS",
        debitTotal: 100,
        creditTotal: 1_250,
        balance: 1_150,
      });
      expect(by.get(cU)).toMatchObject({ currency: "USD", balance: 40 });
      expect(by.get(iU)).toMatchObject({ currency: "USD", balance: 40 });
      // La moneda no se mezcla: el saldo en pesos no incluye el de dolares.
      expect(by.get(cA)!.balance).not.toBe(1_190);

      // INV-04: contra la suma directa de los movimientos, hecha por fuera del servicio.
      for (const balance of balances) {
        const row = (
          await migrator.query<{ d: string; c: string }>(
            `SELECT COALESCE(sum("amount") FILTER (WHERE "direction"='debit'),0)::text AS d,
                    COALESCE(sum("amount") FILTER (WHERE "direction"='credit'),0)::text AS c
               FROM "LedgerEntry" WHERE "accountId" = $1`,
            [balance.accountId],
          )
        ).rows[0]!;
        expect([String(balance.debitTotal), String(balance.creditTotal)]).toEqual([row.d, row.c]);
      }
      // Filtrar por cuenta.
      expect(await inTenant(fresh, (ctx) => ledger.balances(ctx, [cA]))).toHaveLength(1);
    });
  });

  describe("readThirdPartyFunds (GM5-X1)", () => {
    it("lee el saldo de la CUENTA DEL LIBRO de la caja (no el id de la caja): 0 sin movimientos, el neto con ellos", async () => {
      const fresh = await newWorld("funds");
      const [cashLedger, income] = await Promise.all([cashAccount(fresh), incomeAccount(fresh)]);
      const read = (id: string) =>
        inTenant(fresh, (ctx) => ledger.readThirdPartyFunds(ctx, "ARS", id));
      expect(await read(cashLedger)).toBe(0);
      await post(fresh, pair(cashLedger, income, 1_000n));
      await post(fresh, pair(income, cashLedger, 300n)); // salida de fondos
      expect(await read(cashLedger)).toBe(700);
      // Otra cuenta del libro no mezcla su saldo, y la moneda USD de otra caja tampoco.
      await post(
        fresh,
        pair(await cashAccount(fresh, "USD"), await incomeAccount(fresh, "USD"), 50n, "USD"),
      );
      expect(await read(cashLedger)).toBe(700);
      // El id de la CAJA (no el de su cuenta del libro) no es un id de cuenta: 0. Por eso los llamadores pasan `ensureAccount().accountId`.
      expect(await read(fresh.cashArs)).toBe(0);
    });
  });

  describe("postTransaction · idempotencia (L22-14)", () => {
    let w: World;
    let cashArs: string;
    let incomeArs: string;
    beforeAll(async () => {
      w = await newWorld("idem");
      [cashArs, incomeArs] = await Promise.all([cashAccount(w), incomeAccount(w)]);
    });

    it("misma clave y mismo contenido -> el asiento existente (replayed), uno solo en la base", async () => {
      const idempotencyKey = key();
      const source = { type: "lease_payment" as const, id: randomUUID() };
      const first = await post(w, pair(cashArs, incomeArs, 500n), { idempotencyKey, source });
      const second = await post(w, pair(cashArs, incomeArs, 500n).reverse(), {
        idempotencyKey,
        source,
      });
      expect(first.replayed).toBe(false);
      expect(second).toEqual({ transactionId: first.transactionId, replayed: true });
      expect(await countTransactions(idempotencyKey)).toBe(1);
      expect(
        Number(
          await scalar<string>(
            `SELECT count(*) AS v FROM "LedgerEntry" WHERE "transactionId" = $1`,
            [first.transactionId],
          ),
        ),
      ).toBe(2);
    });

    it("la repeticion no depende del dia ni del usuario: el asiento ya existe", async () => {
      const idempotencyKey = key();
      const source = { type: "installment" as const, id: randomUUID() };
      const first = await post(w, pair(cashArs, incomeArs, 80n), {
        idempotencyKey,
        source,
        kind: "installment_issue",
      });
      clock.advance(24 * 3_600_000);
      try {
        const again = await post(w, pair(cashArs, incomeArs, 80n), {
          idempotencyKey,
          source,
          kind: "installment_issue",
          occurredOn: "2026-11-28",
          createdBy: w.ownerId,
        });
        expect(again).toEqual({ transactionId: first.transactionId, replayed: true });
      } finally {
        clock.set(NOW);
      }
    });

    it("misma clave con otro monto, otro origen o otro tipo -> IDEMPOTENCY_CONFLICT (409) y nada nuevo", async () => {
      const idempotencyKey = key();
      const source = { type: "lease_payment" as const, id: randomUUID() };
      await post(w, pair(cashArs, incomeArs, 500n), { idempotencyKey, source });
      const attempts: Partial<PostTransactionInput>[] = [
        { source },
        { source: { type: "lease_payment", id: randomUUID() } },
        { source, kind: "expense_payment" },
      ];
      expect(
        await codeOf(post(w, pair(cashArs, incomeArs, 501n), { idempotencyKey, source })),
      ).toBe("IDEMPOTENCY_CONFLICT");
      for (const over of attempts.slice(1)) {
        const error = await post(w, pair(cashArs, incomeArs, 500n), {
          idempotencyKey,
          ...over,
        }).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(IdempotencyConflictError);
        expect((error as IdempotencyConflictError).statusCode).toBe(409);
      }
      expect(await countTransactions(idempotencyKey)).toBe(1);
    });

    it("dos postTransaction EN PARALELO con la misma clave -> un solo asiento", async () => {
      const idempotencyKey = key();
      const source = { type: "lease_payment" as const, id: randomUUID() };
      const results = await Promise.all(
        Array.from({ length: 2 }, () =>
          post(w, pair(cashArs, incomeArs, 999n), { idempotencyKey, source }),
        ),
      );
      expect(results.filter((r) => !r.replayed)).toHaveLength(1);
      expect(results.filter((r) => r.replayed)).toHaveLength(1);
      expect(new Set(results.map((r) => r.transactionId)).size).toBe(1);
      expect(await countTransactions(idempotencyKey)).toBe(1);
      expect(
        Number(
          await scalar<string>(
            `SELECT count(*) AS v FROM "LedgerEntry" WHERE "transactionId" = $1`,
            [results[0]!.transactionId],
          ),
        ),
      ).toBe(2);
    });

    it("ocho en paralelo con la misma clave: un solo asiento y siete repeticiones", async () => {
      const idempotencyKey = key();
      const source = { type: "lease_payment" as const, id: randomUUID() };
      const results = await Promise.all(
        Array.from({ length: 8 }, () =>
          post(w, pair(cashArs, incomeArs, 123n), { idempotencyKey, source }),
        ),
      );
      expect(results.filter((r) => !r.replayed)).toHaveLength(1);
      expect(await countTransactions(idempotencyKey)).toBe(1);
    });

    it("en paralelo con la misma clave y contenido DISTINTO: uno gana y el otro recibe 409", async () => {
      const idempotencyKey = key();
      const outcomes = await Promise.allSettled([
        post(w, pair(cashArs, incomeArs, 10n), { idempotencyKey }),
        post(w, pair(cashArs, incomeArs, 11n), { idempotencyKey }),
      ]);
      expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
      const failed = outcomes.find((o): o is PromiseRejectedResult => o.status === "rejected")!;
      expect(failed.reason).toBeInstanceOf(IdempotencyConflictError);
      expect(await countTransactions(idempotencyKey)).toBe(1);
    });

    it("corre en la transaccion del llamador: si el llamador revierte, no queda asiento ni movimientos", async () => {
      const idempotencyKey = key();
      await expect(
        inTenant(w, async (ctx) => {
          await ledger.postTransaction(ctx, {
            kind: "lease_payment",
            occurredOn: TODAY,
            source: { type: "lease_payment", id: randomUUID() },
            idempotencyKey,
            entries: pair(cashArs, incomeArs, 77n),
            createdBy: null,
          });
          throw new Error("falla posterior de la operacion de negocio");
        }),
      ).rejects.toThrow("falla posterior");
      expect(await countTransactions(idempotencyKey)).toBe(0);
    });

    it("varios asientos en UNA transaccion del llamador se confirman juntos (nunca abre una propia)", async () => {
      const [k1, k2] = [key(), key()];
      const source = { type: "lease_payment" as const, id: randomUUID() };
      await inTenant(w, async (ctx) => {
        const base = { kind: "lease_payment" as const, occurredOn: TODAY, createdBy: null };
        await ledger.postTransaction(ctx, {
          ...base,
          source: { type: "lease_payment", id: randomUUID() },
          idempotencyKey: k1,
          entries: pair(cashArs, incomeArs, 5n),
        });
        const second = {
          ...base,
          source,
          idempotencyKey: k2,
          entries: pair(cashArs, incomeArs, 5n),
        };
        await ledger.postTransaction(ctx, second);
        // Dentro de la misma transaccion el segundo ya se ve: la repeticion se resuelve sin salir de ella.
        expect((await ledger.postTransaction(ctx, second)).replayed).toBe(true);
      });
      expect(await countTransactions(k1)).toBe(1);
      expect(await countTransactions(k2)).toBe(1);
    });
  });

  describe("postTransaction · fecha hacia atras (D48 O-15)", () => {
    let w: World;
    let cashArs: string;
    let incomeArs: string;
    beforeAll(async () => {
      w = await newWorld("dates");
      [cashArs, incomeArs] = await Promise.all([cashAccount(w), incomeAccount(w)]);
    });

    it("una fecha futura se rechaza para todos, owner incluido (422 BACKDATE_NOT_ALLOWED), sin dejar nada", async () => {
      const idempotencyKey = key();
      for (const actorRole of ["owner", "admin", "agent", undefined] as const) {
        expect(
          await codeOf(
            post(
              w,
              pair(cashArs, incomeArs, 1n),
              { occurredOn: "2026-11-28", idempotencyKey },
              { actorRole },
            ),
          ),
        ).toBe("BACKDATE_NOT_ALLOWED");
      }
      expect(await countTransactions(idempotencyKey)).toBe(0);
    });

    it("hoy es el dia LOCAL del tenant: a las 02:00 UTC del 28 en Cordoba todavia es 27", async () => {
      clock.set("2026-11-28T02:00:00Z");
      try {
        expect(
          (await post(w, pair(cashArs, incomeArs, 1n), { occurredOn: "2026-11-27" })).replayed,
        ).toBe(false);
        expect(
          await codeOf(post(w, pair(cashArs, incomeArs, 1n), { occurredOn: "2026-11-28" })),
        ).toBe("BACKDATE_NOT_ALLOWED");
      } finally {
        clock.set(NOW);
      }
    });

    it("hasta 62 dias atras lo puede registrar cualquiera, sin auditoria", async () => {
      const result = await post(
        w,
        pair(cashArs, incomeArs, 3n),
        { occurredOn: "2026-09-26" },
        { actorRole: "agent" },
      );
      expect(result.replayed).toBe(false);
      expect(
        Number(
          await scalar<string>(`SELECT count(*) AS v FROM "AuditLog" WHERE "entityId" = $1`, [
            result.transactionId,
          ]),
        ),
      ).toBe(0);
    });

    it("63 dias atras: agent, admin y un job (sin rol) -> 422 y no se inserta", async () => {
      for (const actorRole of ["agent", "admin", undefined] as const) {
        const idempotencyKey = key();
        expect(
          await codeOf(
            post(
              w,
              pair(cashArs, incomeArs, 3n),
              { occurredOn: "2026-09-25", idempotencyKey },
              { actorRole },
            ),
          ),
        ).toBe("BACKDATE_NOT_ALLOWED");
        expect(await countTransactions(idempotencyKey)).toBe(0);
      }
    });

    it("63 dias atras: el owner puede y queda en AuditLog con IDs y fechas, sin datos personales", async () => {
      const result = await post(
        w,
        pair(cashArs, incomeArs, 3n),
        { occurredOn: "2026-09-25", createdBy: w.ownerId },
        { actorRole: "owner" },
      );
      const audit = (
        await migrator.query(
          `SELECT "tenantId","userId","entity","action","after" FROM "AuditLog" WHERE "entityId" = $1`,
          [result.transactionId],
        )
      ).rows;
      expect(audit).toEqual([
        {
          tenantId: w.tenantId,
          userId: w.ownerId,
          entity: "LedgerTransaction",
          action: "management.ledger.backdated",
          after: { occurredOn: "2026-09-25", daysBack: 63 },
        },
      ]);
    });
  });

  describe("reverseTransaction (L22)", () => {
    let w: World;
    let cashArs: string;
    let incomeArs: string;
    beforeAll(async () => {
      w = await newWorld("reverse");
      [cashArs, incomeArs] = await Promise.all([cashAccount(w), incomeAccount(w)]);
    });

    const reverse = (transactionId: string, over: Partial<ReverseTransactionInput> = {}) =>
      inTenant(w, (ctx) =>
        ledger.reverseTransaction(ctx, {
          transactionId,
          reasonCode: "wrong_amount",
          createdBy: w.ownerId,
          ...over,
        }),
      );
    const balanceOf = async (accountId: string): Promise<number> =>
      (await inTenant(w, (ctx) => ledger.balances(ctx, [accountId])))[0]!.balance;

    it("invierte cada movimiento, referencia la original y deja el saldo neto en cero (INV-03); la original no se toca", async () => {
      const original = await post(w, pair(cashArs, incomeArs, 50_000n));
      const cashBefore = await balanceOf(cashArs);
      const incomeBefore = await balanceOf(incomeArs);
      const originalRow = (
        await migrator.query(`SELECT * FROM "LedgerTransaction" WHERE "id" = $1`, [
          original.transactionId,
        ])
      ).rows[0];

      const result = await reverse(original.transactionId);
      expect(result.replayed).toBe(false);

      const dto = await inTenant(w, (ctx) => ledger.getTransaction(ctx, result.transactionId));
      expect(dto).toMatchObject({
        kind: "reversal",
        reversesTransactionId: original.transactionId,
        reasonCode: "wrong_amount",
        occurredOn: TODAY,
        createdBy: w.ownerId,
      });
      expect(dto.entries.map((e) => [e.account.id, e.direction, e.amount])).toEqual([
        [cashArs, "credit", 50_000],
        [incomeArs, "debit", 50_000],
      ]);
      expect(await balanceOf(cashArs)).toBe(cashBefore - 50_000);
      expect(await balanceOf(incomeArs)).toBe(incomeBefore - 50_000);

      // La original sigue igual y ahora dice por quien fue revertida.
      expect(
        (
          await migrator.query(`SELECT * FROM "LedgerTransaction" WHERE "id" = $1`, [
            original.transactionId,
          ])
        ).rows[0],
      ).toEqual(originalRow);
      const reloaded = await inTenant(w, (ctx) =>
        ledger.getTransaction(ctx, original.transactionId),
      );
      expect(reloaded.reversedByTransactionId).toBe(result.transactionId);
    });

    it("el saldo de las cuentas de un asiento y el de su reversa suman cero (neto por transaccion)", async () => {
      const fresh = await newWorld("reverse-net");
      const [c, i] = await Promise.all([cashAccount(fresh), incomeAccount(fresh)]);
      const original = await post(fresh, pair(c, i, 321n));
      await inTenant(fresh, (ctx) =>
        ledger.reverseTransaction(ctx, {
          transactionId: original.transactionId,
          reasonCode: "duplicate",
          createdBy: null,
        }),
      );
      const balances = await inTenant(fresh, (ctx) => ledger.balances(ctx));
      expect(balances.map((b) => b.balance)).toEqual([0, 0]);
      expect(balances.map((b) => b.debitTotal)).toEqual([321, 321]);
    });

    it("L22-14: reintentar la MISMA reversa (misma clave) devuelve la existente; una sola en la base", async () => {
      const original = await post(w, pair(cashArs, incomeArs, 700n));
      const idempotencyKey = `lease_payment:${randomUUID()}:reversal`;
      const first = await reverse(original.transactionId, { idempotencyKey });
      const again = await reverse(original.transactionId, { idempotencyKey });
      expect(again).toEqual({ transactionId: first.transactionId, replayed: true });
      expect(
        Number(
          await scalar<string>(
            `SELECT count(*) AS v FROM "LedgerTransaction" WHERE "reversesTransactionId" = $1`,
            [original.transactionId],
          ),
        ),
      ).toBe(1);
    });

    it("misma clave de reversa con otro motivo -> 409 IDEMPOTENCY_CONFLICT", async () => {
      const original = await post(w, pair(cashArs, incomeArs, 701n));
      const idempotencyKey = key();
      await reverse(original.transactionId, { idempotencyKey });
      expect(
        await codeOf(reverse(original.transactionId, { idempotencyKey, reasonCode: "duplicate" })),
      ).toBe("IDEMPOTENCY_CONFLICT");
    });

    it("L22-03: revertir lo ya revertido con otra clave -> 409 ALREADY_REVERSED", async () => {
      const original = await post(w, pair(cashArs, incomeArs, 702n));
      await reverse(original.transactionId);
      const error = await reverse(original.transactionId, { idempotencyKey: key() }).catch(
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(CodedError);
      expect((error as CodedError).code).toBe(alreadyReversed().code);
      expect((error as CodedError).statusCode).toBe(409);
    });

    it("L22-04: revertir una reversa -> 409 REVERSAL_NOT_ALLOWED", async () => {
      const original = await post(w, pair(cashArs, incomeArs, 703n));
      const reversal = await reverse(original.transactionId);
      const error = await reverse(reversal.transactionId).catch((e: unknown) => e);
      expect((error as CodedError).code).toBe("REVERSAL_NOT_ALLOWED");
      expect((error as CodedError).statusCode).toBe(409);
    });

    it("dos reversas EN PARALELO de la misma transaccion con claves distintas: gana una, la otra 409 ALREADY_REVERSED", async () => {
      const original = await post(w, pair(cashArs, incomeArs, 704n));
      const outcomes = await Promise.allSettled([
        reverse(original.transactionId, { idempotencyKey: key() }),
        reverse(original.transactionId, { idempotencyKey: key() }),
      ]);
      expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
      const failed = outcomes.find((o): o is PromiseRejectedResult => o.status === "rejected")!;
      expect((failed.reason as CodedError).code).toBe("ALREADY_REVERSED");
      expect(
        Number(
          await scalar<string>(
            `SELECT count(*) AS v FROM "LedgerTransaction" WHERE "reversesTransactionId" = $1`,
            [original.transactionId],
          ),
        ),
      ).toBe(1);
    });

    it("dos reversas EN PARALELO con la MISMA clave: una sola reversa", async () => {
      const original = await post(w, pair(cashArs, incomeArs, 705n));
      const idempotencyKey = key();
      const results = await Promise.all([
        reverse(original.transactionId, { idempotencyKey }),
        reverse(original.transactionId, { idempotencyKey }),
      ]);
      expect(results.filter((r) => !r.replayed)).toHaveLength(1);
      expect(new Set(results.map((r) => r.transactionId)).size).toBe(1);
    });

    it("una transaccion inexistente o de otro tenant -> 404, y la ajena no cambia", async () => {
      const other = await newWorld("reverse-other");
      const [oc, oi] = await Promise.all([cashAccount(other), incomeAccount(other)]);
      const foreign = await post(other, pair(oc, oi, 40n));
      expect(await codeOf(reverse(foreign.transactionId))).toBe("NOT_FOUND");
      expect(await codeOf(reverse(randomUUID()))).toBe("NOT_FOUND");
      expect(
        Number(
          await scalar<string>(
            `SELECT count(*) AS v FROM "LedgerTransaction" WHERE "reversesTransactionId" = $1`,
            [foreign.transactionId],
          ),
        ),
      ).toBe(0);
    });

    it("una reversa escrita a mano debe invertir EXACTAMENTE la original (LedgerInputError)", async () => {
      const original = await post(w, pair(cashArs, incomeArs, 800n));
      const wrongAmount = inTenant(w, (ctx) =>
        ledger.postTransaction(ctx, {
          kind: "reversal",
          occurredOn: TODAY,
          source: { type: "lease_payment", id: randomUUID() },
          idempotencyKey: key(),
          entries: pair(incomeArs, cashArs, 799n),
          reversesTransactionId: original.transactionId,
          reasonCode: "other",
          createdBy: null,
        }),
      );
      await expect(wrongAmount).rejects.toBeInstanceOf(LedgerInputError);
    });
  });

  describe("lectura: libro diario, cuentas corrientes y balance de comprobacion", () => {
    let w: World;
    let cashArs: string;
    let cashUsd: string;
    let incomeArs: string;
    let incomeUsd: string;
    let person: string;
    let contract: string;
    let owed: string; // 2.1 ARS del propietario
    let accrued: string; // 2.2 ARS del propietario
    let receivable: string; // 1.4 ARS del contrato

    beforeAll(async () => {
      w = await newWorld("read");
      person = await seedPerson(migrator, w.tenantId);
      contract = await seedDraftContract(migrator, w.tenantId);
      [cashArs, cashUsd, incomeArs, incomeUsd] = await Promise.all([
        cashAccount(w),
        cashAccount(w, "USD"),
        incomeAccount(w),
        incomeAccount(w, "USD"),
      ]);
      owed = await account(w, "2.1", "ARS", { personId: person });
      accrued = await account(w, "2.2", "ARS", { personId: person });
      receivable = await account(w, "1.4", "ARS", { contractId: contract });
      // 2026-11-01: cobro de 10.000 al propietario; 2026-11-10: pago de 4.000; 2026-11-20: cuota devengada de 1.000.
      await post(w, pair(cashArs, owed, 10_000n), { occurredOn: "2026-11-01" });
      await post(w, pair(owed, cashArs, 4_000n), {
        occurredOn: "2026-11-10",
        kind: "settlement_payment",
        source: { type: "owner_settlement", id: randomUUID() },
      });
      await post(w, pair(receivable, accrued, 1_000n), {
        occurredOn: "2026-11-20",
        kind: "installment_issue",
        source: { type: "installment", id: randomUUID() },
      });
      await post(w, pair(cashUsd, incomeUsd, 30n, "USD"), { occurredOn: "2026-11-15" });
      await post(w, pair(cashArs, incomeArs, 600n), { occurredOn: "2026-11-25" });
    });

    it("cuenta corriente del propietario: saldo inicial, movimientos con saldo posterior y saldo final", async () => {
      const statement = await inTenant(w, (ctx) =>
        ledger.ownerStatement(ctx, person, {
          currency: "ARS",
          from: "2026-11-05",
          to: "2026-11-30",
        }),
      );
      expect(statement).toMatchObject({ from: "2026-11-05", to: "2026-11-30", currency: "ARS" });
      const [liability, accruedSection] = statement.sections;
      expect(liability!.account).toMatchObject({
        id: owed,
        code: "2.1",
        name: "Propietario – a pagar",
      });
      expect(liability).toMatchObject({
        openingBalance: 10_000,
        totalDebit: 4_000,
        totalCredit: 0,
        closingBalance: 6_000,
      });
      expect(
        liability!.lines.map((l) => [l.occurredOn, l.direction, l.amount, l.balanceAfter]),
      ).toEqual([["2026-11-10", "debit", 4_000, 6_000]]);
      expect(accruedSection!.account.code).toBe("2.2");
      expect(accruedSection).toMatchObject({
        openingBalance: 0,
        totalCredit: 1_000,
        closingBalance: 1_000,
      });
    });

    it("sin 'from' arranca en el primer movimiento; el cierre coincide con el saldo de la vista", async () => {
      const statement = await inTenant(w, (ctx) =>
        ledger.ownerStatement(ctx, person, { currency: "ARS" }),
      );
      expect(statement.from).toBe("2026-11-01");
      expect(statement.to).toBe(TODAY);
      const liability = statement.sections[0]!;
      expect(liability.openingBalance).toBe(0);
      expect(liability.lines.map((l) => l.balanceAfter)).toEqual([10_000, 6_000]);
      const viaView = (await inTenant(w, (ctx) => ledger.balances(ctx, [owed])))[0]!.balance;
      expect(liability.closingBalance).toBe(viaView);
    });

    it("cuenta corriente del inquilino (1.4); null si el contrato aun no tiene cuenta", async () => {
      const statement = await inTenant(w, (ctx) => ledger.lesseeStatement(ctx, contract, {}));
      expect(statement).toMatchObject({ currency: "ARS" });
      expect(statement!.sections).toHaveLength(1);
      expect(statement!.sections[0]).toMatchObject({ closingBalance: 1_000, totalDebit: 1_000 });
      expect(await inTenant(w, (ctx) => ledger.lesseeStatement(ctx, randomUUID(), {}))).toBeNull();
    });

    it("el extracto de un propietario sin movimientos en la moneda pedida esta vacio, no falla", async () => {
      const statement = await inTenant(w, (ctx) =>
        ledger.ownerStatement(ctx, person, { currency: "USD" }),
      );
      expect(statement.sections).toEqual([]);
    });

    it("libro diario: paginado, filtros por fecha y tipo, orden, con la reversa enlazada", async () => {
      const all = await inTenant(w, (ctx) =>
        ledger.listTransactions(ctx, { page: 1, pageSize: 100, order: "desc" }),
      );
      expect(LedgerTransactionListDtoSchema.parse(all).total).toBe(5);
      expect(all.items.map((t) => t.occurredOn)).toEqual([
        "2026-11-25",
        "2026-11-20",
        "2026-11-15",
        "2026-11-10",
        "2026-11-01",
      ]);
      const asc = await inTenant(w, (ctx) =>
        ledger.listTransactions(ctx, { page: 1, pageSize: 2, order: "asc" }),
      );
      expect(asc).toMatchObject({ page: 1, pageSize: 2, total: 5, totalPages: 3 });
      expect(asc.items.map((t) => t.occurredOn)).toEqual(["2026-11-01", "2026-11-10"]);
      const page3 = await inTenant(w, (ctx) =>
        ledger.listTransactions(ctx, { page: 3, pageSize: 2, order: "asc" }),
      );
      expect(page3.items).toHaveLength(1);
      const range = await inTenant(w, (ctx) =>
        ledger.listTransactions(ctx, {
          page: 1,
          pageSize: 100,
          order: "desc",
          from: "2026-11-10",
          to: "2026-11-20",
        }),
      );
      expect(range.items.map((t) => t.occurredOn)).toEqual([
        "2026-11-20",
        "2026-11-15",
        "2026-11-10",
      ]);
      const kind = await inTenant(w, (ctx) =>
        ledger.listTransactions(ctx, {
          page: 1,
          pageSize: 100,
          order: "desc",
          kind: "installment_issue",
        }),
      );
      expect(kind.items.map((t) => t.kind)).toEqual(["installment_issue"]);
    });

    it("movimientos de una cuenta, paginados (extracto de caja)", async () => {
      const page = await inTenant(w, (ctx) =>
        ledger.accountMovements(ctx, cashArs, { page: 1, pageSize: 2, order: "asc" }),
      );
      expect(page.total).toBe(3);
      expect(page.items.map((l) => [l.occurredOn, l.direction, l.amount])).toEqual([
        ["2026-11-01", "debit", 10_000],
        ["2026-11-10", "credit", 4_000],
      ]);
      expect(
        await codeOf(
          inTenant(w, (ctx) =>
            ledger.accountMovements(ctx, randomUUID(), { page: 1, pageSize: 2, order: "asc" }),
          ),
        ),
      ).toBe("NOT_FOUND");
    });

    it("balance de comprobacion por moneda: las dos columnas cuadran (INV-01)", async () => {
      const trial: TrialBalanceDto = await inTenant(w, (ctx) => ledger.trialBalance(ctx, {}));
      expect(TrialBalanceDtoSchema.parse(trial).asOf).toBe(TODAY);
      expect(trial.currencies.map((c) => c.currency)).toEqual(["ARS", "USD"]);
      for (const currency of trial.currencies) {
        expect(currency.balanced).toBe(true);
        expect(currency.totalDebitBalance).toBe(currency.totalCreditBalance);
        expect(currency.totalDebitBalance).toBeGreaterThan(0);
      }
      const ars = trial.currencies[0]!;
      const row = (id: string) => ars.rows.find((r) => r.account.id === id)!;
      // Caja ARS: debitos 10.600, creditos 4.000 -> saldo deudor 6.600.
      expect(row(cashArs)).toMatchObject({
        debitTotal: 10_600,
        creditTotal: 4_000,
        debitBalance: 6_600,
        creditBalance: 0,
      });
      // 2.1: acreedor de 10.000 menos 4.000 debitados.
      expect(row(owed)).toMatchObject({ debitBalance: 0, creditBalance: 6_000 });
      expect(ars.rows.every((r) => r.debitBalance === 0 || r.creditBalance === 0)).toBe(true);
    });

    it("el balance de comprobacion respeta 'asOf' y no lista cuentas sin movimientos a esa fecha", async () => {
      const early = await inTenant(w, (ctx) => ledger.trialBalance(ctx, { asOf: "2026-11-05" }));
      expect(early.asOf).toBe("2026-11-05");
      expect(early.currencies.map((c) => c.currency)).toEqual(["ARS"]);
      const ars = early.currencies[0]!;
      expect(ars.rows.map((r) => r.account.code).sort()).toEqual(["1.1", "2.1"]);
      expect(ars).toMatchObject({
        totalDebitBalance: 10_000,
        totalCreditBalance: 10_000,
        balanced: true,
      });
      const none = await inTenant(w, (ctx) => ledger.trialBalance(ctx, { asOf: "2026-10-01" }));
      expect(none.currencies).toEqual([]);
    });
  });

  describe("revision de seguridad de GM1: tope acumulado, cuentas inactivas y fecha de la reversa", () => {
    it("tope acumulado: llegar justo a LEDGER_VOLUME_LIMIT se acepta, un centavo mas -> 422 AMOUNT_LIMIT_EXCEEDED y nada se inserta", async () => {
      const w = await newWorld("cap");
      const [cash, income] = await Promise.all([cashAccount(w), incomeAccount(w)]);
      const half = LEDGER_VOLUME_LIMIT / 2n;
      await post(w, pair(cash, income, half));
      await post(w, pair(cash, income, half));
      const rejected = key();
      expect(await codeOf(post(w, pair(cash, income, 1n), { idempotencyKey: rejected }))).toBe(
        "AMOUNT_LIMIT_EXCEEDED",
      );
      expect(await countTransactions(rejected)).toBe(0);
      // Otra moneda lleva su propia cuenta.
      const [cashUsd, incomeUsd] = await Promise.all([
        cashAccount(w, "USD"),
        incomeAccount(w, "USD"),
      ]);
      await expect(post(w, pair(cashUsd, incomeUsd, 1n, "USD"))).resolves.toMatchObject({
        replayed: false,
      });
    });

    it("con el libro al tope, los saldos y el balance de comprobacion se leen sin error (nunca un 500 permanente)", async () => {
      const w = await newWorld("cap-reads");
      const [cash, income] = await Promise.all([cashAccount(w), incomeAccount(w)]);
      const first = await post(w, pair(cash, income, LEDGER_VOLUME_LIMIT));
      // Una reversa del asiento al tope: no cuenta contra el tope y duplica el volumen (el peor caso).
      await inTenant(w, (ctx) =>
        ledger.reverseTransaction(ctx, {
          transactionId: first.transactionId,
          reasonCode: "wrong_amount",
          createdBy: null,
        }),
      );
      const balances = await inTenant(w, (ctx) => ledger.balances(ctx));
      for (const balance of balances) {
        expect(balance.debitTotal).toBe(Number(LEDGER_VOLUME_LIMIT));
        expect(balance.creditTotal).toBe(Number(LEDGER_VOLUME_LIMIT));
        expect(Number.isSafeInteger(balance.debitTotal + balance.creditTotal)).toBe(true);
      }
      const trial = await inTenant(w, (ctx) => ledger.trialBalance(ctx, {}));
      expect(trial.currencies.every((c) => c.balanced)).toBe(true);
      // Aun asi, el tope de los asientos nuevos sigue vigente: el libro ya esta al limite.
      expect(await codeOf(post(w, pair(cash, income, 1n)))).toBe("AMOUNT_LIMIT_EXCEEDED");
    });

    it("dos asientos EN PARALELO que juntos pasan el tope: uno entra y el otro es 422 (bloqueo por moneda)", async () => {
      const w = await newWorld("cap-race");
      const [cash, income] = await Promise.all([cashAccount(w), incomeAccount(w)]);
      const results = await Promise.all(
        [1, 2].map(() => codeOf(post(w, pair(cash, income, (LEDGER_VOLUME_LIMIT * 3n) / 4n)))),
      );
      expect(results.sort()).toEqual(["AMOUNT_LIMIT_EXCEEDED", "OK"]);
    });

    it("asientos en ARS y USD con los movimientos en orden opuesto, EN PARALELO, no se interbloquean", async () => {
      const w = await newWorld("cap-order");
      const [cash, income, cashUsd, incomeUsd] = await Promise.all([
        cashAccount(w),
        incomeAccount(w),
        cashAccount(w, "USD"),
        incomeAccount(w, "USD"),
      ]);
      const arsFirst = (): Entry[] => [
        ...pair(cash, income, 100n),
        ...pair(cashUsd, incomeUsd, 7n, "USD"),
      ];
      const usdFirst = (): Entry[] => [
        ...pair(cashUsd, incomeUsd, 7n, "USD"),
        ...pair(cash, income, 100n),
      ];
      const results = await Promise.all(
        Array.from({ length: 10 }, (_, i) =>
          codeOf(post(w, i % 2 === 0 ? arsFirst() : usdFirst())),
        ),
      );
      expect(results).toEqual(Array.from({ length: 10 }, () => "OK"));
    });

    describe("cuentas y cajas inactivas", () => {
      let w: World;
      let cash: string;
      let income: string;
      let original: string;
      beforeAll(async () => {
        w = await newWorld("inactive");
        [cash, income] = await Promise.all([cashAccount(w), incomeAccount(w)]);
        original = (await post(w, pair(cash, income, 700n))).transactionId;
      });

      it("una caja inactiva: un asiento comun sobre su cuenta -> 422 ACCOUNT_INACTIVE; una reversa si; reactivar lo habilita", async () => {
        await migrator.query(`UPDATE "CashAccount" SET "isActive" = false WHERE "id" = $1`, [
          w.cashArs,
        ]);
        const rejected = key();
        expect(await codeOf(post(w, pair(cash, income, 5n), { idempotencyKey: rejected }))).toBe(
          "ACCOUNT_INACTIVE",
        );
        expect(await countTransactions(rejected)).toBe(0);
        // La reversa de algo ya asentado en esa caja SI pasa (y la base tambien la acepta).
        const reversal = await inTenant(w, (ctx) =>
          ledger.reverseTransaction(ctx, {
            transactionId: original,
            reasonCode: "wrong_amount",
            createdBy: null,
          }),
        );
        expect(reversal.replayed).toBe(false);
        await migrator.query(`UPDATE "CashAccount" SET "isActive" = true WHERE "id" = $1`, [
          w.cashArs,
        ]);
        await expect(post(w, pair(cash, income, 5n))).resolves.toMatchObject({ replayed: false });
      });

      it("una cuenta contable inactiva: asiento comun -> 422; reversa -> pasa", async () => {
        const w2 = await newWorld("inactive-account");
        const [c2, i2] = await Promise.all([cashAccount(w2), incomeAccount(w2)]);
        const o2 = (await post(w2, pair(c2, i2, 90n))).transactionId;
        await migrator.query(`UPDATE "LedgerAccount" SET "isActive" = false WHERE "id" = $1`, [i2]);
        expect(await codeOf(post(w2, pair(c2, i2, 1n)))).toBe("ACCOUNT_INACTIVE");
        await expect(
          inTenant(w2, (ctx) =>
            ledger.reverseTransaction(ctx, {
              transactionId: o2,
              reasonCode: "duplicate",
              createdBy: null,
            }),
          ),
        ).resolves.toMatchObject({ replayed: false });
      });

      it("ensureAccount no crea sub-cuentas de una caja inactiva (422); las que ya existen se devuelven", async () => {
        const w3 = await newWorld("inactive-ensure");
        const existing = await account(w3, "1.1", "ARS", { cashAccountId: w3.cashArs });
        await migrator.query(`UPDATE "CashAccount" SET "isActive" = false WHERE "id" = $1`, [
          w3.cashArs,
        ]);
        await migrator.query(`UPDATE "CashAccount" SET "isActive" = false WHERE "id" = $1`, [
          w3.bankOwnArs,
        ]);
        expect(
          await codeOf(
            inTenant(w3, (ctx) =>
              ledger.ensureAccount(ctx, {
                code: "1.3",
                currency: "ARS",
                cashAccountId: w3.bankOwnArs,
              }),
            ),
          ),
        ).toBe("ACCOUNT_INACTIVE");
        expect(
          await scalar<string>(
            `SELECT count(*) AS v FROM "LedgerAccount" WHERE "cashAccountId" = $1`,
            [w3.bankOwnArs],
          ),
        ).toBe("0");
        expect(
          await inTenant(w3, (ctx) =>
            ledger.ensureAccount(ctx, {
              code: "1.1",
              currency: "ARS",
              cashAccountId: w3.cashArs,
            }),
          ),
        ).toEqual({ accountId: existing, created: false });
      });
    });

    it("fecha de la reversa: anterior a la original -> 422 BACKDATE_NOT_ALLOWED; el mismo dia y despues, bien", async () => {
      const w = await newWorld("reversal-date");
      const [cash, income] = await Promise.all([cashAccount(w), incomeAccount(w)]);
      const early = await post(w, pair(cash, income, 12n), { occurredOn: "2026-11-10" });
      const reverse = (transactionId: string, occurredOn: string) =>
        inTenant(w, (ctx) =>
          ledger.reverseTransaction(ctx, {
            transactionId,
            reasonCode: "wrong_amount",
            createdBy: null,
            occurredOn,
          }),
        );
      expect(await codeOf(reverse(early.transactionId, "2026-11-09"))).toBe("BACKDATE_NOT_ALLOWED");
      expect(
        await scalar<string>(
          `SELECT count(*) AS v FROM "LedgerTransaction" WHERE "reversesTransactionId" = $1`,
          [early.transactionId],
        ),
      ).toBe("0");
      await expect(reverse(early.transactionId, "2026-11-10")).resolves.toMatchObject({
        replayed: false,
      });
      const later = await post(w, pair(cash, income, 13n), { occurredOn: "2026-11-10" });
      await expect(reverse(later.transactionId, "2026-11-20")).resolves.toMatchObject({
        replayed: false,
      });
    });

    it("una reversa escrita a mano con fecha anterior a la original tampoco pasa (servicio)", async () => {
      const w = await newWorld("reversal-date-manual");
      const [cash, income] = await Promise.all([cashAccount(w), incomeAccount(w)]);
      const sourceId = randomUUID();
      const original = await post(w, pair(cash, income, 40n), {
        occurredOn: "2026-11-10",
        source: { type: "lease_payment", id: sourceId },
      });
      expect(
        await codeOf(
          post(w, pair(income, cash, 40n), {
            kind: "reversal",
            occurredOn: "2026-11-01",
            source: { type: "lease_payment", id: sourceId },
            reversesTransactionId: original.transactionId,
            reasonCode: "duplicate",
          }),
        ),
      ).toBe("BACKDATE_NOT_ALLOWED");
    });
  });

  describe("aislamiento basico entre tenants", () => {
    let a: World;
    let b: World;
    let aTx: string;
    let aAccounts: { cash: string; income: string };

    beforeAll(async () => {
      [a, b] = await Promise.all([newWorld("iso-a"), newWorld("iso-b")]);
      aAccounts = { cash: await cashAccount(a), income: await incomeAccount(a) };
      aTx = (await post(a, pair(aAccounts.cash, aAccounts.income, 9_999n))).transactionId;
      const [bc, bi] = await Promise.all([cashAccount(b), incomeAccount(b)]);
      await post(b, pair(bc, bi, 1n));
    });

    it("otro tenant no ve el asiento: ni por ID (404), ni en el libro diario, ni en saldos, ni en el balance", async () => {
      expect(await codeOf(inTenant(b, (ctx) => ledger.getTransaction(ctx, aTx)))).toBe("NOT_FOUND");
      const list = await inTenant(b, (ctx) =>
        ledger.listTransactions(ctx, { page: 1, pageSize: 100, order: "desc" }),
      );
      expect(list.items.map((t) => t.id)).not.toContain(aTx);
      expect(JSON.stringify(list)).not.toContain(a.tenantId);
      const balances = await inTenant(b, (ctx) => ledger.balances(ctx));
      expect(balances.map((x) => x.accountId)).not.toContain(aAccounts.cash);
      const trial = await inTenant(b, (ctx) => ledger.trialBalance(ctx, {}));
      expect(trial.currencies[0]!.totalDebitBalance).toBe(1);
      expect(
        await codeOf(
          inTenant(b, (ctx) =>
            ledger.accountMovements(ctx, aAccounts.cash, { page: 1, pageSize: 5, order: "asc" }),
          ),
        ),
      ).toBe("NOT_FOUND");
    });

    it("otro tenant no puede asentar sobre cuentas ajenas ni abrir cuentas sobre cajas ajenas (404)", async () => {
      const bIncome = await incomeAccount(b);
      expect(await codeOf(post(b, pair(aAccounts.cash, bIncome, 5n)))).toBe("NOT_FOUND");
      expect(
        await codeOf(
          inTenant(b, (ctx) =>
            ledger.ensureAccount(ctx, { code: "1.1", currency: "ARS", cashAccountId: a.cashArs }),
          ),
        ),
      ).toBe("NOT_FOUND");
    });

    it("la misma clave de idempotencia en dos tenants son dos asientos independientes", async () => {
      const idempotencyKey = key();
      const [bc, bi] = await Promise.all([cashAccount(b), incomeAccount(b)]);
      const [ra, rb] = await Promise.all([
        post(a, pair(aAccounts.cash, aAccounts.income, 1n), { idempotencyKey }),
        post(b, pair(bc, bi, 2n), { idempotencyKey }),
      ]);
      expect(ra.replayed).toBe(false);
      expect(rb.replayed).toBe(false);
      expect(ra.transactionId).not.toBe(rb.transactionId);
      expect(await countTransactions(idempotencyKey)).toBe(2);
    });

    it("el servicio solo corre en el contexto de un tenant: system y superadmin no pueden leer ni escribir el libro", async () => {
      await expect(
        withSystemContext(sequelize, (ctx) => ledger.trialBalance(ctx, {})),
      ).rejects.toThrow(/contexto de un tenant/);
      await expect(
        withSuperadminContext(sequelize, (ctx) =>
          ledger.listTransactions(ctx, { page: 1, pageSize: 5, order: "desc" }),
        ),
      ).rejects.toThrow(/contexto de un tenant/);
    });
  });

  describe("endpoints de lectura (router del modulo, aun sin montar en app.ts)", () => {
    const Envelope = apiSuccessSchema;
    let a: World;
    let b: World;
    let aTx: string;
    let app: express.Express;
    let enabled: boolean;
    const registry = createRouteRegistry();

    /** Autenticacion de PRUEBA: arma la sesion y la transaccion de tenant desde cabeceras de prueba (el real usa el JWT). */
    const fakeAuthenticate: RequestHandler = (req, res, next) => {
      const tenantId = String(req.header("x-test-tenant"));
      res.locals.session = {
        userId: randomUUID(),
        tenantId,
        role: String(req.header("x-test-role")) as UserRole,
        sid: "sid",
        tenantStatus: "active",
      };
      res.locals.actor = { kind: "tenant", tenantId };
      tx(req, res, next);
    };
    let tx: RequestHandler;

    beforeAll(async () => {
      tx = createTenantTransactionMiddleware({
        sequelize,
        resolveActor: (_req, res) => res.locals.actor,
      });
      [a, b] = await Promise.all([newWorld("http-a"), newWorld("http-b")]);
      const [ac, ai] = await Promise.all([cashAccount(a), incomeAccount(a)]);
      aTx = (await post(a, pair(ac, ai, 4_321n))).transactionId;
      const [bc, bi] = await Promise.all([cashAccount(b), incomeAccount(b)]);
      await post(b, pair(bc, bi, 7n));

      registerLedgerRoutes(createManagementRouteRegistry(registry), { ledger });
      enabled = true;
      app = express();
      app.use(
        registry.buildRouter({
          authenticatePanel: fakeAuthenticate,
          featureGate: {
            isEnabled: ({ feature }) => Promise.resolve(enabled && feature === "management"),
          },
        }),
      );
      app.use(notFoundHandler);
      app.use(createErrorHandler({}));
    });

    const get = (w: World, path: string, role: UserRole = "owner") =>
      request(app).get(path).set("x-test-tenant", w.tenantId).set("x-test-role", role);

    it("todas las rutas del libro son GET, estan bajo /api/v1/management y exigen la feature 'management'", () => {
      const routes = registry.list();
      expect(routes.map((r) => `${r.method} ${r.path}`)).toEqual([
        "get /api/v1/management/ledger/transactions",
        "get /api/v1/management/ledger/transactions/:id",
        "get /api/v1/management/ledger/trial-balance",
      ]);
      for (const route of routes) {
        expect(route.feature).toBe("management");
        expect(route.surface).toBe("panel");
        expect(route.roles).toEqual(["owner", "admin"]);
        expect(route.subscription).toBe("required");
      }
      expect(findUngatedManagementRoutes(registry)).toEqual([]);
    });

    it("GET /ledger/transactions: el libro diario del tenant, con el contrato de shared", async () => {
      const res = await get(a, "/api/v1/management/ledger/transactions").expect(200);
      const body = Envelope(LedgerTransactionListDtoSchema).parse(res.body);
      expect(body.data!.items.map((t) => t.id)).toContain(aTx);
      expect(JSON.stringify(res.body)).not.toContain(b.tenantId);
    });

    it("GET /ledger/transactions/:id: el asiento; de otro tenant, 404 sin datos del dueño", async () => {
      const ok = await get(a, `/api/v1/management/ledger/transactions/${aTx}`).expect(200);
      expect(Envelope(LedgerTransactionDtoSchema).parse(ok.body).data!.entries).toHaveLength(2);
      const foreign = await get(b, `/api/v1/management/ledger/transactions/${aTx}`).expect(404);
      expect(ApiErrorResponseSchema.parse(foreign.body)).toMatchObject({ code: "NOT_FOUND" });
      expect(JSON.stringify(foreign.body)).not.toContain("4321");
      await get(a, "/api/v1/management/ledger/transactions/no-es-uuid").expect(404);
    });

    it("GET /ledger/trial-balance: cuadra y cumple el contrato; asOf invalido -> 422", async () => {
      const res = await get(a, "/api/v1/management/ledger/trial-balance").expect(200);
      const trial = Envelope(TrialBalanceDtoSchema).parse(res.body).data!;
      expect(trial.currencies.every((c) => c.balanced)).toBe(true);
      await get(a, "/api/v1/management/ledger/trial-balance?asOf=2026-02-31").expect(422);
    });

    it("page por encima del tope (MAX_PAGE) -> 422, sin llegar a la base; el tope mismo es valido", async () => {
      await get(a, "/api/v1/management/ledger/transactions?page=100001").expect(422);
      await get(a, "/api/v1/management/ledger/transactions?page=9007199254740993").expect(422);
      const last = await get(a, "/api/v1/management/ledger/transactions?page=100000").expect(200);
      expect(last.body.data).toMatchObject({ page: 100000, items: [] });
    });

    it("filtros invalidos del libro diario -> 422 (rango al reves, tipo inexistente)", async () => {
      await get(a, "/api/v1/management/ledger/transactions?from=2026-11-10&to=2026-11-01").expect(
        422,
      );
      await get(a, "/api/v1/management/ledger/transactions?kind=inventado").expect(422);
    });

    it("el agente no ve el libro (403) y sin la feature 'management' ninguna ruta responde (403)", async () => {
      await get(a, "/api/v1/management/ledger/transactions", "agent").expect(403);
      enabled = false;
      try {
        for (const path of [
          "/api/v1/management/ledger/transactions",
          `/api/v1/management/ledger/transactions/${aTx}`,
          "/api/v1/management/ledger/trial-balance",
        ]) {
          const res = await get(a, path).expect(403);
          expect(res.body).toMatchObject({ code: "FEATURE_NOT_AVAILABLE" });
        }
      } finally {
        enabled = true;
      }
    });

    it("no existe ningun endpoint que cree o modifique asientos: POST, PUT, PATCH y DELETE dan 404", async () => {
      for (const method of ["post", "put", "patch", "delete"] as const) {
        for (const path of [
          "/api/v1/management/ledger/transactions",
          `/api/v1/management/ledger/transactions/${aTx}`,
          "/api/v1/management/ledger",
        ]) {
          const agent = request(app);
          await agent[method](path)
            .set("x-test-tenant", a.tenantId)
            .set("x-test-role", "owner")
            .send({})
            .expect(404);
        }
      }
    });
  });
});
