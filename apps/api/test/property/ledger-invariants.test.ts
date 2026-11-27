import { randomUUID } from "node:crypto";
import {
  LEDGER_ACCOUNT_META,
  LEDGER_V1_ACCOUNT_CODES,
  type LedgerAccountCode,
  type ManagementCurrency,
  type PostTransactionInput,
  type ReversalReasonCode,
} from "@smartprop/shared";
import type { Client } from "pg";
import type { Sequelize } from "sequelize";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initModels } from "../../src/db/models/index.js";
import { createLedgerRepository } from "../../src/db/repositories/management/ledger.repository.js";
import {
  createLedgerService,
  IdempotencyConflictError,
  LedgerInputError,
  LedgerUnbalancedError,
  type LedgerService,
} from "../../src/modules/ledger/index.js";
import { FakeClock } from "../../src/shared/clock/index.js";
import { CodedError } from "../../src/shared/http/errors.js";
import { withTenantContext, type TenancyContext } from "../../src/shared/tenancy/index.js";
import { connectSequelize } from "../../test-utils/migrations.js";
import { startPostgres, type TestPostgres } from "../../test-utils/postgres.js";
import { seedDraftContract, seedPerson } from "../../test-utils/management-fixtures.js";
import { createPrng, prngUuid, type Prng } from "../../test-utils/prng.js";

/**
 * PRUEBAS BASADAS EN PROPIEDADES DEL LIBRO (GM1-05, D47, D48) sobre Postgres real (rol `app`, RLS activo, triggers reales).
 *
 * Por cada semilla fija se genera UNA secuencia aleatoria de operaciones sobre un tenant nuevo (ensureAccount, postTransaction
 * balanceadas en una o dos monedas, reintentos idempotentes, conflictos de clave, reversas validas e invalidas, reversas escritas
 * directo, asientos que deben rechazarse y fechas limite) y, cada `CHECK_EVERY` operaciones y al final, se verifican contra la
 * base (como `migrator`, sin RLS) y contra un oraculo en memoria:
 *
 *  - INV-01  por asiento y por moneda, Σ debitos = Σ creditos; >= 2 movimientos, ambos lados; cada movimiento con la moneda de su cuenta;
 *  - INV-02  `LedgerTransaction` y `LedgerEntry` nunca cambian ni desaparecen (huella de cada asiento estable entre chequeos);
 *  - INV-03  una transaccion tiene a lo sumo una reversa, nunca una reversa de reversa, y original + reversa dan saldo neto cero;
 *  - INV-04  `LedgerBalance` = suma de los movimientos (recalculada de las filas crudas y por el oraculo), y la ecuacion contable
 *            (deudoras = acreedoras) y el balance de comprobacion cierran por moneda;
 *  - idempotencia (L22-14): un asiento por clave, el reintento devuelve el mismo asiento, otra carga con la misma clave es 409.
 *
 * Reproducir una falla: el nombre de cada prueba lleva su semilla (`seed 17`); el generador es deterministico (`prng.ts`) y el
 * reloj es falso, asi que la misma semilla recorre la misma secuencia.
 *
 * Las INV de este archivo siguen la numeracion de `modelo-datos.md` §8.9 (INV-02 = inmutabilidad, INV-04 = saldos); la tarea las
 * nombraba en otro orden: ver el reporte de GM1-05.
 */

const TODAY = "2026-11-27";
const NOW = "2026-11-27T12:00:00Z";
const SEEDS = Array.from({ length: 40 }, (_, index) => 1_000 + index * 7919);
const OPS_PER_SEED = 90;
const CHECK_EVERY = 15;
const CURRENCIES: readonly ManagementCurrency[] = ["ARS", "USD"];
const REASONS: readonly ReversalReasonCode[] = [
  "wrong_amount",
  "wrong_account",
  "wrong_contract",
  "duplicate",
  "entered_in_error",
  "other",
];

type Entry = PostTransactionInput["entries"][number];
type Direction = "debit" | "credit";

interface OracleTx {
  id: string;
  key: string;
  input: PostTransactionInput;
  reverses: string | null;
}

interface AccountInfo {
  id: string;
  code: LedgerAccountCode;
  currency: ManagementCurrency;
  normal: Direction;
}

interface Stats {
  [counter: string]: number;
}

/** Cobertura de ramas de la corrida entera: una prueba final exige que cada una se haya ejercitado (el generador no es vacuo). */
const stats: Stats = {};
const hit = (name: string): void => {
  stats[name] = (stats[name] ?? 0) + 1;
};

const canonical = (entries: readonly Entry[]): string[] =>
  entries.map((e) => `${e.accountId}|${e.direction}|${e.amount.toString()}|${e.currency}`).sort();

