import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { Model, ModelStatic, Sequelize } from "sequelize";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMigrator } from "../../src/db/migrator.js";
import {
  CashAccountModel,
  LedgerAccountModel,
  LedgerEntryModel,
  LedgerTransactionModel,
  ManagementSequenceModel,
  ManagementSettingsModel,
  initModels,
} from "../../src/db/models/index.js";
import { TenantGuardError } from "../../src/db/tenant-guard.js";
import { MODEL_REGISTRY, type ModelRegistration } from "../../src/db/tenant-models.js";
import { withTenantContext } from "../../src/shared/tenancy/index.js";
import { expectSqlState, inContext } from "../../test-utils/db-context.js";
import { connectSequelize, migrationsFrom, revertedDownTo } from "../../test-utils/migrations.js";
import { startPostgres, type TestPostgres } from "../../test-utils/postgres.js";

const NAME = "063-management-ledger";
const TABLES = [
  "CashAccount",
  "LedgerAccount",
  "LedgerEntry",
  "LedgerTransaction",
  "ManagementSequence",
  "ManagementSettings",
] as const;
const APPEND_ONLY = ["LedgerEntry", "LedgerTransaction"] as const;
const FUNCTIONS = [
  "cash_account_guard",
  "ledger_account_guard",
  "ledger_append_only_row_guard",
  "ledger_append_only_truncate_guard",
  "ledger_entry_seal",
  "ledger_reversal_check",
  "ledger_transaction_balance_check",
  "ledger_transaction_before_insert",
  "management_sequence_guard",
];
const REGISTRY = MODEL_REGISTRY as Record<string, ModelRegistration>;

interface PgError {
  code?: string;
  constraint?: string;
  message?: string;
}

/**
 * Migracion 063 (D47, GM1-02): el libro de partida doble y la caja, contra un Postgres real con RLS. Cubre SEC-20 (esquema,
 * RLS, privilegios y guard), SEC-22 (append-only) y SEC-23 (balance diferido por moneda y sellado) a nivel de base de datos.
 * El modulo `ledger` (GM1-03) y la suite de aislamiento del hito (GM1-05) las repiten sobre el servicio y los endpoints.
 */
