import { randomUUID } from "node:crypto";
import type {
  LedgerAccountCode,
  ManagementCurrency,
  PostTransactionInput,
} from "@smartprop/shared";
import type { Client } from "pg";
import type { Sequelize } from "sequelize";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initModels } from "../../src/db/models/index.js";
import { createLedgerRepository } from "../../src/db/repositories/management/ledger.repository.js";
import {
  createLedgerService,
  IdempotencyConflictError,
  type LedgerService,
} from "../../src/modules/ledger/index.js";
import { FakeClock } from "../../src/shared/clock/index.js";
import { CodedError } from "../../src/shared/http/errors.js";
import { withTenantContext } from "../../src/shared/tenancy/index.js";
import { connectSequelize } from "../../test-utils/migrations.js";
import { startPostgres, type TestPostgres } from "../../test-utils/postgres.js";
import { seedPerson } from "../../test-utils/management-fixtures.js";
import { createPrng, prngUuid } from "../../test-utils/prng.js";

/**
 * CONCURRENCIA DEL LIBRO (GM1-05, L22-14, INV-03, INV-04) con semillas fijas: llamadas EN PARALELO (cada una en su propia
 * transaccion y su propia conexion del pool, como dos requests o dos jobs) que compiten por la misma clave, la misma cuenta o
 * la misma transaccion a revertir. En todas, la base y el servicio coinciden: un solo asiento por clave, a lo sumo una reversa,
 * una sola cuenta por clave logica y saldos = suma de movimientos. Sin esperas fijas: la carrera la arma `Promise.all`.
 */

const TODAY = "2026-11-27";
const NOW = "2026-11-27T12:00:00Z";
const SEEDS = Array.from({ length: 25 }, (_, index) => 50_000 + index * 104_729);
type Entry = PostTransactionInput["entries"][number];