function dayOffset(days: number): string {
  const base = new Date(`${TODAY}T00:00:00Z`);
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

function shiftDay(day: string, days: number): string {
  const base = new Date(`${day}T00:00:00Z`);
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

/** Dia de una reversa: nunca anterior a la fecha de la original (regla de la revision de seguridad de GM1). */
const reversalDay = (originalDay: string, candidate: string): string =>
  candidate < originalDay ? originalDay : candidate;

describe("libro · propiedades sobre secuencias aleatorias (Postgres real)", () => {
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

  /** Un tenant nuevo con una caja de cada clase y moneda (los codigos `1.1`, `1.2` y `1.3` las exigen). */
  async function newTenant(
    label: string,
  ): Promise<{ tenantId: string; cash: Record<string, string> }> {
    const tenantId = (
      await migrator.query<{ id: string }>(
        `INSERT INTO "Tenant" ("slug","timezone") VALUES ($1,'America/Argentina/Cordoba') RETURNING "id"`,
        [`prop-${label}-${randomUUID().slice(0, 8)}`],
      )
    ).rows[0]!.id;
    const cash: Record<string, string> = {};
    for (const currency of CURRENCIES) {
      for (const [slot, kind, custody] of [
        ["1.1", "cash", "third_party"],
        ["1.2", "bank", "third_party"],
        ["1.3", "bank", "own"],
      ] as const) {
        cash[`${slot}|${currency}`] = (
          await migrator.query<{ id: string }>(
            `INSERT INTO "CashAccount" ("tenantId","name","kind","custody","currency")
             VALUES ($1,$2,$3,$4,$5) RETURNING "id"`,
            [tenantId, `Caja ${slot} ${currency}`, kind, custody, currency],
          )
        ).rows[0]!.id;
      }
    }
    return { tenantId, cash };
  }

  /** Estado completo del ledger de un tenant leido sin RLS: la verdad contra la que se comparan servicio y oraculo. */
  async function readDb(tenantId: string) {
    const txRows = (
      await migrator.query<{
        id: string;
        idempotencyKey: string;
        kind: string;
        reversesTransactionId: string | null;
        fp: string;
      }>(
        `SELECT t."id", t."idempotencyKey", t."kind", t."reversesTransactionId",
                md5(to_jsonb(t)::text || coalesce((
                  SELECT string_agg(to_jsonb(e)::text, '|' ORDER BY e."lineNo")
                    FROM "LedgerEntry" e WHERE e."transactionId" = t."id" AND e."tenantId" = t."tenantId"), '')) AS fp
           FROM "LedgerTransaction" t WHERE t."tenantId" = $1`,
        [tenantId],
      )
    ).rows;
    const entryRows = (
      await migrator.query<{
        transactionId: string;
        accountId: string;
        direction: Direction;
        amount: string;
        currency: ManagementCurrency;
        accountCurrency: ManagementCurrency;
      }>(
        `SELECT e."transactionId", e."accountId", e."direction", e."amount"::text AS amount, e."currency",
                a."currency" AS "accountCurrency"
           FROM "LedgerEntry" e JOIN "LedgerAccount" a ON a."id" = e."accountId" AND a."tenantId" = e."tenantId"
          WHERE e."tenantId" = $1`,
        [tenantId],
      )
    ).rows;
    const accountRows = (
      await migrator.query<{
        id: string;
        code: LedgerAccountCode;
        currency: ManagementCurrency;
        normalBalance: Direction;
      }>(
        `SELECT "id","code","currency","normalBalance" FROM "LedgerAccount" WHERE "tenantId" = $1`,
        [tenantId],
      )
    ).rows;
    const viewRows = (
      await migrator.query<{
        accountId: string;
        currency: string;
        debitTotal: string;
        creditTotal: string;
        balance: string;
      }>(
        `SELECT "accountId","currency","debitTotal"::text AS "debitTotal","creditTotal"::text AS "creditTotal","balance"::text AS balance
           FROM "LedgerBalance" WHERE "tenantId" = $1`,
        [tenantId],
      )
    ).rows;
    return { txRows, entryRows, accountRows, viewRows };
  }

  /** Los 4 invariantes + idempotencia contra la base y el oraculo. `previous` lleva las huellas del chequeo anterior (INV-02). */
  async function verify(
    ctx: { tenantId: string; seed: number },
    oracle: Map<string, OracleTx>,
    accounts: Map<string, AccountInfo>,
    previousFingerprints: Map<string, string>,
  ): Promise<Map<string, string>> {
    const where = `seed ${String(ctx.seed)}`;
    const db = await readDb(ctx.tenantId);
    const byId = new Map(db.txRows.map((row) => [row.id, row]));

    // Idempotencia: un asiento por clave y exactamente los del oraculo (ni de mas ni de menos).
    expect(db.txRows.length, `${where}: cantidad de asientos`).toBe(oracle.size);
    expect(new Set(db.txRows.map((r) => r.idempotencyKey)).size, `${where}: claves unicas`).toBe(
      db.txRows.length,
    );
    for (const tx of oracle.values()) {
      expect(byId.has(tx.id), `${where}: falta el asiento ${tx.key}`).toBe(true);
      expect(byId.get(tx.id)?.idempotencyKey, where).toBe(tx.key);
    }

    // INV-02: ningun asiento anterior cambio ni desaparecio (huella estable).
    const fingerprints = new Map(db.txRows.map((row) => [row.id, row.fp]));
    for (const [id, fp] of previousFingerprints) {
      expect(fingerprints.get(id), `${where}: el asiento ${id} fue modificado o borrado`).toBe(fp);
    }

    // Movimientos por asiento.
    const entriesOf = new Map<string, typeof db.entryRows>();
    for (const row of db.entryRows) {
      const list = entriesOf.get(row.transactionId) ?? [];
      list.push(row);
      entriesOf.set(row.transactionId, list);
    }
    for (const entry of db.entryRows) {
      // INV-01: cada movimiento tiene la moneda de su cuenta.
      expect(entry.currency, `${where}: moneda del movimiento`).toBe(entry.accountCurrency);
    }
    for (const tx of oracle.values()) {
      const stored = entriesOf.get(tx.id) ?? [];
      // INV-01: >= 2 movimientos; por moneda, ambos lados y Σ debitos = Σ creditos.
      expect(stored.length, `${where}: movimientos de ${tx.key}`).toBeGreaterThanOrEqual(2);
      const perCurrency = new Map<string, { d: bigint; c: bigint; dn: number; cn: number }>();
      for (const row of stored) {
        const slot = perCurrency.get(row.currency) ?? { d: 0n, c: 0n, dn: 0, cn: 0 };
        if (row.direction === "debit") {
          slot.d += BigInt(row.amount);
          slot.dn += 1;
        } else {
          slot.c += BigInt(row.amount);
          slot.cn += 1;
        }
        perCurrency.set(row.currency, slot);
      }
      for (const [currency, slot] of perCurrency) {
        expect(slot.dn, `${where}: ${tx.key} ${currency} sin debito`).toBeGreaterThan(0);
        expect(slot.cn, `${where}: ${tx.key} ${currency} sin credito`).toBeGreaterThan(0);
        expect(slot.d, `${where}: ${tx.key} ${currency} no balancea`).toBe(slot.c);
      }
      // El contenido guardado es EXACTAMENTE el pedido (el oraculo).
      expect(
        canonical(
          stored.map((r) => ({
            accountId: r.accountId,
            direction: r.direction,
            amount: BigInt(r.amount),
            currency: r.currency,
          })),
        ),
        `${where}: contenido de ${tx.key}`,
      ).toEqual(canonical(tx.input.entries));
    }

    // INV-04: la vista = suma de los movimientos crudos = oraculo; ninguna cuenta con movimientos queda fuera.
    const expected = new Map<string, { debit: bigint; credit: bigint }>();
    for (const account of db.accountRows) expected.set(account.id, { debit: 0n, credit: 0n });
    for (const tx of oracle.values()) {
      for (const entry of tx.input.entries) {
        const slot = expected.get(entry.accountId);
        if (!slot) throw new Error(`${where}: movimiento sobre una cuenta que no existe`);
        if (entry.direction === "debit") slot.debit += entry.amount;
        else slot.credit += entry.amount;
      }
    }
    expect(db.viewRows.length, `${where}: filas de LedgerBalance`).toBe(db.accountRows.length);
    const normalOf = new Map(db.accountRows.map((a) => [a.id, a.normalBalance]));
    const netByCurrency = new Map<string, { debitNormal: bigint; creditNormal: bigint }>();
    for (const view of db.viewRows) {
      const slot = expected.get(view.accountId)!;
      expect(BigInt(view.debitTotal), `${where}: debitTotal`).toBe(slot.debit);
      expect(BigInt(view.creditTotal), `${where}: creditTotal`).toBe(slot.credit);
      const normal = normalOf.get(view.accountId)!;
      const balance = normal === "debit" ? slot.debit - slot.credit : slot.credit - slot.debit;
      expect(BigInt(view.balance), `${where}: saldo`).toBe(balance);
      const net = netByCurrency.get(view.currency) ?? { debitNormal: 0n, creditNormal: 0n };
      if (normal === "debit") net.debitNormal += balance;
      else net.creditNormal += balance;
      netByCurrency.set(view.currency, net);
    }
    // Ecuacion contable: con todos los asientos balanceados, las cuentas deudoras (neto) igualan a las acreedoras, por moneda.
    for (const [currency, net] of netByCurrency) {
      expect(net.debitNormal, `${where}: ecuacion contable ${currency}`).toBe(net.creditNormal);
    }

    // El servicio devuelve los mismos saldos (DTO) y el balance de comprobacion cierra por moneda.
    const balances = await inTenant(ctx.tenantId, (c) => ledger.balances(c));
    expect(balances.length, `${where}: balances del servicio`).toBe(db.viewRows.length);
    for (const dto of balances) {
      const view = db.viewRows.find((v) => v.accountId === dto.accountId)!;
      expect(String(dto.balance), where).toBe(view.balance);
      expect(String(dto.debitTotal), where).toBe(view.debitTotal);
      expect(String(dto.creditTotal), where).toBe(view.creditTotal);
    }
    const trial = await inTenant(ctx.tenantId, (c) => ledger.trialBalance(c, { asOf: TODAY }));
    for (const section of trial.currencies) {
      expect(section.balanced, `${where}: balance de comprobacion ${section.currency}`).toBe(true);
      expect(section.totalDebitBalance, where).toBe(section.totalCreditBalance);
    }

    // INV-03: a lo sumo una reversa por transaccion, jamas una reversa de reversa, saldo neto cero del par.
    const reversalsOf = new Map<string, string[]>();
    for (const row of db.txRows) {
      if (row.kind === "reversal") {
        expect(row.reversesTransactionId, where).not.toBeNull();
        const list = reversalsOf.get(row.reversesTransactionId!) ?? [];
        list.push(row.id);
        reversalsOf.set(row.reversesTransactionId!, list);
      } else {
        expect(row.reversesTransactionId, `${where}: una no-reversa no revierte nada`).toBeNull();
      }
    }
    for (const [originalId, reversals] of reversalsOf) {
      expect(reversals.length, `${where}: reversas de ${originalId}`).toBe(1);
      const original = byId.get(originalId);
      expect(original, `${where}: la reversa apunta a una transaccion del tenant`).toBeDefined();
      expect(original?.kind, `${where}: una reversa no se revierte`).not.toBe("reversal");
      const net = new Map<string, bigint>();
      for (const id of [originalId, reversals[0]!]) {
        for (const row of entriesOf.get(id) ?? []) {
          const key = `${row.accountId}|${row.currency}`;
          const signed = row.direction === "debit" ? BigInt(row.amount) : -BigInt(row.amount);
          net.set(key, (net.get(key) ?? 0n) + signed);
        }
      }
      for (const [key, value] of net) {
        expect(value, `${where}: saldo neto del par original+reversa en ${key}`).toBe(0n);
      }
    }
    for (const tx of oracle.values()) {
      if (tx.reverses !== null) {
        expect(reversalsOf.get(tx.reverses), `${where}: reversa de ${tx.reverses}`).toEqual([
          tx.id,
        ]);
      }
    }
    // Todo asiento reversado segun la base lo esta tambien segun el oraculo.
    const oracleReversed = new Set([...oracle.values()].map((t) => t.reverses).filter(Boolean));
    expect(new Set(reversalsOf.keys()), `${where}: conjunto de transacciones reversadas`).toEqual(
      oracleReversed,
    );
    // Cuentas del oraculo = cuentas de la base.
    expect(new Set(db.accountRows.map((a) => a.id)), `${where}: cuentas`).toEqual(
      new Set([...accounts.keys()]),
    );
    return fingerprints;
  }

  const inTenant = <T>(tenantId: string, fn: (ctx: TenancyContext) => Promise<T>): Promise<T> =>
    withTenantContext(sequelize, tenantId, fn);

  async function rejected(promise: Promise<unknown>): Promise<unknown> {
    try {
      await promise;
    } catch (error) {
      return error;
    }
    return undefined;
  }

  const codeOf = (error: unknown): string | undefined =>
    error instanceof CodedError ? error.code : undefined;

  /** Una corrida completa: `OPS_PER_SEED` operaciones aleatorias con chequeo periodico y final. */
  async function runScenario(seed: number): Promise<void> {
    const prng: Prng = createPrng(seed);
    const { tenantId, cash } = await newTenant(String(seed));
    // Desde la 064 las cuentas de persona y de contrato llevan FK compuesta: se siembran con los ids de la semilla (reproducible).
    const people = Array.from({ length: 4 }, () => prngUuid(prng));
    const contracts = Array.from({ length: 4 }, () => prngUuid(prng));
    for (const id of people) await seedPerson(migrator, tenantId, ["owner"], id);
    for (const id of contracts) await seedDraftContract(migrator, tenantId, id);
    const accounts = new Map<string, AccountInfo>(); // por id
    const accountKey = new Map<string, string>(); // clave logica -> id
    const oracle = new Map<string, OracleTx>(); // por id de asiento
    const byKey = new Map<string, OracleTx>();
    let keyCounter = 0;
    let fingerprints = new Map<string, string>();

    const freshKey = (): string => `prop:${String(seed)}:${String(++keyCounter)}`;
    const amount = (): bigint => {
      const roll = prng.next();
      if (roll < 0.6) return BigInt(prng.int(1, 1_000));
      if (roll < 0.95) return BigInt(prng.int(1, 10_000_000));
      return BigInt(prng.int(1, 2_000_000_000)) * 1_000n;
    };

    /** `ensureAccount` contra el servicio, comparando `created` con el oraculo. */
    async function ensure(
      code: LedgerAccountCode,
      currency: ManagementCurrency,
      subjectIndex: number,
    ): Promise<string> {
      const meta = LEDGER_ACCOUNT_META[code];
      const subject =
        meta.scope === "person"
          ? { personId: people[subjectIndex % people.length]! }
          : meta.scope === "contract"
            ? { contractId: contracts[subjectIndex % contracts.length]! }
            : meta.scope === "cash"
              ? { cashAccountId: cash[`${code}|${currency}`]! }
              : {};
      const logical = `${code}|${currency}|${JSON.stringify(subject)}`;
      const known = accountKey.get(logical);
      const result = await inTenant(tenantId, (c) =>
        ledger.ensureAccount(c, { code, currency, ...subject }),
      );
      if (known) {
        expect(result, `seed ${String(seed)}: ensureAccount repetido`).toEqual({
          accountId: known,
          created: false,
        });
        hit("ensure.repeat");
      } else {
        expect(result.created, `seed ${String(seed)}: ensureAccount nuevo`).toBe(true);
        accountKey.set(logical, result.accountId);
        accounts.set(result.accountId, {
          id: result.accountId,
          code,
          currency,
          normal: meta.type === "asset" || meta.type === "expense" ? "debit" : "credit",
        });
        hit("ensure.created");
      }
      return result.accountId;
    }

    async function randomAccount(currency: ManagementCurrency): Promise<string> {
      const code = prng.pick(LEDGER_V1_ACCOUNT_CODES);
      return ensure(code, currency, prng.int(0, 3));
    }

    /** Movimientos balanceados en 1 o 2 monedas, 1 a 3 debitos y 1 a 3 creditos por moneda, en orden aleatorio. */
    async function balancedEntries(currencies: readonly ManagementCurrency[]): Promise<Entry[]> {
      const entries: Entry[] = [];
      for (const currency of currencies) {
        const debits = prng.int(1, 3);
        const credits = prng.int(1, 3);
        const total = amount() + BigInt(debits + credits);
        const split = (parts: number): bigint[] => {
          // `parts` enteros positivos que suman `total`.
          const cuts = Array.from({ length: parts - 1 }, () =>
            BigInt(Math.floor(prng.next() * Number(total - BigInt(parts)))),
          ).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
          const out: bigint[] = [];
          let prev = 0n;
          for (const cut of cuts) {
            out.push(cut - prev + 1n);
            prev = cut;
          }
          out.push(total - prev - BigInt(parts - 1));
          return out;
        };
        for (const [direction, parts] of [
          ["debit", debits],
          ["credit", credits],
        ] as const) {
          for (const part of split(parts)) {
            entries.push({
              accountId: await randomAccount(currency),
              direction,
              amount: part,
              currency,
            });
          }
        }
      }
      return prng.shuffle(entries);
    }

    const inputOf = (
      entries: Entry[],
      over: Partial<PostTransactionInput> = {},
    ): PostTransactionInput => ({
      kind: prng.pick([
        "lease_payment",
        "installment_issue",
        "expense_register",
        "cash_transfer",
      ] as const),
      occurredOn: dayOffset(-prng.int(0, 6)),
      source: {
        type: prng.pick(["lease_payment", "installment", "expense", "cash_transfer"] as const),
        id: randomUUID(),
      },
      idempotencyKey: freshKey(),
      entries,
      createdBy: null,
      ...over,
    });

    const register = (id: string, input: PostTransactionInput): OracleTx => {
      const tx: OracleTx = {
        id,
        key: input.idempotencyKey,
        input,
        reverses: input.reversesTransactionId ?? null,
      };
      oracle.set(id, tx);
      byKey.set(tx.key, tx);
      return tx;
    };

    const post = (input: PostTransactionInput, role?: "owner" | "agent") =>
      inTenant(tenantId, (c) => ledger.postTransaction(c, input, role ? { actorRole: role } : {}));

    const reversible = (): OracleTx[] =>
      [...oracle.values()].filter((t) => t.input.kind !== "reversal");

    for (let step = 1; step <= OPS_PER_SEED; step += 1) {
      const op = prng.weighted({
        ensure: 8,
        post: 34,
        replay: 8,
        conflict: 5,
        reverse: 16,
        reverseAgain: 5,
        reverseTooEarly: 3,
        reverseOfReversal: 3,
        reverseUnknown: 1,
        directReversal: 5,
        badEntries: 9,
        dates: 4,
        shuffledReplay: 2,
      });

      switch (op) {
        case "ensure": {
          await randomAccount(prng.pick(CURRENCIES));
          break;
        }
        case "post": {
          const currencies: ManagementCurrency[] = prng.chance(0.3)
            ? ["ARS", "USD"]
            : [prng.pick(CURRENCIES)];
          const input = inputOf(await balancedEntries(currencies));
          const result = await post(input);
          expect(result.replayed, `seed ${String(seed)}: asiento nuevo`).toBe(false);
          register(result.transactionId, input);
          hit(currencies.length === 2 ? "post.two-currencies" : "post.one-currency");
          break;
        }
        case "replay":
        case "shuffledReplay": {
          const candidates = [...oracle.values()].filter((t) => t.input.kind !== "reversal");
          if (candidates.length === 0) break;
          const original = prng.pick(candidates);
          const entries =
            op === "shuffledReplay" ? prng.shuffle(original.input.entries) : original.input.entries;
          // Un reintento puede llegar otro dia o de otro usuario: el contenido es el mismo asiento.
          const retry = { ...original.input, entries, occurredOn: dayOffset(-prng.int(0, 3)) };
          const result = await post(retry);
          expect(result, `seed ${String(seed)}: reintento`).toEqual({
            transactionId: original.id,
            replayed: true,
          });
          hit(op === "replay" ? "idempotency.replay" : "idempotency.replay-shuffled");
          break;
        }
        case "conflict": {
          const candidates = [...oracle.values()];
          if (candidates.length === 0) break;
          const original = prng.pick(candidates);
          if (original.input.kind === "reversal") break;
          // Misma clave, otro contenido (un monto distinto en AMBOS lados: sigue balanceado).
          const first = original.input.entries[0]!;
          const sameCurrency = original.input.entries.filter((e) => e.currency === first.currency);
          const debit = sameCurrency.find((e) => e.direction === "debit")!;
          const credit = sameCurrency.find((e) => e.direction === "credit")!;
          const changed = original.input.entries.map((e) =>
            e === debit || e === credit ? { ...e, amount: e.amount + 1n } : e,
          );
          const error = await rejected(post({ ...original.input, entries: changed }));
          expect(error, `seed ${String(seed)}: conflicto de clave`).toBeInstanceOf(
            IdempotencyConflictError,
          );
          expect(codeOf(error)).toBe("IDEMPOTENCY_CONFLICT");
          hit("idempotency.conflict");
          break;
        }
        case "reverse": {
          const pool = reversible().filter(
            (t) => ![...oracle.values()].some((r) => r.reverses === t.id),
          );
          if (pool.length === 0) break;
          const original = prng.pick(pool);
          const customKey = prng.chance(0.3) ? freshKey() : undefined;
          const reasonCode = prng.pick(REASONS);
          const reverseOnce = () =>
            inTenant(tenantId, (c) =>
              ledger.reverseTransaction(c, {
                transactionId: original.id,
                reasonCode,
                createdBy: null,
                idempotencyKey: customKey,
                occurredOn: reversalDay(original.input.occurredOn, dayOffset(-prng.int(0, 2))),
              }),
            );
          const result = await reverseOnce();
          expect(result.replayed, `seed ${String(seed)}: reversa nueva`).toBe(false);
          const reversalEntries = original.input.entries.map((e) => ({
            ...e,
            direction: (e.direction === "debit" ? "credit" : "debit") as Direction,
          }));
          register(result.transactionId, {
            ...original.input,
            kind: "reversal",
            idempotencyKey: customKey ?? `ledger:${original.id}:reversal`,
            entries: reversalEntries,
            reversesTransactionId: original.id,
            reasonCode,
          });
          hit("reverse.ok");
          // L22-14: reintentar la misma reversa (misma clave, mismo contenido) devuelve la existente.
          if (prng.chance(0.5)) {
            const again = await inTenant(tenantId, (c) =>
              ledger.reverseTransaction(c, {
                transactionId: original.id,
                reasonCode,
                createdBy: null,
                idempotencyKey: customKey,
              }),
            );
            expect(again, `seed ${String(seed)}: reintento de reversa`).toEqual({
              transactionId: result.transactionId,
              replayed: true,
            });
            hit("reverse.retry-replayed");
          }
          break;
        }
        case "reverseAgain": {
          const done = [...oracle.values()].filter((t) => t.reverses !== null);
          if (done.length === 0) break;
          const original = oracle.get(prng.pick(done).reverses!)!;
          // Otra clave (no un reintento): una segunda reversa de la misma transaccion es ALREADY_REVERSED (INV-03).
          const error = await rejected(
            inTenant(tenantId, (c) =>
              ledger.reverseTransaction(c, {
                transactionId: original.id,
                reasonCode: "duplicate",
                createdBy: null,
                idempotencyKey: freshKey(),
              }),
            ),
          );
          expect(codeOf(error), `seed ${String(seed)}: segunda reversa`).toBe("ALREADY_REVERSED");
          hit("reverse.already-reversed");
          break;
        }
        case "reverseOfReversal": {
          const reversals = [...oracle.values()].filter((t) => t.input.kind === "reversal");
          if (reversals.length === 0) break;
          const target = prng.pick(reversals);
          const error = await rejected(
            inTenant(tenantId, (c) =>
              ledger.reverseTransaction(c, {
                transactionId: target.id,
                reasonCode: "other",
                createdBy: null,
                idempotencyKey: freshKey(),
              }),
            ),
          );
          expect(codeOf(error), `seed ${String(seed)}: reversa de reversa`).toBe(
            "REVERSAL_NOT_ALLOWED",
          );
          hit("reverse.of-reversal");
          break;
        }
        case "reverseTooEarly": {
          // Revision de seguridad de GM1: una reversa nunca lleva fecha anterior a la de su original (ni la base la acepta).
          const pool = reversible().filter(
            (t) =>
              t.input.occurredOn >= dayOffset(-61) &&
              ![...oracle.values()].some((r) => r.reverses === t.id),
          );
          if (pool.length === 0) break;
          const original = prng.pick(pool);
          const error = await rejected(
            inTenant(tenantId, (c) =>
              ledger.reverseTransaction(c, {
                transactionId: original.id,
                reasonCode: "wrong_amount",
                createdBy: null,
                idempotencyKey: freshKey(),
                occurredOn: shiftDay(original.input.occurredOn, -1),
              }),
            ),
          );
          expect(codeOf(error), `seed ${String(seed)}: reversa anterior a la original`).toBe(
            "BACKDATE_NOT_ALLOWED",
          );
          hit("reverse.before-original");
          break;
        }
        case "reverseUnknown": {
          const error = await rejected(
            inTenant(tenantId, (c) =>
              ledger.reverseTransaction(c, {
                transactionId: randomUUID(),
                reasonCode: "other",
                createdBy: null,
              }),
            ),
          );
          expect(codeOf(error)).toBe("NOT_FOUND");
          hit("reverse.not-found");
          break;
        }
        case "directReversal": {
          // La reversa escrita directo por un modulo: exacta (acepta) o con una cuenta cambiada (rechaza), siempre balanceada.
          const pool = reversible().filter(
            (t) => ![...oracle.values()].some((r) => r.reverses === t.id),
          );
          if (pool.length === 0) break;
          const original = prng.pick(pool);
          const inverted = original.input.entries.map((e) => ({
            ...e,
            direction: (e.direction === "debit" ? "credit" : "debit") as Direction,
          }));
          if (prng.chance(0.5)) {
            const tampered = inverted.map((e) => ({ ...e }));
            // Mover el primer movimiento a otra cuenta de su moneda: balancea igual, pero ya no invierte la original.
            const target = tampered[0]!;
            const other = await randomAccount(target.currency);
            if (other === target.accountId) break;
            target.accountId = other;
            const error = await rejected(
              post({
                ...original.input,
                kind: "reversal",
                occurredOn: reversalDay(original.input.occurredOn, dayOffset(-prng.int(0, 2))),
                idempotencyKey: freshKey(),
                entries: tampered,
                reversesTransactionId: original.id,
                reasonCode: "wrong_account",
              }),
            );
            expect(error, `seed ${String(seed)}: reversa que no invierte`).toBeInstanceOf(
              LedgerInputError,
            );
            hit("reverse.direct-tampered");
          } else {
            const input: PostTransactionInput = {
              ...original.input,
              kind: "reversal",
              occurredOn: reversalDay(original.input.occurredOn, dayOffset(-prng.int(0, 2))),
              idempotencyKey: freshKey(),
              entries: prng.shuffle(inverted),
              reversesTransactionId: original.id,
              reasonCode: "wrong_amount",
            };
            const result = await post(input);
            expect(result.replayed).toBe(false);
            register(result.transactionId, input);
            hit("reverse.direct-exact");
          }
          break;
        }
        case "badEntries": {
          const kind = prng.weighted({
            unbalanced: 3,
            single: 1,
            missingSide: 2,
            crossCurrencyCancel: 3,
            zeroAmount: 1,
            currencyMismatch: 2,
            unknownAccount: 1,
          });
          const a = await randomAccount("ARS");
          const b = await randomAccount("ARS");
          const u = await randomAccount("USD");
          const n = BigInt(prng.int(2, 5_000));
          let entries: Entry[];
          let check: (error: unknown) => void;
          const asUnbalanced = (error: unknown): void => {
            expect(error, `seed ${String(seed)}: ${kind}`).toBeInstanceOf(LedgerUnbalancedError);
          };
          switch (kind) {
            case "unbalanced":
              entries = [
                { accountId: a, direction: "debit", amount: n, currency: "ARS" },
                { accountId: b, direction: "credit", amount: n + 1n, currency: "ARS" },
              ];
              check = asUnbalanced;
              break;
            case "single":
              entries = [{ accountId: a, direction: "debit", amount: n, currency: "ARS" }];
              check = (error) => expect(error).toBeDefined();
              break;
            case "missingSide":
              entries = [
                { accountId: a, direction: "debit", amount: n, currency: "ARS" },
                { accountId: b, direction: "debit", amount: n, currency: "ARS" },
              ];
              check = asUnbalanced;
              break;
            case "crossCurrencyCancel":
              // La suma "total" cierra (n pesos debito, n dolares credito) pero ninguna moneda balancea por separado.
              entries = [
                { accountId: a, direction: "debit", amount: n, currency: "ARS" },
                { accountId: u, direction: "credit", amount: n, currency: "USD" },
              ];
              check = asUnbalanced;
              break;
            case "zeroAmount":
              entries = [
                { accountId: a, direction: "debit", amount: 0n, currency: "ARS" },
                { accountId: b, direction: "credit", amount: 0n, currency: "ARS" },
              ];
              check = (error) => expect(error).toBeInstanceOf(LedgerInputError);
              break;
            case "currencyMismatch":
              // Balancea en USD, pero las cuentas son de pesos.
              entries = [
                { accountId: a, direction: "debit", amount: n, currency: "USD" },
                { accountId: b, direction: "credit", amount: n, currency: "USD" },
              ];
              check = (error) => expect(codeOf(error)).toBe("CURRENCY_MISMATCH");
              break;
            default:
              entries = [
                { accountId: randomUUID(), direction: "debit", amount: n, currency: "ARS" },
                { accountId: b, direction: "credit", amount: n, currency: "ARS" },
              ];
              check = (error) => expect(codeOf(error)).toBe("NOT_FOUND");
          }
          const error = await rejected(post(inputOf(entries)));
          expect(error, `seed ${String(seed)}: ${kind} debe rechazarse`).toBeDefined();
          check(error);
          hit(`reject.${kind}`);
          break;
        }
        case "dates": {
          const entries = await balancedEntries([prng.pick(CURRENCIES)]);
          const which = prng.weighted({ future: 1, tooOldAgent: 1, tooOldOwner: 1, limit: 1 });
          if (which === "future") {
            const error = await rejected(
              post(inputOf(entries, { occurredOn: dayOffset(1) }), "owner"),
            );
            expect(codeOf(error)).toBe("BACKDATE_NOT_ALLOWED");
          } else if (which === "tooOldAgent") {
            const error = await rejected(
              post(inputOf(entries, { occurredOn: dayOffset(-63) }), "agent"),
            );
            expect(codeOf(error)).toBe("BACKDATE_NOT_ALLOWED");
          } else {
            const input = inputOf(entries, {
              occurredOn: dayOffset(which === "limit" ? -62 : -90),
            });
            const result = await post(input, which === "limit" ? "agent" : "owner");
            register(result.transactionId, input);
          }
          hit(`date.${which}`);
          break;
        }
      }

      if (step % CHECK_EVERY === 0) {
        fingerprints = await verify({ tenantId, seed }, oracle, accounts, fingerprints);
        hit("verify");
      }
    }
    fingerprints = await verify({ tenantId, seed }, oracle, accounts, fingerprints);
    hit("verify");
    hit("scenario");
    stats["transactions"] = (stats["transactions"] ?? 0) + oracle.size;
    stats["operations"] = (stats["operations"] ?? 0) + OPS_PER_SEED;
  }

  describe("INV-01..04 e idempotencia sobre secuencias aleatorias", () => {
    for (const seed of SEEDS) {
      it(`seed ${String(seed)} · ${String(OPS_PER_SEED)} operaciones`, async () => {
        await runScenario(seed);
      }, 300_000);
    }
  });

  it("el generador ejercito cada rama (una propiedad que nunca llega a la rama no prueba nada)", () => {
    const required = [
      "ensure.created",
      "ensure.repeat",
      "post.one-currency",
      "post.two-currencies",
      "idempotency.replay",
      "idempotency.replay-shuffled",
      "idempotency.conflict",
      "reverse.ok",
      "reverse.retry-replayed",
      "reverse.already-reversed",
      "reverse.of-reversal",
      "reverse.not-found",
      "reverse.before-original",
      "reverse.direct-exact",
      "reverse.direct-tampered",
      "reject.unbalanced",
      "reject.single",
      "reject.missingSide",
      "reject.crossCurrencyCancel",
      "reject.zeroAmount",
      "reject.currencyMismatch",
      "reject.unknownAccount",
      "date.future",
      "date.tooOldAgent",
      "date.tooOldOwner",
      "date.limit",
    ];
    const missing = required.filter((name) => (stats[name] ?? 0) === 0);
    expect(missing, `ramas sin ejercitar: ${JSON.stringify(stats)}`).toEqual([]);
    expect(stats["scenario"]).toBe(SEEDS.length);
    expect(stats["operations"]).toBe(SEEDS.length * OPS_PER_SEED);
    console.info(`[ledger-invariants] ${JSON.stringify(stats)}`);
  });
});