describe("migracion 063 · libro de la gestion (Postgres real)", () => {
  let pg: TestPostgres;
  let migrator: Client;
  let app: Client;
  let sequelize: Sequelize;
  let appSequelize: Sequelize;
  let tenantA: string;
  let tenantB: string;
  let counter = 0;

  /** Cuentas de un tenant sembradas por la prueba: caja ARS/USD y sus cuentas contables. */
  interface World {
    tenantId: string;
    cashArs: string;
    cashUsd: string;
    cashAccountArs: string; // LedgerAccount 1.1 ARS
    cashAccountUsd: string; // LedgerAccount 1.1 USD
    incomeArs: string; // LedgerAccount 4.1 ARS
    incomeUsd: string; // LedgerAccount 4.1 USD
  }
  let worldA: World;
  let worldB: World;

  const scalar = async <T>(sql: string, params: unknown[] = []): Promise<T> =>
    (await migrator.query<{ v: T }>(sql, params)).rows[0]!.v;

  /** Transaccion real con el contexto de un tenant (`SET LOCAL`): `fn` y COMMIT. Un fallo hace ROLLBACK y se relanza. */
  async function commitAs<T>(
    tenantId: string,
    fn: (client: Client) => Promise<T>,
    client: Client = app,
  ): Promise<T> {
    await client.query("BEGIN");
    try {
      await client.query(
        `SELECT set_config('app.tenant_id', $1, true), set_config('app.role', '', true)`,
        [tenantId],
      );
      const result = await fn(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    }
  }

  /** Captura el error de Postgres de una operacion (o `null` si no fallo). */
  async function failure(operation: Promise<unknown>): Promise<PgError | null> {
    try {
      await operation;
      return null;
    } catch (error) {
      return error as PgError;
    }
  }

  async function expectFails(
    operation: Promise<unknown>,
    code: string,
    constraint?: string,
  ): Promise<void> {
    const error = await failure(operation);
    expect(error, `se esperaba el error ${code}`).not.toBeNull();
    expect(error?.code, error?.message).toBe(code);
    if (constraint) expect(error?.constraint, error?.message).toBe(constraint);
  }

  interface EntryInput {
    account: string;
    direction: "debit" | "credit";
    amount: number | string;
    currency?: "ARS" | "USD";
  }

  /** Inserta el encabezado de un asiento y sus movimientos (no confirma: el que llama hace COMMIT). */
  async function insertTransaction(
    client: Client,
    tenantId: string,
    entries: readonly EntryInput[],
    options: {
      key?: string;
      kind?: string;
      reverses?: string | null;
      reasonCode?: string | null;
      occurredOn?: string;
      sourceId?: string;
    } = {},
  ): Promise<string> {
    counter += 1;
    const id = randomUUID();
    await client.query(
      `INSERT INTO "LedgerTransaction"
         ("id","tenantId","kind","occurredOn","sourceType","sourceId","idempotencyKey","reversesTransactionId","reasonCode")
       VALUES ($1,$2,$3,$4,'lease_payment',$5,$6,$7,$8)`,
      [
        id,
        tenantId,
        options.kind ?? "lease_payment",
        options.occurredOn ?? "2026-11-20",
        options.sourceId ?? randomUUID(),
        options.key ?? `test:${String(counter)}:${id}`,
        options.reverses ?? null,
        options.reasonCode ?? null,
      ],
    );
    let lineNo = 0;
    for (const entry of entries) {
      lineNo += 1;
      await client.query(
        `INSERT INTO "LedgerEntry" ("tenantId","transactionId","lineNo","accountId","direction","amount","currency")
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          tenantId,
          id,
          lineNo,
          entry.account,
          entry.direction,
          entry.amount,
          entry.currency ?? "ARS",
        ],
      );
    }
    return id;
  }

  /** Un asiento balanceado en pesos: debito a la caja y credito a honorarios. */
  const balancedArs = (w: World, amount: number): EntryInput[] => [
    { account: w.cashAccountArs, direction: "debit", amount },
    { account: w.incomeArs, direction: "credit", amount },
  ];

  const post = (w: World, entries: readonly EntryInput[], options = {}): Promise<string> =>
    commitAs(w.tenantId, (c) => insertTransaction(c, w.tenantId, entries, options));

  async function newTenant(slug: string): Promise<string> {
    return (
      await migrator.query<{ id: string }>(
        `INSERT INTO "Tenant" ("slug","timezone") VALUES ($1,'America/Argentina/Cordoba') RETURNING "id"`,
        [slug],
      )
    ).rows[0]!.id;
  }

  async function seedWorld(tenantId: string): Promise<World> {
    const ids = await commitAs(tenantId, async (c) => {
      const cash = async (name: string, currency: string): Promise<string> =>
        (
          await c.query<{ id: string }>(
            `INSERT INTO "CashAccount" ("tenantId","name","kind","custody","currency")
             VALUES ($1,$2,'cash','third_party',$3) RETURNING "id"`,
            [tenantId, name, currency],
          )
        ).rows[0]!.id;
      const account = async (
        code: string,
        type: string,
        normal: string,
        currency: string,
        cashAccountId: string | null,
      ): Promise<string> =>
        (
          await c.query<{ id: string }>(
            `INSERT INTO "LedgerAccount" ("tenantId","code","type","normalBalance","currency","cashAccountId")
             VALUES ($1,$2,$3,$4,$5,$6) RETURNING "id"`,
            [tenantId, code, type, normal, currency, cashAccountId],
          )
        ).rows[0]!.id;
      const cashArs = await cash("Caja pesos", "ARS");
      const cashUsd = await cash("Caja dolares", "USD");
      return {
        tenantId,
        cashArs,
        cashUsd,
        cashAccountArs: await account("1.1", "asset", "debit", "ARS", cashArs),
        cashAccountUsd: await account("1.1", "asset", "debit", "USD", cashUsd),
        incomeArs: await account("4.1", "income", "credit", "ARS", null),
        incomeUsd: await account("4.1", "income", "credit", "USD", null),
      };
    });
    return ids;
  }

  beforeAll(async () => {
    pg = await startPostgres();
    migrator = await pg.connect("migrator");
    app = await pg.connect("app");
    sequelize = connectSequelize(pg.migratorUri);
    appSequelize = connectSequelize(pg.appUri);
    initModels(appSequelize);
    tenantA = await newTenant("m063a");
    tenantB = await newTenant("m063b");
    worldA = await seedWorld(tenantA);
    worldB = await seedWorld(tenantB);
  }, 240_000);

  afterAll(async () => {
    await appSequelize?.close();
    await sequelize?.close();
    await app?.end();
    await migrator?.end();
    await pg?.stop();
  });

  describe("esquema, RLS y privilegios (SEC-20)", () => {
    it("crea las seis tablas y la vista, con RLS ENABLE + FORCE y tenantId NOT NULL", async () => {
      const { rows } = await migrator.query<{ relname: string; rls: boolean; force: boolean }>(
        `SELECT relname, relrowsecurity AS rls, relforcerowsecurity AS force FROM pg_class
          WHERE relname = ANY($1) AND relkind = 'r' ORDER BY relname`,
        [[...TABLES]],
      );
      expect(rows.map((r) => [r.relname, r.rls, r.force])).toEqual(
        TABLES.map((table) => [table, true, true]),
      );
      for (const table of TABLES) {
        expect(
          await scalar<string>(
            `SELECT is_nullable AS v FROM information_schema.columns
              WHERE table_name = $1 AND column_name = 'tenantId'`,
            [table],
          ),
          table,
        ).toBe("NO");
      }
      expect(
        await scalar<string[]>(
          `SELECT reloptions AS v FROM pg_class WHERE relname = 'LedgerBalance'`,
        ),
      ).toContain("security_invoker=true");
    });

    it("politicas: tenant_isolation en las mutables; solo SELECT e INSERT en las append-only (sin UPDATE ni DELETE)", async () => {
      for (const table of TABLES) {
        const { rows } = await migrator.query<{ policyname: string; cmd: string }>(
          `SELECT policyname, cmd FROM pg_policies WHERE schemaname = 'public' AND tablename = $1 ORDER BY policyname`,
          [table],
        );
        if ((APPEND_ONLY as readonly string[]).includes(table)) {
          expect(
            rows.map((r) => [r.policyname, r.cmd]),
            table,
          ).toEqual([
            ["tenant_isolation_insert", "INSERT"],
            ["tenant_isolation_select", "SELECT"],
          ]);
        } else {
          expect(
            rows.map((r) => [r.policyname, r.cmd]),
            table,
          ).toEqual([["tenant_isolation", "ALL"]]);
        }
      }
    });

    it("ninguna politica nombra a superadmin ni a system (D47.5): todas exigen app.role vacio", async () => {
      const { rows } = await migrator.query<{ qual: string | null; with_check: string | null }>(
        `SELECT qual, with_check FROM pg_policies WHERE schemaname = 'public' AND tablename = ANY($1)`,
        [[...TABLES]],
      );
      for (const row of rows) {
        for (const expr of [row.qual, row.with_check]) {
          if (!expr) continue;
          expect(expr).toContain("NULLIF");
          expect(expr).toContain("app.role");
          expect(expr).not.toMatch(/superadmin|system/);
        }
      }
    });

    it("privilegios de app exactos y coherentes con MODEL_REGISTRY; sin DELETE, TRUNCATE, REFERENCES ni TRIGGER", async () => {
      for (const table of TABLES) {
        const { rows } = await migrator.query<{ privilege_type: string }>(
          `SELECT privilege_type FROM information_schema.role_table_grants
            WHERE table_name = $1 AND grantee = 'app' ORDER BY 1`,
          [table],
        );
        const expected = [...(REGISTRY[table]!.appPrivileges ?? [])].sort();
        expect(
          rows.map((r) => r.privilege_type),
          table,
        ).toEqual(expected);
        expect(REGISTRY[table]!.scope).toBe("tenant-column");
      }
      expect(REGISTRY.LedgerTransaction!.appPrivileges).toEqual(["SELECT", "INSERT"]);
      expect(REGISTRY.LedgerEntry!.appPrivileges).toEqual(["SELECT", "INSERT"]);
      const view = await migrator.query<{ privilege_type: string }>(
        `SELECT privilege_type FROM information_schema.role_table_grants
          WHERE table_name = 'LedgerBalance' AND grantee = 'app'`,
      );
      expect(view.rows.map((r) => r.privilege_type)).toEqual(["SELECT"]);
    });

    it("sin funciones SECURITY DEFINER nuevas: las funciones de la 063 son SECURITY INVOKER con search_path fijo", async () => {
      const { rows } = await migrator.query<{
        proname: string;
        prosecdef: boolean;
        config: string[] | null;
      }>(
        `SELECT proname, prosecdef, proconfig AS config FROM pg_proc WHERE proname = ANY($1) ORDER BY 1`,
        [FUNCTIONS],
      );
      expect(rows.map((r) => r.proname)).toEqual([...FUNCTIONS].sort());
      for (const row of rows) {
        expect(row.prosecdef, row.proname).toBe(false);
        expect(row.config?.join(","), row.proname).toContain("search_path=pg_catalog, pg_temp");
      }
      // Siguen siendo exactamente las cinco de D20 ampliada.
      expect(await scalar<number>(`SELECT count(*)::int AS v FROM pg_proc WHERE prosecdef`)).toBe(
        5,
      );
    });

    it("indices: cada tabla tiene uno que empieza por tenantId; unico por idempotencia, por reversa y por linea", async () => {
      for (const table of TABLES) {
        const { rows } = await migrator.query<{ first: string }>(
          `SELECT (SELECT a.attname FROM pg_attribute a WHERE a.attrelid = i.indrelid AND a.attnum = i.indkey[0]) AS first
             FROM pg_index i WHERE i.indrelid = $1::regclass`,
          [`"${table}"`],
        );
        expect(
          rows.some((r) => r.first === "tenantId"),
          table,
        ).toBe(true);
      }
      const unique = await migrator.query<{ indexname: string }>(
        `SELECT indexname FROM pg_indexes WHERE tablename IN ('LedgerTransaction','LedgerEntry','LedgerAccount') AND indexdef LIKE 'CREATE UNIQUE%'`,
      );
      const names = unique.rows.map((r) => r.indexname);
      expect(names).toEqual(
        expect.arrayContaining([
          "LedgerTransaction_reverses_key",
          "LedgerEntry_tenant_transaction_line_key",
          "LedgerAccount_tenant_code_key",
          "LedgerTransaction_idempotencyKey_key",
        ]),
      );
    });
  });

  describe("CashAccount y LedgerAccount", () => {
    it("CashAccount: nombre 1 a 80, kind, custody y currency del enum, accountLast4 de 4 digitos", async () => {
      const insert = (
        name: string,
        kind: string,
        custody: string,
        currency: string,
        last4: string | null,
      ) =>
        commitAs(tenantA, (c) =>
          c.query(
            `INSERT INTO "CashAccount" ("tenantId","name","kind","custody","currency","accountLast4")
             VALUES ($1,$2,$3,$4,$5,$6)`,
            [tenantA, name, kind, custody, currency, last4],
          ),
        );
      await expectFails(insert("", "cash", "own", "ARS", null), "23514", "CashAccount_name_check");
      await expectFails(
        insert("x".repeat(81), "cash", "own", "ARS", null),
        "23514",
        "CashAccount_name_check",
      );
      await expectFails(
        insert("Valida 1", "wallet", "own", "ARS", null),
        "23514",
        "CashAccount_kind_check",
      );
      await expectFails(
        insert("Valida 2", "cash", "mine", "ARS", null),
        "23514",
        "CashAccount_custody_check",
      );
      await expectFails(
        insert("Valida 3", "cash", "own", "EUR", null),
        "23514",
        "CashAccount_currency_check",
      );
      await expectFails(
        insert("Valida 4", "bank", "own", "ARS", "12345"),
        "23514",
        "CashAccount_accountLast4_check",
      );
      await expect(insert("Valida 5", "bank", "own", "ARS", "1234")).resolves.toBeDefined();
    });

    it("CashAccount: el nombre es unico entre las activas y se libera al desactivar", async () => {
      const name = "Unica de A";
      const first = await commitAs(tenantA, async (c) => {
        const r = await c.query<{ id: string }>(
          `INSERT INTO "CashAccount" ("tenantId","name","kind","custody","currency")
           VALUES ($1,$2,'cash','own','ARS') RETURNING "id"`,
          [tenantA, name],
        );
        return r.rows[0]!.id;
      });
      const again = () =>
        commitAs(tenantA, (c) =>
          c.query(
            `INSERT INTO "CashAccount" ("tenantId","name","kind","custody","currency") VALUES ($1,$2,'cash','own','ARS')`,
            [tenantA, name],
          ),
        );
      await expectFails(again(), "23505", "CashAccount_tenant_name_active_key");
      await commitAs(tenantA, (c) =>
        c.query(`UPDATE "CashAccount" SET "isActive" = false WHERE "id" = $1 AND "tenantId" = $2`, [
          first,
          tenantA,
        ]),
      );
      await expect(again()).resolves.toBeDefined();
      // Otro tenant puede usar el mismo nombre.
      await commitAs(tenantB, (c) =>
        c.query(
          `INSERT INTO "CashAccount" ("tenantId","name","kind","custody","currency") VALUES ($1,$2,'cash','own','ARS')`,
          [tenantB, name],
        ),
      );
    });

    it("CashAccount: solo name e isActive cambian (trigger); la moneda, la clase y la custodia no", async () => {
      const update = (set: string) =>
        commitAs(tenantA, (c) =>
          c.query(`UPDATE "CashAccount" SET ${set} WHERE "id" = $1 AND "tenantId" = $2`, [
            worldA.cashArs,
            tenantA,
          ]),
        );
      await expectFails(
        update(`"currency" = 'USD'`),
        "23514",
        "CashAccount_immutable_columns_check",
      );
      await expectFails(update(`"kind" = 'bank'`), "23514", "CashAccount_immutable_columns_check");
      await expectFails(
        update(`"custody" = 'own'`),
        "23514",
        "CashAccount_immutable_columns_check",
      );
      await expectFails(
        update(`"accountLast4" = '9999'`),
        "23514",
        "CashAccount_immutable_columns_check",
      );
      await expect(update(`"name" = 'Caja pesos (renombrada)'`)).resolves.toBeDefined();
      await expect(update(`"name" = 'Caja pesos'`)).resolves.toBeDefined();
    });

    it("LedgerAccount: el codigo fija el tipo y el saldo normal, y exige (o prohibe) su sub-cuenta (CHECK)", async () => {
      const insert = (
        code: string,
        type: string,
        normal: string,
        cols: Record<string, string | null> = {},
      ) =>
        commitAs(tenantA, (c) =>
          c.query(
            `INSERT INTO "LedgerAccount" ("tenantId","code","type","normalBalance","currency","personId","contractId","cashAccountId")
             VALUES ($1,$2,$3,$4,'ARS',$5,$6,$7)`,
            [
              tenantA,
              code,
              type,
              normal,
              cols.personId ?? null,
              cols.contractId ?? null,
              cols.cashAccountId ?? null,
            ],
          ),
        );
      // Tipo que no corresponde al codigo; saldo normal que no corresponde al tipo; codigo desconocido.
      await expectFails(insert("5.2", "asset", "debit"), "23514", "LedgerAccount_code_type_check");
      await expectFails(
        insert("5.2", "expense", "credit"),
        "23514",
        "LedgerAccount_normalBalance_check",
      );
      await expectFails(insert("9.9", "asset", "debit"), "23514", "LedgerAccount_code_check");
      // Alcance: 2.1 exige persona; 1.4 y 2.3 exigen contrato; 1.1 a 1.3 exigen caja; 5.2 no admite ninguna.
      await expectFails(insert("2.1", "liability", "credit"), "23514", "LedgerAccount_scope_check");
      await expectFails(insert("1.4", "asset", "debit"), "23514", "LedgerAccount_scope_check");
      await expectFails(insert("2.3", "liability", "credit"), "23514", "LedgerAccount_scope_check");
      await expectFails(insert("1.1", "asset", "debit"), "23514", "LedgerAccount_scope_check");
      await expectFails(
        insert("5.2", "expense", "debit", { personId: randomUUID() }),
        "23514",
        "LedgerAccount_scope_check",
      );
      await expectFails(
        insert("2.1", "liability", "credit", { personId: randomUUID(), contractId: randomUUID() }),
        "23514",
        "LedgerAccount_scope_check",
      );
      // Validas: sub-cuenta por persona y por contrato. Desde la 064 llevan FK compuesta: apuntan a una persona y a un contrato reales
      // del tenant (la prueba de la 064 cubre que no se pueda apuntar a los de otro tenant).
      const propertyType = await scalar<string>(
        `INSERT INTO "PropertyType" ("slug","name") VALUES ($1,'Casa') RETURNING "id" AS v`,
        [`casa-${randomUUID().slice(0, 8)}`],
      );
      const property = await scalar<string>(
        `INSERT INTO "Property" ("tenantId","propertyTypeId","address") VALUES ($1,$2,'Calle falsa 123') RETURNING "id" AS v`,
        [tenantA, propertyType],
      );
      const person = await scalar<string>(
        `INSERT INTO "Person" ("tenantId","kind","name","roles") VALUES ($1,'natural','Persona de la cuenta',ARRAY['lessee']) RETURNING "id" AS v`,
        [tenantA],
      );
      const contract = await scalar<string>(
        `INSERT INTO "LeaseContract" ("tenantId","number","propertyId","lesseeId","regime","startDate","endDate","currency",
           "baseRentAmount","currentRentAmount","indexType","adjustEveryMonths","dueDay","lateFeeDailyBp","lateFeeDestination",
           "adminFeeBp","adminFeeBase")
         VALUES ($1,1,$2,$3,'law27551','2026-01-01','2027-01-01','ARS',1000,1000,'icl',12,10,0,'owner',0,'rent') RETURNING "id" AS v`,
        [tenantA, property, person],
      );
      await expect(
        insert("2.1", "liability", "credit", { personId: person }),
      ).resolves.toBeDefined();
      await expect(
        insert("1.4", "asset", "debit", { contractId: contract }),
      ).resolves.toBeDefined();
    });

    it("LedgerAccount: una sola cuenta por codigo, moneda y sub-cuenta (los nulos cuentan como iguales)", async () => {
      await expectFails(
        commitAs(tenantA, (c) =>
          c.query(
            `INSERT INTO "LedgerAccount" ("tenantId","code","type","normalBalance","currency") VALUES ($1,'4.1','income','credit','ARS')`,
            [tenantA],
          ),
        ),
        "23505",
        "LedgerAccount_tenant_code_key",
      );
      // En otra moneda y en otro tenant si.
      await commitAs(tenantA, (c) =>
        c.query(
          `INSERT INTO "LedgerAccount" ("tenantId","code","type","normalBalance","currency") VALUES ($1,'5.2','expense','debit','ARS')`,
          [tenantA],
        ),
      );
      await commitAs(tenantB, (c) =>
        c.query(
          `INSERT INTO "LedgerAccount" ("tenantId","code","type","normalBalance","currency") VALUES ($1,'5.2','expense','debit','ARS')`,
          [tenantB],
        ),
      );
    });

    it("LedgerAccount: la cuenta de una caja tiene su moneda (FK compuesta) y su clase y custodia (trigger)", async () => {
      // Una cuenta en USD no puede apuntar a una caja en ARS.
      await expectFails(
        commitAs(tenantA, (c) =>
          c.query(
            `INSERT INTO "LedgerAccount" ("tenantId","code","type","normalBalance","currency","cashAccountId")
             VALUES ($1,'1.1','asset','debit','USD',$2)`,
            [tenantA, worldA.cashArs],
          ),
        ),
        "23503",
        "LedgerAccount_cashAccount_fkey",
      );
      // 1.2 es banco de terceros y 1.3 banco propio: una caja de efectivo no corresponde a ninguno.
      for (const code of ["1.2", "1.3"]) {
        await expectFails(
          commitAs(tenantA, (c) =>
            c.query(
              `INSERT INTO "LedgerAccount" ("tenantId","code","type","normalBalance","currency","cashAccountId")
               VALUES ($1,$2,'asset','debit','ARS',$3)`,
              [tenantA, code, worldA.cashArs],
            ),
          ),
          "23514",
          "LedgerAccount_cash_kind_check",
        );
      }
      const bank = async (custody: string, name: string): Promise<string> =>
        commitAs(tenantA, async (c) => {
          const r = await c.query<{ id: string }>(
            `INSERT INTO "CashAccount" ("tenantId","name","kind","custody","currency") VALUES ($1,$2,'bank',$3,'ARS') RETURNING "id"`,
            [tenantA, name, custody],
          );
          return r.rows[0]!.id;
        });
      const bankThird = await bank("third_party", "Banco terceros");
      const bankOwn = await bank("own", "Banco propio");
      const open = (code: string, cash: string) =>
        commitAs(tenantA, (c) =>
          c.query(
            `INSERT INTO "LedgerAccount" ("tenantId","code","type","normalBalance","currency","cashAccountId")
             VALUES ($1,$2,'asset','debit','ARS',$3)`,
            [tenantA, code, cash],
          ),
        );
      await expectFails(open("1.3", bankThird), "23514", "LedgerAccount_cash_kind_check");
      await expectFails(open("1.2", bankOwn), "23514", "LedgerAccount_cash_kind_check");
      await expect(open("1.2", bankThird)).resolves.toBeDefined();
      await expect(open("1.3", bankOwn)).resolves.toBeDefined();
      // La caja de otro tenant no se puede referenciar (FK compuesta con tenantId).
      await expectFails(
        migrator.query(
          `INSERT INTO "LedgerAccount" ("tenantId","code","type","normalBalance","currency","cashAccountId")
           VALUES ($1,'1.1','asset','debit','ARS',$2)`,
          [tenantB, worldA.cashArs],
        ),
        "23503",
      );
    });

    it("LedgerAccount: solo isActive cambia (trigger) y la cuenta no se borra (sin DELETE)", async () => {
      const update = (set: string) =>
        commitAs(tenantA, (c) =>
          c.query(`UPDATE "LedgerAccount" SET ${set} WHERE "id" = $1 AND "tenantId" = $2`, [
            worldA.incomeArs,
            tenantA,
          ]),
        );
      await expectFails(update(`"code" = '4.4'`), "23514", "LedgerAccount_immutable_columns_check");
      await expectFails(
        update(`"currency" = 'USD'`),
        "23514",
        "LedgerAccount_immutable_columns_check",
      );
      await expectFails(
        update(`"type" = 'liability'`),
        "23514",
        "LedgerAccount_immutable_columns_check",
      );
      await expect(update(`"isActive" = false`)).resolves.toBeDefined();
      await expect(update(`"isActive" = true`)).resolves.toBeDefined();
      await expectFails(
        commitAs(tenantA, (c) =>
          c.query(`DELETE FROM "LedgerAccount" WHERE "id" = $1`, [worldA.incomeArs]),
        ),
        "42501",
      );
    });
  });

  describe("integridad del asiento (SEC-23)", () => {
    it("un asiento balanceado se confirma; la vista LedgerBalance suma sus movimientos y respeta el saldo normal", async () => {
      await post(worldA, balancedArs(worldA, 150_000));
      await post(worldA, [
        { account: worldA.cashAccountArs, direction: "credit", amount: 20_000 },
        { account: worldA.incomeArs, direction: "debit", amount: 20_000 },
      ]);
      const { rows } = await commitAs(tenantA, (c) =>
        c.query<{ accountId: string; debitTotal: string; creditTotal: string; balance: string }>(
          `SELECT "accountId","debitTotal","creditTotal","balance" FROM "LedgerBalance" WHERE "tenantId" = $1 AND "currency" = 'ARS'`,
          [tenantA],
        ),
      );
      const by = Object.fromEntries(rows.map((r) => [r.accountId, r]));
      // Caja (activo, saldo normal deudor): debitos - creditos. Honorarios (ingreso, acreedor): creditos - debitos.
      expect(by[worldA.cashAccountArs]).toMatchObject({
        debitTotal: "150000",
        creditTotal: "20000",
        balance: "130000",
      });
      expect(by[worldA.incomeArs]).toMatchObject({
        debitTotal: "20000",
        creditTotal: "150000",
        balance: "130000",
      });
      // Una cuenta sin movimientos aparece con saldo cero.
      expect(by[worldA.incomeUsd]).toBeUndefined();
      const usd = await commitAs(tenantA, (c) =>
        c.query<{ balance: string }>(
          `SELECT "balance" FROM "LedgerBalance" WHERE "accountId" = $1`,
          [worldA.incomeUsd],
        ),
      );
      expect(usd.rows).toEqual([{ balance: "0" }]);
    });

    it("el balance se verifica al COMMIT y no al insertar: desbalanceado, de un solo movimiento y sin movimientos fallan", async () => {
      const stage = async (entries: readonly EntryInput[]): Promise<PgError | null> => {
        await app.query("BEGIN");
        try {
          await app.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantA]);
          // Los INSERT pasan: el trigger es diferido.
          await insertTransaction(app, tenantA, entries);
          return await failure(app.query("COMMIT"));
        } catch (error) {
          await app.query("ROLLBACK").catch(() => undefined);
          throw error;
        }
      };
      const unbalanced = await stage([
        { account: worldA.cashAccountArs, direction: "debit", amount: 100 },
        { account: worldA.incomeArs, direction: "credit", amount: 99 },
      ]);
      expect(unbalanced?.code).toBe("23514");
      expect(unbalanced?.constraint).toBe("LedgerTransaction_balance_check");

      const single = await stage([
        { account: worldA.cashAccountArs, direction: "debit", amount: 100 },
      ]);
      expect(single?.code).toBe("23514");

      const none = await stage([]);
      expect(none?.code).toBe("23514");

      const twoDebits = await stage([
        { account: worldA.cashAccountArs, direction: "debit", amount: 100 },
        { account: worldA.cashAccountArs, direction: "debit", amount: 100 },
      ]);
      expect(twoDebits?.code).toBe("23514");

      // Tras cada rechazo no queda nada.
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM "LedgerTransaction" WHERE "tenantId" = $1 AND "sourceType" = 'x'`,
          [tenantA],
        ),
      ).toBe(0);
    });

    it("balancea POR MONEDA: la suma total en pesos y dolares puede dar cero y aun asi se rechaza", async () => {
      const error = await failure(
        post(worldA, [
          { account: worldA.cashAccountArs, direction: "debit", amount: 100, currency: "ARS" },
          { account: worldA.incomeArs, direction: "credit", amount: 60, currency: "ARS" },
          { account: worldA.cashAccountUsd, direction: "debit", amount: 10, currency: "USD" },
          { account: worldA.incomeUsd, direction: "credit", amount: 50, currency: "USD" },
        ]),
      );
      expect(error?.code).toBe("23514");
      expect(error?.constraint).toBe("LedgerTransaction_balance_check");
      // Un debito en pesos contra un credito en dolares tampoco: cada moneda necesita sus dos lados.
      const crossed = await failure(
        post(worldA, [
          { account: worldA.cashAccountArs, direction: "debit", amount: 100, currency: "ARS" },
          { account: worldA.incomeUsd, direction: "credit", amount: 100, currency: "USD" },
        ]),
      );
      expect(crossed?.code).toBe("23514");
      // Un asiento en dos monedas, balanceado en cada una, se confirma.
      await expect(
        post(worldA, [
          { account: worldA.cashAccountArs, direction: "debit", amount: 100, currency: "ARS" },
          { account: worldA.incomeArs, direction: "credit", amount: 100, currency: "ARS" },
          { account: worldA.cashAccountUsd, direction: "debit", amount: 10, currency: "USD" },
          { account: worldA.incomeUsd, direction: "credit", amount: 10, currency: "USD" },
        ]),
      ).resolves.toBeDefined();
    });

    it("un movimiento tiene monto positivo y acotado, lado valido y la moneda de su cuenta", async () => {
      const entry = (
        amount: number | string,
        direction = "debit",
        currency = "ARS",
        account = worldA.cashAccountArs,
      ) =>
        commitAs(tenantA, async (c) => {
          const tx = randomUUID();
          await c.query(
            `INSERT INTO "LedgerTransaction" ("id","tenantId","kind","occurredOn","sourceType","sourceId","idempotencyKey")
             VALUES ($1,$2,'lease_payment','2026-11-20','lease_payment',$3,$4)`,
            [tx, tenantA, randomUUID(), `chk:${tx}`],
          );
          await c.query(
            `INSERT INTO "LedgerEntry" ("tenantId","transactionId","lineNo","accountId","direction","amount","currency")
             VALUES ($1,$2,1,$3,$4,$5,$6)`,
            [tenantA, tx, account, direction, amount, currency],
          );
        });
      await expectFails(entry(0), "23514", "LedgerEntry_amount_check");
      await expectFails(entry(-5), "23514", "LedgerEntry_amount_check");
      await expectFails(entry("9000000000000001"), "23514", "LedgerEntry_amount_check");
      await expectFails(entry(100, "both"), "23514", "LedgerEntry_direction_check");
      // La moneda del movimiento es la de la cuenta: una cuenta en pesos no admite un movimiento en dolares.
      await expectFails(entry(100, "debit", "USD"), "23503", "LedgerEntry_account_fkey");
      // El tope exacto es valido por si solo (no balancea: lo frena el COMMIT, no el CHECK).
      const atMax = await failure(entry("9000000000000000"));
      expect(atMax?.constraint).toBe("LedgerTransaction_balance_check");
    });

    it("lineNo es unico por asiento y empieza en 1", async () => {
      const error = await failure(
        commitAs(tenantA, async (c) => {
          const tx = await insertTransaction(c, tenantA, balancedArs(worldA, 10));
          await c.query(
            `INSERT INTO "LedgerEntry" ("tenantId","transactionId","lineNo","accountId","direction","amount","currency")
             VALUES ($1,$2,1,$3,'debit',5,'ARS')`,
            [tenantA, tx, worldA.cashAccountArs],
          );
        }),
      );
      expect(error?.code).toBe("23505");
      await expectFails(
        commitAs(tenantA, async (c) => {
          const tx = randomUUID();
          await c.query(
            `INSERT INTO "LedgerTransaction" ("id","tenantId","kind","occurredOn","sourceType","sourceId","idempotencyKey")
             VALUES ($1,$2,'lease_payment','2026-11-20','lease_payment',$3,$4)`,
            [tx, tenantA, randomUUID(), `line0:${tx}`],
          );
          await c.query(
            `INSERT INTO "LedgerEntry" ("tenantId","transactionId","lineNo","accountId","direction","amount","currency")
             VALUES ($1,$2,0,$3,'debit',5,'ARS')`,
            [tenantA, tx, worldA.cashAccountArs],
          );
        }),
        "23514",
        "LedgerEntry_lineNo_check",
      );
    });

    it("sellado: no se agregan movimientos a un asiento ya confirmado, aunque queden balanceados (ni con migrator)", async () => {
      const tx = await post(worldA, balancedArs(worldA, 500));
      const addPair = (client: Client, tenantId: string) =>
        client.query(
          `INSERT INTO "LedgerEntry" ("tenantId","transactionId","lineNo","accountId","direction","amount","currency")
           VALUES ($1,$2,3,$3,'debit',7,'ARS'), ($1,$2,4,$4,'credit',7,'ARS')`,
          [tenantId, tx, worldA.cashAccountArs, worldA.incomeArs],
        );
      await expectFails(
        commitAs(tenantA, (c) => addPair(c, tenantA)),
        "23514",
        "LedgerEntry_sealed_check",
      );
      await expectFails(addPair(migrator, tenantA), "23514", "LedgerEntry_sealed_check");
      // Un movimiento que apunta a un asiento inexistente tambien se rechaza.
      await expectFails(
        commitAs(tenantA, (c) =>
          c.query(
            `INSERT INTO "LedgerEntry" ("tenantId","transactionId","lineNo","accountId","direction","amount","currency")
             VALUES ($1,$2,1,$3,'debit',7,'ARS')`,
            [tenantA, randomUUID(), worldA.cashAccountArs],
          ),
        ),
        "23514",
        "LedgerEntry_sealed_check",
      );
      // El asiento original sigue con sus dos movimientos.
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM "LedgerEntry" WHERE "transactionId" = $1`,
          [tx],
        ),
      ).toBe(2);
    });

    it("el txid lo fija la base: un asiento insertado con un txid viejo no queda abierto a nuevos movimientos", async () => {
      const result = await commitAs(tenantA, async (c) => {
        const tx = randomUUID();
        await c.query(
          `INSERT INTO "LedgerTransaction" ("id","tenantId","kind","occurredOn","sourceType","sourceId","idempotencyKey","txid")
           VALUES ($1,$2,'lease_payment','2026-11-20','lease_payment',$3,$4,1)`,
          [tx, tenantA, randomUUID(), `txid:${tx}`],
        );
        const same = await c.query<{ ok: boolean }>(
          `SELECT ("txid" = txid_current()) AS ok FROM "LedgerTransaction" WHERE "id" = $1`,
          [tx],
        );
        for (const [n, dir, acc] of [
          [1, "debit", worldA.cashAccountArs],
          [2, "credit", worldA.incomeArs],
        ] as const) {
          await c.query(
            `INSERT INTO "LedgerEntry" ("tenantId","transactionId","lineNo","accountId","direction","amount","currency")
             VALUES ($1,$2,$3,$4,$5,9,'ARS')`,
            [tenantA, tx, n, acc, dir],
          );
        }
        return { tx, ok: same.rows[0]!.ok };
      });
      expect(result.ok).toBe(true);
      expect(
        await scalar<boolean>(
          `SELECT ("txid" <> 1) AS v FROM "LedgerTransaction" WHERE "id" = $1`,
          [result.tx],
        ),
      ).toBe(true);
    });

    it("occurredOn del movimiento es el del asiento (lo completa el trigger)", async () => {
      const tx = await post(worldA, balancedArs(worldA, 33), { occurredOn: "2026-10-03" });
      const { rows } = await migrator.query<{ occurredOn: string }>(
        `SELECT to_char("occurredOn", 'YYYY-MM-DD') AS "occurredOn" FROM "LedgerEntry" WHERE "transactionId" = $1`,
        [tx],
      );
      expect(rows.map((r) => r.occurredOn)).toEqual(["2026-10-03", "2026-10-03"]);
    });
  });

  describe("append-only (SEC-22)", () => {
    let txA: string;

    beforeAll(async () => {
      txA = await post(worldA, balancedArs(worldA, 777));
    });

    it("el rol app no puede UPDATE, DELETE ni TRUNCATE (42501)", async () => {
      for (const table of APPEND_ONLY) {
        await expectSqlState(
          inContext(app, { tenantId: tenantA }, (c) =>
            c.query(`UPDATE "${table}" SET "tenantId" = "tenantId" WHERE "tenantId" = $1`, [
              tenantA,
            ]),
          ),
          "42501",
        );
        await expectSqlState(
          inContext(app, { tenantId: tenantA }, (c) =>
            c.query(`DELETE FROM "${table}" WHERE "tenantId" = $1`, [tenantA]),
          ),
          "42501",
        );
        await expectSqlState(
          inContext(app, { tenantId: tenantA }, (c) => c.query(`TRUNCATE "${table}"`)),
          "42501",
        );
      }
    });

    it("migrator (dueño) tampoco: los triggers lanzan para cualquier rol, en UPDATE, DELETE y TRUNCATE", async () => {
      for (const table of APPEND_ONLY) {
        await expectFails(
          migrator.query(`UPDATE "${table}" SET "tenantId" = "tenantId" WHERE "tenantId" = $1`, [
            tenantA,
          ]),
          "23001",
          `${table}_append_only`,
        );
        await expectFails(
          migrator.query(`DELETE FROM "${table}" WHERE "tenantId" = $1`, [tenantA]),
          "23001",
          `${table}_append_only`,
        );
        // Sin CASCADE, Postgres rechaza antes el TRUNCATE de una tabla referenciada por una FK (0A000); LedgerEntry no lo esta.
        await expectFails(
          migrator.query(`TRUNCATE "${table}"`),
          table === "LedgerEntry" ? "23001" : "0A000",
          table === "LedgerEntry" ? "LedgerEntry_append_only" : undefined,
        );
        await expectFails(
          migrator.query(`TRUNCATE "${table}" CASCADE`),
          "23001",
          `${table}_append_only`,
        );
      }
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM "LedgerEntry" WHERE "transactionId" = $1`,
          [txA],
        ),
      ).toBe(2);
    });

    it("las filas siguen intactas tras los intentos", async () => {
      const row = await migrator.query<{ kind: string; idempotencyKey: string }>(
        `SELECT "kind","idempotencyKey" FROM "LedgerTransaction" WHERE "id" = $1`,
        [txA],
      );
      expect(row.rows).toHaveLength(1);
      expect(row.rows[0]!.kind).toBe("lease_payment");
    });
  });

  describe("idempotencia y reversas (INV-03)", () => {
    it("la clave de idempotencia es unica por tenant, de 1 a 200 caracteres ASCII visibles", async () => {
      const key = `idem:${randomUUID()}`;
      await post(worldA, balancedArs(worldA, 1), { key });
      await expectFails(
        post(worldA, balancedArs(worldA, 1), { key }),
        "23505",
        "LedgerTransaction_idempotencyKey_key",
      );
      // Otro tenant puede usar la misma clave.
      await expect(post(worldB, balancedArs(worldB, 1), { key })).resolves.toBeDefined();
      await expectFails(
        post(worldA, balancedArs(worldA, 1), { key: "con espacios" }),
        "23514",
        "LedgerTransaction_idempotencyKey_check",
      );
      await expectFails(
        post(worldA, balancedArs(worldA, 1), { key: "k".repeat(201) }),
        "23514",
        "LedgerTransaction_idempotencyKey_check",
      );
      await expect(
        post(worldA, balancedArs(worldA, 1), { key: "k".repeat(200) }),
      ).resolves.toBeDefined();
    });

    it("kind, sourceType y reasonCode salen de los enums; la reversa exige original y motivo, y solo ella los lleva", async () => {
      const original = await post(worldA, balancedArs(worldA, 60));
      const raw = (kind: string, extra: Record<string, unknown> = {}) =>
        commitAs(tenantA, async (c) => {
          const id = randomUUID();
          await c.query(
            `INSERT INTO "LedgerTransaction" ("id","tenantId","kind","occurredOn","sourceType","sourceId","idempotencyKey","reversesTransactionId","reasonCode")
             VALUES ($1,$2,$3,'2026-11-20',$4,$5,$6,$7,$8)`,
            [
              id,
              tenantA,
              kind,
              (extra.sourceType as string | undefined) ?? "lease_payment",
              randomUUID(),
              `raw:${id}`,
              (extra.reverses as string | undefined) ?? null,
              (extra.reasonCode as string | undefined) ?? null,
            ],
          );
        });
      await expectFails(raw("sale"), "23514", "LedgerTransaction_kind_check");
      await expectFails(
        raw("lease_payment", { sourceType: "invoice" }),
        "23514",
        "LedgerTransaction_sourceType_check",
      );
      // Sin original ni motivo: violan las dos restricciones (Postgres informa la primera que evalua).
      await expectFails(raw("reversal"), "23514");
      await expectFails(
        raw("reversal", { reverses: original }),
        "23514",
        "LedgerTransaction_reasonCode_check",
      );
      await expectFails(
        raw("reversal", { reverses: original, reasonCode: "because" }),
        "23514",
        "LedgerTransaction_reasonCode_check",
      );
      await expectFails(
        raw("lease_payment", { reverses: original }),
        "23514",
        "LedgerTransaction_reversal_check",
      );
      await expectFails(
        raw("lease_payment", { reasonCode: "duplicate" }),
        "23514",
        "LedgerTransaction_reasonCode_check",
      );
    });

    it("una sola reversa por transaccion; una reversa no se revierte; no se revierte la transaccion de otro tenant", async () => {
      const source = randomUUID();
      const original = await post(worldA, balancedArs(worldA, 80), { sourceId: source });
      const reversalEntries: EntryInput[] = [
        { account: worldA.cashAccountArs, direction: "credit", amount: 80 },
        { account: worldA.incomeArs, direction: "debit", amount: 80 },
      ];
      const reversal = await post(worldA, reversalEntries, {
        kind: "reversal",
        reverses: original,
        reasonCode: "wrong_amount",
        sourceId: source,
      });
      // Segunda reversa de la misma original: unico parcial.
      await expectFails(
        post(worldA, reversalEntries, {
          kind: "reversal",
          reverses: original,
          reasonCode: "duplicate",
        }),
        "23505",
        "LedgerTransaction_reverses_key",
      );
      // Reversa de una reversa.
      await expectFails(
        post(worldA, balancedArs(worldA, 80), {
          kind: "reversal",
          reverses: reversal,
          reasonCode: "duplicate",
        }),
        "23514",
        "LedgerTransaction_reversal_of_reversal_check",
      );
      // La transaccion a revertir es de otro tenant (FK compuesta).
      await expectFails(
        post(
          worldB,
          reversalEntries.map((e) => ({
            ...e,
            account: e.direction === "credit" ? worldB.cashAccountArs : worldB.incomeArs,
          })),
          {
            kind: "reversal",
            reverses: original,
            reasonCode: "wrong_amount",
          },
        ),
        "23503",
        "LedgerTransaction_reverses_fkey",
      );
    });

    it("createdBy es nulo (job) o un usuario del MISMO tenant (FK compuesta)", async () => {
      const userA = (
        await migrator.query<{ id: string }>(
          `INSERT INTO "User" ("tenantId","role","email","emailNorm","name","passwordHash")
           VALUES ($1,'owner','ledger-a@example.com','ledger-a@example.com','Titular de prueba','hash-de-prueba') RETURNING "id"`,
          [tenantA],
        )
      ).rows[0]!.id;
      const withCreator = (tenantId: string, w: World, createdBy: string) =>
        commitAs(tenantId, async (c) => {
          const id = randomUUID();
          await c.query(
            `INSERT INTO "LedgerTransaction" ("id","tenantId","kind","occurredOn","sourceType","sourceId","idempotencyKey","createdBy")
             VALUES ($1,$2,'lease_payment','2026-11-20','lease_payment',$3,$4,$5)`,
            [id, tenantId, randomUUID(), `by:${id}`, createdBy],
          );
          for (const [n, dir, acc] of [
            [1, "debit", w.cashAccountArs],
            [2, "credit", w.incomeArs],
          ] as const) {
            await c.query(
              `INSERT INTO "LedgerEntry" ("tenantId","transactionId","lineNo","accountId","direction","amount","currency")
               VALUES ($1,$2,$3,$4,$5,4,'ARS')`,
              [tenantId, id, n, acc, dir],
            );
          }
        });
      await expect(withCreator(tenantA, worldA, userA)).resolves.toBeUndefined();
      await expectFails(
        withCreator(tenantB, worldB, userA),
        "23503",
        "LedgerTransaction_createdBy_fkey",
      );
    });
  });

  describe("aislamiento por tenant a nivel de base (RLS)", () => {
    it("un tenant no ve filas de otro en ninguna tabla ni en la vista (SEC-10: sin contexto, ninguna fila)", async () => {
      const counts = async (tenantId: string | null): Promise<Record<string, number>> => {
        const out: Record<string, number> = {};
        for (const table of [...TABLES, "LedgerBalance"]) {
          out[table] = await inContext(app, tenantId ? { tenantId } : null, async (c) =>
            Number(
              (await c.query<{ n: string }>(`SELECT count(*) AS n FROM "${table}"`)).rows[0]!.n,
            ),
          );
        }
        return out;
      };
      const a = await counts(tenantA);
      for (const table of [
        ...TABLES.filter((t) => t !== "ManagementSettings" && t !== "ManagementSequence"),
        "LedgerBalance",
      ]) {
        expect(a[table], `${table} de A`).toBeGreaterThan(0);
      }
      const none = await counts(null);
      for (const [table, n] of Object.entries(none)) expect(n, `${table} sin contexto`).toBe(0);
      // Lo de A, visto desde B, es nada: B solo ve sus filas.
      await inContext(app, { tenantId: tenantB }, async (c) => {
        for (const table of ["LedgerAccount", "LedgerTransaction", "LedgerEntry", "CashAccount"]) {
          const { rows } = await c.query<{ n: string }>(
            `SELECT count(*) AS n FROM "${table}" WHERE "tenantId" = $1`,
            [tenantA],
          );
          expect(Number(rows[0]!.n), table).toBe(0);
        }
      });
    });

    it("superadmin y system no leen el libro ni la caja, ni siquiera con app.tenant_id fijado (D47.5, SEC-19)", async () => {
      for (const role of ["superadmin", "system"] as const) {
        for (const table of [...TABLES, "LedgerBalance"]) {
          const n = await inContext(app, { role, tenantId: tenantA }, async (c) =>
            Number(
              (await c.query<{ n: string }>(`SELECT count(*) AS n FROM "${table}"`)).rows[0]!.n,
            ),
          );
          expect(n, `${role} lee ${table}`).toBe(0);
        }
        await expectSqlState(
          inContext(app, { role, tenantId: tenantA }, (c) =>
            c.query(
              `INSERT INTO "CashAccount" ("tenantId","name","kind","custody","currency") VALUES ($1,'x','cash','own','ARS')`,
              [tenantA],
            ),
          ),
          "42501",
        );
      }
    });

    it("insertar con el tenantId de otro tenant falla por RLS (WITH CHECK, 42501)", async () => {
      await expectSqlState(
        inContext(app, { tenantId: tenantA }, (c) =>
          c.query(
            `INSERT INTO "CashAccount" ("tenantId","name","kind","custody","currency") VALUES ($1,'Ajena','cash','own','ARS')`,
            [tenantB],
          ),
        ),
        "42501",
      );
      await expectSqlState(
        inContext(app, { tenantId: tenantA }, (c) =>
          c.query(
            `INSERT INTO "LedgerTransaction" ("tenantId","kind","occurredOn","sourceType","sourceId","idempotencyKey")
             VALUES ($1,'lease_payment','2026-11-20','lease_payment',$2,'ajena')`,
            [tenantB, randomUUID()],
          ),
        ),
        "42501",
      );
    });

    it("una FK compuesta frena a un movimiento de B contra una cuenta de A aunque RLS no estuviera (migrator, BYPASSRLS)", async () => {
      await expectFails(
        migrator.query(
          `WITH t AS (
             INSERT INTO "LedgerTransaction" ("tenantId","kind","occurredOn","sourceType","sourceId","idempotencyKey")
             VALUES ($1,'lease_payment','2026-11-20','lease_payment',$2,$3) RETURNING "id")
           INSERT INTO "LedgerEntry" ("tenantId","transactionId","lineNo","accountId","direction","amount","currency")
           SELECT $1, t."id", 1, $4, 'debit', 5, 'ARS' FROM t`,
          [tenantB, randomUUID(), `fk:${randomUUID()}`, worldA.cashAccountArs],
        ),
        "23503",
        "LedgerEntry_account_fkey",
      );
    });
  });

  describe("ManagementSettings y ManagementSequence", () => {
    it("ManagementSettings: una fila por tenant con los valores por defecto del diseno y rangos validados", async () => {
      await commitAs(tenantA, (c) =>
        c.query(
          `INSERT INTO "ManagementSettings" ("tenantId") VALUES ($1) ON CONFLICT DO NOTHING`,
          [tenantA],
        ),
      );
      await commitAs(tenantA, (c) =>
        c.query(
          `INSERT INTO "ManagementSettings" ("tenantId") VALUES ($1) ON CONFLICT DO NOTHING`,
          [tenantA],
        ),
      );
      const { rows } = await migrator.query(
        `SELECT "receiptPointOfSale","agentsCanCollect","unsettledOwnerAlertDays","contractEndAlertDays","adjustmentLeadDays","alertDigestEnabled","alertsLastRunOn","adjustmentsLastRunOn"
           FROM "ManagementSettings" WHERE "tenantId" = $1`,
        [tenantA],
      );
      expect(rows).toEqual([
        {
          receiptPointOfSale: 1,
          agentsCanCollect: false,
          unsettledOwnerAlertDays: 40,
          contractEndAlertDays: 90,
          adjustmentLeadDays: 30,
          alertDigestEnabled: true,
          alertsLastRunOn: null,
          adjustmentsLastRunOn: null,
        },
      ]);
      const set = (column: string, value: number) =>
        commitAs(tenantA, (c) =>
          c.query(`UPDATE "ManagementSettings" SET "${column}" = $1 WHERE "tenantId" = $2`, [
            value,
            tenantA,
          ]),
        );
      await expectFails(set("receiptPointOfSale", 0), "23514");
      await expectFails(set("receiptPointOfSale", 10_000), "23514");
      await expectFails(set("unsettledOwnerAlertDays", 366), "23514");
      await expectFails(set("contractEndAlertDays", 0), "23514");
      await expectFails(set("adjustmentLeadDays", 91), "23514");
      await expect(set("adjustmentLeadDays", 90)).resolves.toBeDefined();
      await expect(set("receiptPointOfSale", 9999)).resolves.toBeDefined();
    });

    it("ManagementSequence: el contador se incrementa dentro de la transaccion y un ROLLBACK no consume el numero", async () => {
      const next = (c: Client, name = "receipt") =>
        c
          .query<{ lastValue: number }>(
            `INSERT INTO "ManagementSequence" ("tenantId","name","lastValue") VALUES ($1,$2,1)
             ON CONFLICT ("tenantId","name") DO UPDATE SET "lastValue" = "ManagementSequence"."lastValue" + 1
             RETURNING "lastValue"`,
            [tenantA, name],
          )
          .then((r) => r.rows[0]!.lastValue);
      expect(await commitAs(tenantA, (c) => next(c))).toBe(1);
      expect(await commitAs(tenantA, (c) => next(c))).toBe(2);
      // Una transaccion que usa el numero y falla despues: el numero no se consume (sin saltos).
      await expect(
        commitAs(tenantA, async (c) => {
          expect(await next(c)).toBe(3);
          throw new Error("falla despues de numerar");
        }),
      ).rejects.toThrow("falla despues de numerar");
      expect(await commitAs(tenantA, (c) => next(c))).toBe(3);
      // Cada nombre y cada tenant llevan su propio contador.
      expect(await commitAs(tenantA, (c) => next(c, "settlement"))).toBe(1);
      const other = await commitAs(tenantB, (c) =>
        c
          .query<{ lastValue: number }>(
            `INSERT INTO "ManagementSequence" ("tenantId","name","lastValue") VALUES ($1,'receipt',1)
             ON CONFLICT ("tenantId","name") DO UPDATE SET "lastValue" = "ManagementSequence"."lastValue" + 1 RETURNING "lastValue"`,
            [tenantB],
          )
          .then((r) => r.rows[0]!.lastValue),
      );
      expect(other).toBe(1);
    });

    it("ManagementSequence: solo receipt, settlement y contract; sin negativos ni mas que un int; sin DELETE", async () => {
      const insert = (name: string, value: number | string) =>
        commitAs(tenantB, (c) =>
          c.query(
            `INSERT INTO "ManagementSequence" ("tenantId","name","lastValue") VALUES ($1,$2,$3)`,
            [tenantB, name, value],
          ),
        );
      await expectFails(insert("invoice", 1), "23514", "ManagementSequence_name_check");
      await expectFails(insert("contract", -1), "23514", "ManagementSequence_lastValue_check");
      await expectFails(insert("contract", "2147483648"), "22003");
      // La numeracion arranca en 1 (`management_sequence_guard`): ni siquiera el tope del `integer` se inserta de entrada.
      await expectFails(
        insert("contract", 2_147_483_647),
        "23514",
        "ManagementSequence_start_check",
      );
      // El CHECK admite el maximo: se llega a el (el dueño puede arreglar datos) y el siguiente numero desborda.
      await expect(insert("contract", 1)).resolves.toBeDefined();
      await migrator.query(
        `UPDATE "ManagementSequence" SET "lastValue" = 2147483647 WHERE "tenantId" = $1 AND "name" = 'contract'`,
        [tenantB],
      );
      await expectFails(
        commitAs(tenantB, (c) =>
          c.query(
            `UPDATE "ManagementSequence" SET "lastValue" = "lastValue" + 1 WHERE "tenantId" = $1 AND "name" = 'contract'`,
            [tenantB],
          ),
        ),
        "22003",
      );
      await expectSqlState(
        inContext(app, { tenantId: tenantB }, (c) =>
          c.query(`DELETE FROM "ManagementSequence" WHERE "tenantId" = $1`, [tenantB]),
        ),
        "42501",
      );
    });
  });

  describe("reversa exacta (INV-03, capa 5: ledger_reversal_check)", () => {
    const REVERSAL_ENTRIES = "LedgerTransaction_reversal_entries_check";
    const invert = (entries: readonly EntryInput[]): EntryInput[] =>
      entries.map((e) => ({ ...e, direction: e.direction === "debit" ? "credit" : "debit" }));

    /** Una original de 80 en pesos con su origen, lista para revertir. */
    async function original(entries: readonly EntryInput[] = balancedArs(worldA, 80)) {
      const sourceId = randomUUID();
      const id = await post(worldA, entries, { sourceId });
      return { id, sourceId, entries };
    }
    const reverse = (
      o: { id: string; sourceId: string },
      entries: readonly EntryInput[],
      extra: { sourceId?: string; occurredOn?: string } = {},
    ): Promise<string> =>
      post(worldA, entries, {
        kind: "reversal",
        reverses: o.id,
        reasonCode: "wrong_amount",
        sourceId: o.sourceId,
        ...extra,
      });

    it("la reversa exacta (cada movimiento con el lado invertido, en cualquier orden) se confirma", async () => {
      const o = await original();
      await expect(reverse(o, invert(o.entries).reverse())).resolves.toBeTruthy();
    });

    it("la comparacion es de multiconjunto: lineas repetidas cuentan una por una", async () => {
      const lines: EntryInput[] = [
        { account: worldA.cashAccountArs, direction: "debit", amount: 30 },
        { account: worldA.cashAccountArs, direction: "debit", amount: 30 },
        { account: worldA.incomeArs, direction: "credit", amount: 60 },
      ];
      const o = await original(lines);
      // Las dos lineas de 30 juntas en una de 60 balancean, pero NO son las mismas lineas.
      await expectFails(
        reverse(o, [
          { account: worldA.cashAccountArs, direction: "credit", amount: 60 },
          { account: worldA.incomeArs, direction: "debit", amount: 60 },
        ]),
        "23514",
        REVERSAL_ENTRIES,
      );
      await expect(reverse(o, invert(lines))).resolves.toBeTruthy();
    });

    it("una reversa parcial (menos de lo que tenia la original) falla al COMMIT", async () => {
      const o = await original();
      await expectFails(
        reverse(o, [
          { account: worldA.cashAccountArs, direction: "credit", amount: 40 },
          { account: worldA.incomeArs, direction: "debit", amount: 40 },
        ]),
        "23514",
        REVERSAL_ENTRIES,
      );
    });

    it("una reversa con MAS movimientos que la original falla", async () => {
      const o = await original();
      await expectFails(
        reverse(o, [
          ...invert(o.entries),
          { account: worldA.cashAccountArs, direction: "credit", amount: 5 },
          { account: worldA.incomeArs, direction: "debit", amount: 5 },
        ]),
        "23514",
        REVERSAL_ENTRIES,
      );
    });

    it("una reversa con otra cuenta falla aunque balancee y tenga los mismos montos", async () => {
      const o = await original();
      const otherCash = await commitAs(tenantA, async (c) => {
        const cash = (
          await c.query<{ id: string }>(
            `INSERT INTO "CashAccount" ("tenantId","name","kind","custody","currency")
             VALUES ($1,'Caja otra reversa','cash','third_party','ARS') RETURNING "id"`,
            [tenantA],
          )
        ).rows[0]!.id;
        return (
          await c.query<{ id: string }>(
            `INSERT INTO "LedgerAccount" ("tenantId","code","type","normalBalance","currency","cashAccountId")
             VALUES ($1,'1.1','asset','debit','ARS',$2) RETURNING "id"`,
            [tenantA, cash],
          )
        ).rows[0]!.id;
      });
      await expectFails(
        reverse(o, [
          { account: otherCash, direction: "credit", amount: 80 },
          { account: worldA.incomeArs, direction: "debit", amount: 80 },
        ]),
        "23514",
        REVERSAL_ENTRIES,
      );
    });

    it("una reversa con otro monto falla, y una con los mismos lados (sin invertir) tambien", async () => {
      const o = await original();
      await expectFails(
        reverse(o, [
          { account: worldA.cashAccountArs, direction: "credit", amount: 79 },
          { account: worldA.incomeArs, direction: "debit", amount: 79 },
        ]),
        "23514",
        REVERSAL_ENTRIES,
      );
      await expectFails(reverse(o, o.entries), "23514", REVERSAL_ENTRIES);
    });

    it("una reversa con otro sourceId falla (mismo origen que la original)", async () => {
      const o = await original();
      await expectFails(
        reverse(o, invert(o.entries), { sourceId: randomUUID() }),
        "23514",
        "LedgerTransaction_reversal_source_check",
      );
    });

    it("una reversa que apunta a si misma falla", async () => {
      const id = randomUUID();
      await expectFails(
        commitAs(tenantA, async (c) => {
          await c.query(
            `INSERT INTO "LedgerTransaction"
               ("id","tenantId","kind","occurredOn","sourceType","sourceId","idempotencyKey","reversesTransactionId","reasonCode")
             VALUES ($1,$2,'reversal','2026-11-20','lease_payment',$3,$4,$1,'duplicate')`,
            [id, tenantA, randomUUID(), `self:${id}`],
          );
          let lineNo = 0;
          for (const e of balancedArs(worldA, 10)) {
            lineNo += 1;
            await c.query(
              `INSERT INTO "LedgerEntry" ("tenantId","transactionId","lineNo","accountId","direction","amount","currency")
               VALUES ($1,$2,$3,$4,$5,$6,'ARS')`,
              [tenantA, id, lineNo, e.account, e.direction, e.amount],
            );
          }
        }),
        "23514",
        "LedgerTransaction_reversal_self_check",
      );
    });

    it("la fecha de la reversa no es anterior a la de la original (el mismo dia y despues, si)", async () => {
      const o = await original(); // occurredOn 2026-11-20
      await expectFails(
        reverse(o, invert(o.entries), { occurredOn: "2026-11-19" }),
        "23514",
        "LedgerTransaction_reversal_date_check",
      );
      const same = await original();
      await expect(
        reverse(same, invert(same.entries), { occurredOn: "2026-11-20" }),
      ).resolves.toBeTruthy();
      const later = await original();
      await expect(
        reverse(later, invert(later.entries), { occurredOn: "2026-11-25" }),
      ).resolves.toBeTruthy();
    });

    it("la reversa de la transaccion de otro tenant sigue frenada por la FK compuesta (antes del COMMIT)", async () => {
      const o = await original();
      await expectFails(
        post(worldB, invert(balancedArs(worldB, 80)), {
          kind: "reversal",
          reverses: o.id,
          reasonCode: "wrong_amount",
          sourceId: o.sourceId,
        }),
        "23503",
        "LedgerTransaction_reverses_fkey",
      );
    });
  });

  describe("los disparadores no se esquivan (ENABLE ALWAYS, SEC-37)", () => {
    const TRIGGERS: Record<string, string[]> = {
      CashAccount: ["CashAccount_guard"],
      LedgerAccount: ["LedgerAccount_guard"],
      LedgerEntry: ["LedgerEntry_append_only", "LedgerEntry_no_truncate", "LedgerEntry_seal"],
      LedgerTransaction: [
        "LedgerTransaction_append_only",
        "LedgerTransaction_balance",
        "LedgerTransaction_before_insert",
        "LedgerTransaction_no_truncate",
        "LedgerTransaction_reversal",
      ],
      ManagementSequence: ["ManagementSequence_guard"],
    };

    it("todo disparador del libro, la caja y la numeracion esta en ENABLE ALWAYS ('A')", async () => {
      const { rows } = await migrator.query<{ relname: string; tgname: string; tgenabled: string }>(
        `SELECT c.relname, t.tgname, t.tgenabled FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
          WHERE NOT t.tgisinternal AND c.relname = ANY($1) ORDER BY c.relname, t.tgname`,
        [[...TABLES]],
      );
      const found: Record<string, string[]> = {};
      for (const row of rows) (found[row.relname] ??= []).push(row.tgname);
      expect(found).toEqual(TRIGGERS);
      for (const row of rows) expect(row.tgenabled, row.tgname).toBe("A");
    });

    it("el rol app no puede apagar disparadores (ALTER TABLE ... DISABLE TRIGGER, 42501)", async () => {
      for (const sql of [
        `ALTER TABLE "LedgerEntry" DISABLE TRIGGER ALL`,
        `ALTER TABLE "LedgerEntry" DISABLE TRIGGER "LedgerEntry_append_only"`,
        `ALTER TABLE "LedgerTransaction" DISABLE TRIGGER "LedgerTransaction_balance"`,
        `ALTER TABLE "LedgerTransaction" DISABLE TRIGGER "LedgerTransaction_reversal"`,
        `ALTER TABLE "LedgerTransaction" ENABLE REPLICA TRIGGER "LedgerTransaction_balance"`,
        `ALTER TABLE "ManagementSequence" DISABLE TRIGGER "ManagementSequence_guard"`,
        `ALTER TABLE "LedgerAccount" DISABLE TRIGGER USER`,
      ]) {
        await expectFails(
          commitAs(tenantA, (c) => c.query(sql)),
          "42501",
        );
      }
    });

    it("el rol app no puede fijar session_replication_role = replica (42501)", async () => {
      await expectFails(
        commitAs(tenantA, (c) => c.query(`SET LOCAL session_replication_role = replica`)),
        "42501",
      );
      await expectFails(app.query(`SET session_replication_role = replica`), "42501");
    });

    it("aun en modo replica los disparadores disparan (si el rol de pruebas puede fijarlo)", async () => {
      const role = await migrator.query<{ super: boolean }>(
        `SELECT rolsuper AS super FROM pg_roles WHERE rolname = current_user`,
      );
      if (!role.rows[0]!.super) return; // sin superusuario ni siquiera se puede entrar en modo replica
      await migrator.query("BEGIN");
      try {
        await migrator.query(`SET LOCAL session_replication_role = replica`);
        await expectFails(
          migrator.query(`UPDATE "LedgerEntry" SET "amount" = "amount" WHERE "tenantId" = $1`, [
            tenantA,
          ]),
          "23001",
        );
      } finally {
        await migrator.query("ROLLBACK");
      }
    });

    it("SET CONSTRAINTS ALL DEFERRED / IMMEDIATE no deja pasar un asiento desbalanceado", async () => {
      const unbalanced: EntryInput[] = [
        { account: worldA.cashAccountArs, direction: "debit", amount: 100 },
        { account: worldA.incomeArs, direction: "credit", amount: 90 },
      ];
      for (const mode of ["DEFERRED", "IMMEDIATE"]) {
        await expectFails(
          commitAs(tenantA, async (c) => {
            await c.query(`SET CONSTRAINTS ALL ${mode}`);
            await insertTransaction(c, tenantA, unbalanced);
          }),
          "23514",
          "LedgerTransaction_balance_check",
        );
      }
    });

    it("SET CONSTRAINTS ALL DEFERRED tampoco salva a una reversa que no invierte a su original", async () => {
      const sourceId = randomUUID();
      const originalId = await post(worldA, balancedArs(worldA, 50), { sourceId });
      await expectFails(
        commitAs(tenantA, async (c) => {
          await c.query(`SET CONSTRAINTS ALL DEFERRED`);
          await insertTransaction(c, tenantA, balancedArs(worldA, 50), {
            kind: "reversal",
            reverses: originalId,
            reasonCode: "duplicate",
            sourceId,
          });
        }),
        "23514",
        "LedgerTransaction_reversal_entries_check",
      );
    });
  });

  describe("ManagementSequence avanza de a uno (management_sequence_guard)", () => {
    const sequence = (sql: string, params: unknown[] = []) =>
      commitAs(tenantB, (c) => c.query(sql, [tenantB, ...params]));
    const row = async (): Promise<number | null> =>
      (
        await migrator.query<{ lastValue: number }>(
          `SELECT "lastValue" FROM "ManagementSequence" WHERE "tenantId" = $1 AND "name" = 'settlement'`,
          [tenantB],
        )
      ).rows[0]?.lastValue ?? null;
    const INSERT = `INSERT INTO "ManagementSequence" ("tenantId","name","lastValue") VALUES ($1,'settlement',`;
    const PLUS_ONE = `UPDATE "ManagementSequence" SET "lastValue" = "lastValue" + 1 WHERE "tenantId" = $1 AND "name" = 'settlement'`;

    it("arranca en 1; un UPDATE que retrocede, repite o saltea falla; +1 pasa", async () => {
      await expectFails(sequence(`${INSERT}5)`), "23514", "ManagementSequence_start_check");
      await expectFails(sequence(`${INSERT}0)`), "23514", "ManagementSequence_start_check");
      expect(await row()).toBeNull();
      await sequence(`${INSERT}1)`);
      await sequence(PLUS_ONE);
      await sequence(PLUS_ONE);
      expect(await row()).toBe(3);
      for (const value of [1, 2, 3, 5, 100]) {
        await expectFails(
          sequence(
            `UPDATE "ManagementSequence" SET "lastValue" = $2 WHERE "tenantId" = $1 AND "name" = 'settlement'`,
            [value],
          ),
          "23514",
          "ManagementSequence_step_check",
        );
      }
      expect(await row()).toBe(3);
    });

    it("el UPSERT de nextNumber (INSERT 1 ... ON CONFLICT +1) sigue funcionando", async () => {
      const next = () =>
        commitAs(tenantB, (c) =>
          c
            .query<{ lastValue: number }>(
              `${INSERT}1)
               ON CONFLICT ("tenantId","name") DO UPDATE SET "lastValue" = "ManagementSequence"."lastValue" + 1
               RETURNING "lastValue"`,
              [tenantB],
            )
            .then((r) => r.rows[0]!.lastValue),
        );
      expect(await next()).toBe(4);
      expect(await next()).toBe(5);
    });
  });

  describe("modelos de Sequelize y guard del ORM", () => {
    it("el guard lanza si la consulta no lleva tenantId, en cada modelo del libro y de la caja", async () => {
      await withTenantContext(appSequelize, tenantA, async () => {
        for (const model of <ModelStatic<Model>[]>[
          LedgerAccountModel,
          LedgerTransactionModel,
          LedgerEntryModel,
          CashAccountModel,
          ManagementSettingsModel,
          ManagementSequenceModel,
        ]) {
          await expect(model.findAll({}), model.tableName).rejects.toBeInstanceOf(TenantGuardError);
          await expect(
            model.findAll({ where: { tenantId: tenantB } }),
            model.tableName,
          ).rejects.toBeInstanceOf(TenantGuardError);
        }
        await expect(
          LedgerTransactionModel.create({
            tenantId: tenantB,
            kind: "lease_payment",
            occurredOn: "2026-11-20",
            sourceType: "lease_payment",
            sourceId: randomUUID(),
            idempotencyKey: `guard:${randomUUID()}`,
          }),
        ).rejects.toBeInstanceOf(TenantGuardError);
      });
    });

    it("crean y leen un asiento con montos bigint: el monto vuelve como bigint y el trigger completa occurredOn", async () => {
      const amount = 9_000_000_000_000_000n; // el tope: mas que un int4 y en el limite de un entero seguro de JS
      const key = `model:${randomUUID()}`;
      await withTenantContext(appSequelize, tenantA, async () => {
        const tx = await LedgerTransactionModel.create({
          tenantId: tenantA,
          kind: "opening_balance",
          occurredOn: "2026-11-01",
          sourceType: "import_job",
          sourceId: randomUUID(),
          idempotencyKey: key,
        });
        await LedgerEntryModel.create({
          tenantId: tenantA,
          transactionId: tx.id,
          lineNo: 1,
          accountId: worldA.cashAccountArs,
          direction: "debit",
          amount,
          currency: "ARS",
        });
        await LedgerEntryModel.create({
          tenantId: tenantA,
          transactionId: tx.id,
          lineNo: 2,
          accountId: worldA.incomeArs,
          direction: "credit",
          amount,
          currency: "ARS",
        });
      });
      const entries = await withTenantContext(appSequelize, tenantA, async () => {
        const tx = await LedgerTransactionModel.findOne({
          where: { tenantId: tenantA, idempotencyKey: key },
        });
        return LedgerEntryModel.findAll({
          where: { tenantId: tenantA, transactionId: tx!.id },
          order: [["lineNo", "ASC"]],
        });
      });
      expect(entries.map((e) => e.amount)).toEqual([amount, amount]);
      expect(entries.map((e) => e.occurredOn)).toEqual(["2026-11-01", "2026-11-01"]);
    });

    it("un asiento desbalanceado creado con los modelos no se puede confirmar", async () => {
      await expect(
        withTenantContext(appSequelize, tenantA, async () => {
          const tx = await LedgerTransactionModel.create({
            tenantId: tenantA,
            kind: "lease_payment",
            occurredOn: "2026-11-20",
            sourceType: "lease_payment",
            sourceId: randomUUID(),
            idempotencyKey: `model-bad:${randomUUID()}`,
          });
          await LedgerEntryModel.create({
            tenantId: tenantA,
            transactionId: tx.id,
            lineNo: 1,
            accountId: worldA.cashAccountArs,
            direction: "debit",
            amount: 10n,
            currency: "ARS",
          });
          await LedgerEntryModel.create({
            tenantId: tenantA,
            transactionId: tx.id,
            lineNo: 2,
            accountId: worldA.incomeArs,
            direction: "credit",
            amount: 9n,
            currency: "ARS",
          });
        }),
      ).rejects.toThrow(/balancea/);
    });

    it("ManagementSettings y ManagementSequence se leen por su PK compuesta con tenantId", async () => {
      const settings = await withTenantContext(appSequelize, tenantA, () =>
        ManagementSettingsModel.findOne({ where: { tenantId: tenantA } }),
      );
      expect(settings?.receiptPointOfSale).toBe(9999);
      const sequence = await withTenantContext(appSequelize, tenantA, () =>
        ManagementSequenceModel.findOne({ where: { tenantId: tenantA, name: "receipt" } }),
      );
      expect(sequence?.lastValue).toBe(3);
    });
  });

  describe("down / up", () => {
    it("down quita tablas, vista y funciones aun con datos; up los restaura (la 062 y anteriores quedan intactas)", async () => {
      const api = createMigrator(sequelize);
      const toRevert = revertedDownTo(NAME);
      // Revertir la 063 revierte antes las migraciones que dependen de ella (la 064 agrega FK a LedgerAccount): termina en la 063.
      expect(toRevert.at(-1)).toBe(NAME);
      const reverted = await api.down({ step: toRevert.length });
      expect(reverted.map((m) => m.name)).toEqual(toRevert);
      expect(
        await scalar<number>(`SELECT count(*)::int AS v FROM pg_class WHERE relname = ANY($1)`, [
          [...TABLES, "LedgerBalance"],
        ]),
      ).toBe(0);
      expect(
        await scalar<number>(`SELECT count(*)::int AS v FROM pg_proc WHERE proname = ANY($1)`, [
          FUNCTIONS,
        ]),
      ).toBe(0);
      expect(await scalar<number>(`SELECT count(*)::int AS v FROM pg_proc WHERE prosecdef`)).toBe(
        5,
      );
      expect(
        await scalar<number>(`SELECT count(*)::int AS v FROM "Tenant"`),
      ).toBeGreaterThanOrEqual(2);

      const applied = await api.up();
      expect(applied.map((m) => m.name)).toEqual(migrationsFrom(NAME));
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM pg_class WHERE relname = ANY($1) AND relkind = 'r'`,
          [[...TABLES]],
        ),
      ).toBe(TABLES.length);
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM pg_class WHERE relname = 'LedgerBalance' AND relkind = 'v'`,
        ),
      ).toBe(1);
      // Restaurada, la restriccion de balance sigue activa.
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM pg_trigger WHERE tgname = 'LedgerTransaction_balance' AND tgdeferrable AND tginitdeferred`,
        ),
      ).toBe(1);
    });
  });
});