describe("libro · propiedades bajo concurrencia (Postgres real)", () => {
  let pg: TestPostgres;
  let migrator: Client;
  let sequelize: Sequelize;
  let ledger: LedgerService;
  const clock = new FakeClock(NOW);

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

  async function newTenant(): Promise<string> {
    return (
      await migrator.query<{ id: string }>(
        `INSERT INTO "Tenant" ("slug","timezone") VALUES ($1,'America/Argentina/Cordoba') RETURNING "id"`,
        [`conc-${randomUUID().slice(0, 12)}`],
      )
    ).rows[0]!.id;
  }

  const ensure = (
    tenantId: string,
    code: LedgerAccountCode,
    currency: ManagementCurrency,
    subject: { personId?: string; contractId?: string } = {},
  ): Promise<{ accountId: string; created: boolean }> =>
    withTenantContext(sequelize, tenantId, (ctx) =>
      ledger.ensureAccount(ctx, { code, currency, ...subject }),
    );

  const post = (tenantId: string, input: PostTransactionInput) =>
    withTenantContext(sequelize, tenantId, (ctx) => ledger.postTransaction(ctx, input));

  const input = (
    key: string,
    entries: Entry[],
    over: Partial<PostTransactionInput> = {},
  ): PostTransactionInput => ({
    kind: "lease_payment",
    occurredOn: TODAY,
    source: { type: "lease_payment", id: randomUUID() },
    idempotencyKey: key,
    entries,
    createdBy: null,
    ...over,
  });

  const pair = (debit: string, credit: string, amount: bigint): Entry[] => [
    { accountId: debit, direction: "debit", amount, currency: "ARS" },
    { accountId: credit, direction: "credit", amount, currency: "ARS" },
  ];

  const settled = <T>(promises: Promise<T>[]) => Promise.allSettled(promises);

  async function count(sql: string, params: unknown[]): Promise<number> {
    return Number((await migrator.query<{ n: string }>(sql, params)).rows[0]!.n);
  }

  for (const seed of SEEDS) {
    describe(`seed ${String(seed)}`, () => {
      it("misma clave y mismo contenido en paralelo: UN asiento, un solo `replayed: false`", async () => {
        const prng = createPrng(seed);
        const tenantId = await newTenant();
        const [a, b] = await Promise.all([
          ensure(tenantId, "2.7", "ARS"),
          ensure(tenantId, "4.1", "ARS"),
        ]);
        const callers = prng.int(3, 8);
        const body = input(
          `conc:${String(seed)}:same`,
          pair(a.accountId, b.accountId, BigInt(prng.int(1, 1_000_000))),
        );
        const results = await settled(Array.from({ length: callers }, () => post(tenantId, body)));
        const values = results.map((r) => (r.status === "fulfilled" ? r.value : null));
        expect(
          results
            .filter((r) => r.status === "rejected")
            .map((r) => String((r as PromiseRejectedResult).reason)),
        ).toEqual([]);
        expect(new Set(values.map((v) => v?.transactionId)).size).toBe(1);
        expect(values.filter((v) => v?.replayed === false)).toHaveLength(1);
        expect(values.filter((v) => v?.replayed === true)).toHaveLength(callers - 1);
        expect(
          await count(`SELECT count(*) AS n FROM "LedgerTransaction" WHERE "tenantId" = $1`, [
            tenantId,
          ]),
        ).toBe(1);
        expect(
          await count(`SELECT count(*) AS n FROM "LedgerEntry" WHERE "tenantId" = $1`, [tenantId]),
        ).toBe(2);
      }, 120_000);

      it("misma clave con contenidos distintos en paralelo: gana uno, el resto repite o es 409, y la base guarda solo el ganador", async () => {
        const prng = createPrng(seed + 1);
        const tenantId = await newTenant();
        const [a, b] = await Promise.all([
          ensure(tenantId, "2.7", "ARS"),
          ensure(tenantId, "4.1", "ARS"),
        ]);
        const key = `conc:${String(seed)}:mixed`;
        const sourceId = randomUUID();
        const variants = Array.from({ length: prng.int(2, 3) }, (_, i) =>
          input(key, pair(a.accountId, b.accountId, BigInt(1_000 * (i + 1) + prng.int(0, 99))), {
            source: { type: "lease_payment", id: sourceId },
          }),
        );
        const callers = Array.from({ length: prng.int(4, 9) }, () => prng.pick(variants));
        const results = await settled(callers.map((variant) => post(tenantId, variant)));
        const winnerRows = await migrator.query<{ id: string; amount: string }>(
          `SELECT t."id", e."amount"::text AS amount FROM "LedgerTransaction" t
             JOIN "LedgerEntry" e ON e."transactionId" = t."id" AND e."tenantId" = t."tenantId"
            WHERE t."tenantId" = $1 AND e."direction" = 'debit'`,
          [tenantId],
        );
        expect(winnerRows.rows, "un solo asiento para la clave").toHaveLength(1);
        const winner = winnerRows.rows[0]!;
        callers.forEach((variant, index) => {
          const result = results[index]!;
          const sameAsWinner = variant.entries[0]!.amount.toString() === winner.amount;
          if (result.status === "fulfilled") {
            expect(sameAsWinner, "solo un contenido igual al guardado puede salir bien").toBe(true);
            expect(result.value.transactionId).toBe(winner.id);
          } else {
            expect(result.reason).toBeInstanceOf(IdempotencyConflictError);
            expect(sameAsWinner, "un contenido igual al guardado nunca es conflicto").toBe(false);
          }
        });
        expect(results.filter((r) => r.status === "fulfilled" && !r.value.replayed)).toHaveLength(
          1,
        );
      }, 120_000);

      it("reversas en paralelo de la misma transaccion con claves distintas: UNA reversa, el resto ALREADY_REVERSED (INV-03)", async () => {
        const prng = createPrng(seed + 2);
        const tenantId = await newTenant();
        const [a, b] = await Promise.all([
          ensure(tenantId, "2.7", "ARS"),
          ensure(tenantId, "4.1", "ARS"),
        ]);
        const original = await post(
          tenantId,
          input(
            `conc:${String(seed)}:orig`,
            pair(a.accountId, b.accountId, BigInt(prng.int(1, 5_000))),
          ),
        );
        const callers = prng.int(2, 6);
        const results = await settled(
          Array.from({ length: callers }, (_, index) =>
            withTenantContext(sequelize, tenantId, (ctx) =>
              ledger.reverseTransaction(ctx, {
                transactionId: original.transactionId,
                reasonCode: "duplicate",
                createdBy: null,
                idempotencyKey: `conc:${String(seed)}:rev:${String(index)}`,
              }),
            ),
          ),
        );
        const ok = results.filter((r) => r.status === "fulfilled");
        const failed = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
        expect(ok, "exactamente una reversa").toHaveLength(1);
        for (const failure of failed) {
          expect(failure.reason).toBeInstanceOf(CodedError);
          expect((failure.reason as CodedError).code).toBe("ALREADY_REVERSED");
        }
        expect(
          await count(
            `SELECT count(*) AS n FROM "LedgerTransaction" WHERE "tenantId" = $1 AND "reversesTransactionId" = $2`,
            [tenantId, original.transactionId],
          ),
        ).toBe(1);
        const balances = await migrator.query<{ balance: string }>(
          `SELECT "balance"::text AS balance FROM "LedgerBalance" WHERE "tenantId" = $1`,
          [tenantId],
        );
        expect(balances.rows.map((r) => r.balance)).toEqual(["0", "0"]);
      }, 120_000);

      it("reversas en paralelo con la MISMA clave: una se crea y las demas repiten la existente", async () => {
        const prng = createPrng(seed + 3);
        const tenantId = await newTenant();
        const [a, b] = await Promise.all([
          ensure(tenantId, "2.7", "ARS"),
          ensure(tenantId, "4.1", "ARS"),
        ]);
        const original = await post(
          tenantId,
          input(
            `conc:${String(seed)}:orig2`,
            pair(a.accountId, b.accountId, BigInt(prng.int(1, 5_000))),
          ),
        );
        const callers = prng.int(2, 6);
        const results = await Promise.all(
          Array.from({ length: callers }, () =>
            withTenantContext(sequelize, tenantId, (ctx) =>
              ledger.reverseTransaction(ctx, {
                transactionId: original.transactionId,
                reasonCode: "wrong_amount",
                createdBy: null,
              }),
            ),
          ),
        );
        expect(new Set(results.map((r) => r.transactionId)).size).toBe(1);
        expect(results.filter((r) => !r.replayed)).toHaveLength(1);
      }, 120_000);

      it("ensureAccount en paralelo: UNA cuenta por clave logica y un solo `created: true`", async () => {
        const prng = createPrng(seed + 4);
        const tenantId = await newTenant();
        const person = await seedPerson(migrator, tenantId, ["owner"], prngUuid(prng));
        const callers = prng.int(3, 8);
        const results = await Promise.all(
          Array.from({ length: callers }, () =>
            ensure(tenantId, "2.1", "ARS", { personId: person }),
          ),
        );
        expect(new Set(results.map((r) => r.accountId)).size).toBe(1);
        expect(results.filter((r) => r.created)).toHaveLength(1);
        expect(
          await count(`SELECT count(*) AS n FROM "LedgerAccount" WHERE "tenantId" = $1`, [
            tenantId,
          ]),
        ).toBe(1);
      }, 120_000);

      it("asientos distintos en paralelo sobre las mismas cuentas: saldo = suma exacta de los movimientos (INV-04)", async () => {
        const prng = createPrng(seed + 5);
        const tenantId = await newTenant();
        const [a, b] = await Promise.all([
          ensure(tenantId, "2.7", "ARS"),
          ensure(tenantId, "4.1", "ARS"),
        ]);
        const amounts = Array.from({ length: prng.int(8, 20) }, () => BigInt(prng.int(1, 100_000)));
        const results = await Promise.all(
          amounts.map((amount, index) =>
            post(
              tenantId,
              input(
                `conc:${String(seed)}:par:${String(index)}`,
                // La mitad al reves: el neto de cada cuenta cambia de signo segun el orden de llegada.
                index % 2 === 0
                  ? pair(a.accountId, b.accountId, amount)
                  : pair(b.accountId, a.accountId, amount),
              ),
            ),
          ),
        );
        expect(new Set(results.map((r) => r.transactionId)).size).toBe(amounts.length);
        const even = amounts.filter((_, i) => i % 2 === 0).reduce((s, v) => s + v, 0n);
        const odd = amounts.filter((_, i) => i % 2 === 1).reduce((s, v) => s + v, 0n);
        const view = new Map(
          (
            await migrator.query<{ accountId: string; debitTotal: string; creditTotal: string }>(
              `SELECT "accountId","debitTotal"::text AS "debitTotal","creditTotal"::text AS "creditTotal"
                 FROM "LedgerBalance" WHERE "tenantId" = $1`,
              [tenantId],
            )
          ).rows.map((r) => [r.accountId, r]),
        );
        expect(BigInt(view.get(a.accountId)!.debitTotal)).toBe(even);
        expect(BigInt(view.get(a.accountId)!.creditTotal)).toBe(odd);
        expect(BigInt(view.get(b.accountId)!.debitTotal)).toBe(odd);
        expect(BigInt(view.get(b.accountId)!.creditTotal)).toBe(even);
      }, 120_000);
    });
  }
});
