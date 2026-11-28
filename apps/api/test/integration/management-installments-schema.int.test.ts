import { randomUUID } from "node:crypto";
import {
  ADJUSTMENT_STATUS_TRANSITIONS,
  ADJUSTMENT_STATUSES,
  ALERT_DATA_SCHEMAS,
  ALERT_TYPES,
  INDEX_VALUE_E6_MAX,
  MAX_INSTALLMENT_LINES,
  type AdjustmentStatus,
} from "@smartprop/shared";
import type { Client } from "pg";
import type { Sequelize } from "sequelize";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMigrator } from "../../src/db/migrator.js";
import {
  AlertModel,
  IndexValueModel,
  InstallmentLineModel,
  InstallmentModel,
  RentAdjustmentModel,
  initModels,
} from "../../src/db/models/index.js";
import { TenantGuardError } from "../../src/db/tenant-guard.js";
import { MODEL_REGISTRY, type ModelRegistration } from "../../src/db/tenant-models.js";
import {
  withSuperadminContext,
  withSystemContext,
  withTenantContext,
} from "../../src/shared/tenancy/index.js";
import { inContext } from "../../test-utils/db-context.js";
import { seedDraftContract, seedPerson } from "../../test-utils/management-fixtures.js";
import { connectSequelize, migrationsFrom, revertedDownTo } from "../../test-utils/migrations.js";
import { startPostgres, type TestPostgres } from "../../test-utils/postgres.js";

const NAME = "065-management-installments-indexes";
const TENANT_TABLES = ["Alert", "Installment", "InstallmentLine", "RentAdjustment"] as const;
const FUNCTIONS = [
  "alert_guard",
  "index_value_guard",
  "installment_complete_check",
  "installment_guard",
  "installment_line_amount_check",
  "installment_line_guard",
  "rent_adjustment_guard",
];
const REGISTRY = MODEL_REGISTRY as Record<string, ModelRegistration>;

interface PgError {
  code?: string;
  constraint?: string;
  message?: string;
}

/** Periodo (día 1) a `n` meses de 2040-01: sin choques con otros datos de la prueba. */
const period = (n: number): string => {
  const index = 2040 * 12 + n;
  return `${String(Math.floor(index / 12))}-${String((index % 12) + 1).padStart(2, "0")}-01`;
};
const dueOf = (n: number): string => `${period(n).slice(0, 8)}10`;

/** Muestra válida de `Alert.data` de cada tipo (las claves salen de los schemas estrictos de `packages/shared`). */
const ALERT_SAMPLES: Record<string, Record<string, unknown>> = {
  overdue: { daysOverdue: 3, amount: 1000, currency: "ARS" },
  adjustment_pending_index: { effectivePeriod: "2040-06-01", daysToPeriod: -3 },
  adjustment_proposed: { effectivePeriod: "2040-06-01", daysToPeriod: 12, daysProposed: 2 },
  contract_ending: { endDate: "2041-01-01", daysToEnd: 20 },
  owner_unsettled: { daysUnsettled: 40, amount: 5000, currency: "USD" },
  installment_draft: { periodMonth: "2040-06-01", reviewReason: "variable_amount" },
  coverage_deficit: { deficitAmount: 900, currency: "ARS" },
};

/**
 * Migracion 065 (D47, D48, GM3-02): `IndexValue` (global, receta RLS `index`), `RentAdjustment`, `Installment`, `InstallmentLine` y
 * `Alert`, contra un Postgres real con RLS. Cubre SEC-20 (esquema, RLS, privilegios, guard y registro de las tablas de tenant), SEC-21
 * (FK compuestas), SEC-33 (quien escribe los indices), INV-10 (estado de la cuota derivado de lo cobrado) y las reglas D48 O-31 a O-37
 * que vive en la base: O-36 (una linea sin monto solo en un borrador) y O-37 (el total de un borrador puede ser negativo, uno emitido
 * vale al menos 1). Los modulos `installments`, `rent-adjustments` y `management-alerts` (GM3-04 a GM3-06) y la suite de aislamiento
 * del hito lo repiten sobre los servicios y los endpoints.
 */
describe("migracion 065 · cuotas, ajustes, indices y alertas de la gestion (Postgres real)", () => {
  let pg: TestPostgres;
  let migrator: Client;
  let app: Client;
  let sequelize: Sequelize;
  let appSequelize: Sequelize;

  interface World {
    tenantId: string;
    userId: string;
    ownerId: string;
    lesseeId: string;
    contractId: string;
    cashLedgerAccountId: string;
    incomeLedgerAccountId: string;
    templateId: string;
  }
  let a: World;
  let b: World;
  let superadminId: string;
  let otherSuperadminId: string;

  const scalar = async <T>(sql: string, params: unknown[] = []): Promise<T> =>
    (await migrator.query<{ v: T }>(sql, params)).rows[0]!.v;

  interface Ctx {
    tenantId?: string;
    role?: "system" | "superadmin";
    userId?: string;
  }

  /** Transaccion real de `app` con el contexto dado (`set_config(..., true)`): `fn` y COMMIT; un fallo hace ROLLBACK y se relanza. */
  async function commit<T>(ctx: Ctx, fn: (client: Client) => Promise<T>): Promise<T> {
    await app.query("BEGIN");
    try {
      await app.query(
        `SELECT set_config('app.tenant_id', $1, true), set_config('app.role', $2, true),
                set_config('app.user_id', $3, true)`,
        [ctx.tenantId ?? "", ctx.role ?? "", ctx.userId ?? ""],
      );
      const result = await fn(app);
      await app.query("COMMIT");
      return result;
    } catch (error) {
      await app.query("ROLLBACK").catch(() => undefined);
      throw error;
    }
  }

  const commitAs = <T>(tenantId: string, fn: (client: Client) => Promise<T>): Promise<T> =>
    commit({ tenantId }, fn);

  /** Transaccion del `migrator` (dueño con BYPASSRLS): siembra. */
  async function commitMigrator<T>(fn: (client: Client) => Promise<T>): Promise<T> {
    await migrator.query("BEGIN");
    try {
      const result = await fn(migrator);
      await migrator.query("COMMIT");
      return result;
    } catch (error) {
      await migrator.query("ROLLBACK").catch(() => undefined);
      throw error;
    }
  }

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
    expect(error, `se esperaba el error ${code} ${constraint ?? ""}`).not.toBeNull();
    expect(error?.code, error?.message).toBe(code);
    if (constraint) expect(error?.constraint, error?.message).toBe(constraint);
  }

  async function insertRow(
    client: Client,
    table: string,
    values: Record<string, unknown>,
  ): Promise<string> {
    const columns = Object.keys(values);
    const placeholders = columns.map((_, index) => `$${String(index + 1)}`);
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO "${table}" (${columns.map((c) => `"${c}"`).join(",")})
       VALUES (${placeholders.join(",")}) RETURNING "id"`,
      columns.map((column) => values[column]),
    );
    return rows[0]!.id;
  }

  /** Asiento balanceado de un tenant (para las FK `issueTransactionId` y `voidTransactionId`). */
  async function ledgerTx(w: World): Promise<string> {
    return commitMigrator(async (c) => {
      const txId = await insertRow(c, "LedgerTransaction", {
        tenantId: w.tenantId,
        kind: "opening_balance",
        occurredOn: "2040-01-01",
        sourceType: "import_job",
        sourceId: randomUUID(),
        idempotencyKey: `m065:${randomUUID()}`,
      });
      await c.query(
        `INSERT INTO "LedgerEntry" ("tenantId","transactionId","lineNo","accountId","direction","amount","currency")
         VALUES ($1,$2,1,$3,'debit',100,'ARS'), ($1,$2,2,$4,'credit',100,'ARS')`,
        [w.tenantId, txId, w.cashLedgerAccountId, w.incomeLedgerAccountId],
      );
      return txId;
    });
  }

  /** Un contrato en borrador propio (cada prueba usa el suyo: los ajustes y las cuotas son unicos por contrato y periodo). */
  const freshContract = (w: World): Promise<string> => seedDraftContract(migrator, w.tenantId);

  const adjustmentValues = (
    w: World,
    contractId: string,
    n: number,
    extra: Record<string, unknown> = {},
  ): Record<string, unknown> => ({
    tenantId: w.tenantId,
    contractId,
    effectivePeriod: period(n),
    status: "proposed",
    source: "index",
    previousAmount: 100_000,
    newAmount: 106_118,
    startIndexDate: "2039-10-01",
    startIndexE6: 100_000_000,
    endIndexDate: "2040-01-01",
    endIndexE6: 106_118_000,
    ...extra,
  });

  const installmentValues = (
    w: World,
    contractId: string,
    n: number,
    extra: Record<string, unknown> = {},
  ): Record<string, unknown> => ({
    tenantId: w.tenantId,
    contractId,
    periodMonth: period(n),
    dueDate: dueOf(n),
    ...extra,
  });

  const lineValues = (
    w: World,
    installmentId: string,
    position: number,
    extra: Record<string, unknown> = {},
  ): Record<string, unknown> => ({
    tenantId: w.tenantId,
    installmentId,
    position,
    kind: "rent",
    description: "Alquiler",
    amount: 100_000,
    ...extra,
  });

  /** Borrador propio en un tenant, con `app`. */
  const draftInstallment = (
    w: World,
    contractId: string,
    n: number,
    extra: Record<string, unknown> = {},
  ): Promise<string> =>
    commitAs(w.tenantId, (c) =>
      insertRow(c, "Installment", installmentValues(w, contractId, n, extra)),
    );

  /** Pasa un borrador a emitido (el UPDATE del servicio): total, fecha, asiento e interes. */
  async function issueUpdate(
    c: Client,
    w: World,
    installmentId: string,
    total: number,
    txId: string,
  ): Promise<void> {
    await c.query(
      `UPDATE "Installment" SET "status" = 'issued', "totalAmount" = $3, "issuedAt" = now(), "issueTransactionId" = $4,
              "interestFromDate" = "dueDate" WHERE "id" = $1 AND "tenantId" = $2`,
      [installmentId, w.tenantId, total, txId],
    );
  }

  /** Flujo real del servicio con `app`: borrador, lineas y emision en UNA transaccion. */
  async function issuedInstallment(
    w: World,
    contractId: string,
    n: number,
    amounts: readonly number[] = [100_000],
  ): Promise<{ id: string; lineIds: string[]; txId: string; total: number }> {
    const txId = await ledgerTx(w);
    const total = amounts.reduce((sum, amount) => sum + amount, 0);
    return commitAs(w.tenantId, async (c) => {
      const id = await insertRow(c, "Installment", installmentValues(w, contractId, n));
      const lineIds: string[] = [];
      for (const [index, amount] of amounts.entries()) {
        lineIds.push(
          await insertRow(
            c,
            "InstallmentLine",
            lineValues(w, id, index + 1, {
              kind: amount < 0 ? "discount" : "rent",
              amount,
            }),
          ),
        );
      }
      await issueUpdate(c, w, id, total, txId);
      return { id, lineIds, txId, total };
    });
  }

  const alertValues = (w: World, extra: Record<string, unknown> = {}): Record<string, unknown> => {
    return {
      tenantId: w.tenantId,
      type: "overdue",
      severity: "warning",
      dedupeKey: `overdue:${randomUUID()}`,
      data: ALERT_SAMPLES.overdue,
      ...extra,
    };
  };

  async function seedWorld(slug: string): Promise<World> {
    const tenantId = (
      await migrator.query<{ id: string }>(
        `INSERT INTO "Tenant" ("slug","timezone") VALUES ($1,'America/Argentina/Cordoba') RETURNING "id"`,
        [slug],
      )
    ).rows[0]!.id;
    const w = { tenantId } as World;
    w.userId = await insertRow(migrator, "User", {
      tenantId,
      role: "owner",
      email: `${slug}@example.com`,
      emailNorm: `${slug}@example.com`,
      name: `Usuario ${slug}`,
      passwordHash: "hash-de-prueba",
    });
    w.ownerId = await seedPerson(migrator, tenantId, ["owner"]);
    w.lesseeId = await seedPerson(migrator, tenantId, ["lessee"]);
    w.contractId = await freshContract(w);
    const cash = await insertRow(migrator, "CashAccount", {
      tenantId,
      name: `Caja ${slug}`,
      kind: "cash",
      custody: "third_party",
      currency: "ARS",
    });
    w.cashLedgerAccountId = await insertRow(migrator, "LedgerAccount", {
      tenantId,
      code: "1.1",
      type: "asset",
      normalBalance: "debit",
      currency: "ARS",
      cashAccountId: cash,
    });
    w.incomeLedgerAccountId = await insertRow(migrator, "LedgerAccount", {
      tenantId,
      code: "4.1",
      type: "income",
      normalBalance: "credit",
      currency: "ARS",
    });
    w.templateId = await insertRow(migrator, "ContractLineTemplate", {
      tenantId,
      contractId: w.contractId,
      kind: "expenses",
      description: "Expensas",
      fromPeriod: "2040-01-01",
    });
    return w;
  }

  /** Una fila en cada tabla de tenant, para las pruebas de RLS: ajuste, cuota emitida con linea y alerta. */
  async function seedBaseline(w: World): Promise<void> {
    const contractId = await freshContract(w);
    await commitAs(w.tenantId, (c) =>
      insertRow(c, "RentAdjustment", adjustmentValues(w, contractId, 600)),
    );
    await issuedInstallment(w, contractId, 600);
    await commitAs(w.tenantId, (c) => insertRow(c, "Alert", alertValues(w, { contractId })));
  }

  beforeAll(async () => {
    pg = await startPostgres();
    migrator = await pg.connect("migrator");
    app = await pg.connect("app");
    sequelize = connectSequelize(pg.migratorUri);
    appSequelize = connectSequelize(pg.appUri);
    initModels(appSequelize);
    a = await seedWorld("m065a");
    b = await seedWorld("m065b");
    for (const [slug, key] of [
      ["root-m065", "superadminId"],
      ["root2-m065", "otherSuperadminId"],
    ] as const) {
      const id = await insertRow(migrator, "User", {
        tenantId: null,
        role: "superadmin",
        email: `${slug}@example.com`,
        emailNorm: `${slug}@example.com`,
        name: `Superadmin ${slug}`,
        passwordHash: "hash-de-prueba",
        totpSecretEnc: "enc:totp",
      });
      if (key === "superadminId") superadminId = id;
      else otherSuperadminId = id;
    }
    await seedBaseline(a);
    await seedBaseline(b);
  }, 240_000);

  afterAll(async () => {
    await appSequelize?.close();
    await sequelize?.close();
    await app?.end();
    await migrator?.end();
    await pg?.stop();
  });

  // ---------------------------------------------------------------------------------------------------------------------------
  describe("esquema, RLS y privilegios (SEC-20)", () => {
    it("las cuatro tablas de tenant tienen RLS ENABLE + FORCE y tenantId NOT NULL; IndexValue tiene RLS FORCE y no tiene tenantId", async () => {
      const { rows } = await migrator.query<{ relname: string; rls: boolean; force: boolean }>(
        `SELECT relname, relrowsecurity AS rls, relforcerowsecurity AS force FROM pg_class
          WHERE relname = ANY($1) AND relkind = 'r' ORDER BY relname`,
        [[...TENANT_TABLES, "IndexValue"]],
      );
      expect(rows.map((r) => [r.relname, r.rls, r.force])).toEqual(
        [...TENANT_TABLES, "IndexValue"].sort().map((table) => [table, true, true]),
      );
      for (const table of TENANT_TABLES) {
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
        await scalar<number>(
          `SELECT count(*)::int AS v FROM information_schema.columns
            WHERE table_name = 'IndexValue' AND column_name = 'tenantId'`,
        ),
      ).toBe(0);
    });

    it("las tablas de tenant tienen UNA politica tenant_isolation, sin nada para superadmin ni system (D47.5)", async () => {
      for (const table of TENANT_TABLES) {
        const { rows } = await migrator.query<{
          policyname: string;
          cmd: string;
          qual: string;
          with_check: string;
        }>(
          `SELECT policyname, cmd, qual, with_check FROM pg_policies WHERE schemaname = 'public' AND tablename = $1`,
          [table],
        );
        expect(
          rows.map((r) => [r.policyname, r.cmd]),
          table,
        ).toEqual([["tenant_isolation", "ALL"]]);
        for (const expr of [rows[0]!.qual, rows[0]!.with_check]) {
          expect(expr).toContain("NULLIF");
          expect(expr).toContain("app.role");
          expect(expr).not.toMatch(/superadmin|system/);
        }
      }
    });

    it("IndexValue: tres politicas de la receta `index` (SELECT para todos; INSERT y UPDATE solo system y superadmin), ninguna de DELETE", async () => {
      const { rows } = await migrator.query<{
        policyname: string;
        cmd: string;
        qual: string | null;
        with_check: string | null;
      }>(
        `SELECT policyname, cmd, qual, with_check FROM pg_policies
          WHERE schemaname = 'public' AND tablename = 'IndexValue' ORDER BY policyname`,
      );
      expect(rows.map((r) => [r.policyname, r.cmd])).toEqual([
        ["index_insert", "INSERT"],
        ["index_select", "SELECT"],
        ["index_update", "UPDATE"],
      ]);
      const byName = Object.fromEntries(rows.map((r) => [r.policyname, r]));
      expect(byName.index_select!.qual).toBe("true");
      for (const name of ["index_insert", "index_update"]) {
        const check = byName[name]!.with_check ?? "";
        expect(check, name).toMatch(/'system'/);
        expect(check, name).toMatch(/'superadmin'/);
        expect(check, name).toContain("app.role");
      }
      expect(REGISTRY.IndexValue).toEqual({
        scope: "global",
        globalRls: "index",
        appPrivileges: ["SELECT", "INSERT", "UPDATE"],
      });
    });

    it("privilegios de app exactos y coherentes con MODEL_REGISTRY: solo InstallmentLine admite DELETE", async () => {
      for (const table of [...TENANT_TABLES, "IndexValue"]) {
        const { rows } = await migrator.query<{ privilege_type: string }>(
          `SELECT privilege_type FROM information_schema.role_table_grants
            WHERE table_name = $1 AND grantee = 'app' ORDER BY 1`,
          [table],
        );
        const expected = [
          ...(REGISTRY[table]!.appPrivileges ?? ["SELECT", "INSERT", "UPDATE", "DELETE"]),
        ].sort();
        expect(
          rows.map((r) => r.privilege_type),
          table,
        ).toEqual(expected);
        if (table !== "IndexValue") {
          expect(REGISTRY[table]!.scope).toBe("tenant-column");
          expect(REGISTRY[table]!.superadminRead).toBeUndefined();
          expect(REGISTRY[table]!.nullInsert).toBeUndefined();
        }
      }
      expect(REGISTRY.InstallmentLine!.appPrivileges).toBeUndefined();
      const readonlyGrants = await scalar<number>(
        `SELECT count(*)::int AS v FROM information_schema.role_table_grants
          WHERE table_name = ANY($1) AND grantee = 'readonly'`,
        [[...TENANT_TABLES, "IndexValue"]],
      );
      expect(readonlyGrants).toBe(0);
    });

    it("sin funciones SECURITY DEFINER nuevas: las de la 065 son SECURITY INVOKER con search_path fijo", async () => {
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

    it("todos los disparadores de las tablas nuevas estan en ENABLE ALWAYS y los diferidos son DEFERRABLE INITIALLY DEFERRED", async () => {
      const { rows } = await migrator.query<{
        tgname: string;
        tgenabled: string;
        tgdeferrable: boolean;
        tginitdeferred: boolean;
      }>(
        `SELECT t.tgname, t.tgenabled, t.tgdeferrable, t.tginitdeferred FROM pg_trigger t
           JOIN pg_class c ON c.oid = t.tgrelid
          WHERE c.relname = ANY($1) AND NOT t.tgisinternal ORDER BY 1`,
        [[...TENANT_TABLES, "IndexValue"]],
      );
      expect(rows.map((r) => r.tgname)).toEqual([
        "Alert_guard",
        "IndexValue_guard",
        "InstallmentLine_amount_required",
        "InstallmentLine_guard",
        "Installment_complete",
        "Installment_guard",
        "RentAdjustment_guard",
      ]);
      for (const row of rows) expect(row.tgenabled, row.tgname).toBe("A");
      const deferred = rows.filter((r) => r.tgdeferrable && r.tginitdeferred).map((r) => r.tgname);
      expect(deferred).toEqual(["InstallmentLine_amount_required", "Installment_complete"]);
    });

    it("app no puede apagar un disparador (no es dueño de la tabla)", async () => {
      await expectFails(
        commitAs(a.tenantId, (c) =>
          c.query(`ALTER TABLE "Installment" DISABLE TRIGGER "Installment_guard"`),
        ),
        "42501",
      );
      await expectFails(
        commit({ role: "system" }, (c) =>
          c.query(`ALTER TABLE "IndexValue" DISABLE TRIGGER "IndexValue_guard"`),
        ),
        "42501",
      );
    });

    it("cada tabla de tenant tiene un indice que empieza por tenantId; unicidades de ajuste, cuota, linea, alerta e indice", async () => {
      for (const table of TENANT_TABLES) {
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
      const { rows } = await migrator.query<{ indexname: string; indexdef: string }>(
        `SELECT indexname, indexdef FROM pg_indexes WHERE tablename = ANY($1) AND indexdef LIKE 'CREATE UNIQUE%'`,
        [[...TENANT_TABLES, "IndexValue"]],
      );
      const names = rows.map((r) => r.indexname);
      expect(names).toEqual(
        expect.arrayContaining([
          "RentAdjustment_contract_period_key",
          "Installment_contract_period_key",
          "InstallmentLine_installment_position_key",
          "Alert_tenant_dedupeKey_key",
          "IndexValue_series_valueDate_key",
        ]),
      );
      const partial = rows.find((r) => r.indexname === "Installment_contract_period_key")!;
      expect(partial.indexdef).toMatch(/WHERE \(?"?status"?/);
      expect(partial.indexdef).toContain("void");
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------------
  describe("RLS de las tablas de tenant", () => {
    it("sin app.tenant_id las cuatro tablas devuelven 0 filas (falla cerrado)", async () => {
      for (const table of TENANT_TABLES) {
        const rows = await inContext(
          app,
          null,
          async (c) => (await c.query(`SELECT 1 FROM "${table}"`)).rowCount,
        );
        expect(rows, table).toBe(0);
      }
    });

    it("con el tenant A solo ven filas de A; con superadmin o system, ninguna (aunque lleven app.tenant_id)", async () => {
      for (const table of TENANT_TABLES) {
        const own = await inContext(
          app,
          { tenantId: a.tenantId },
          async (c) =>
            (await c.query<{ tenantId: string }>(`SELECT "tenantId" FROM "${table}"`)).rows,
        );
        expect(own.length, table).toBeGreaterThan(0);
        expect(
          own.every((row) => row.tenantId === a.tenantId),
          table,
        ).toBe(true);
        for (const role of ["superadmin", "system"] as const) {
          const rows = await inContext(
            app,
            { role, tenantId: a.tenantId },
            async (c) => (await c.query(`SELECT 1 FROM "${table}"`)).rowCount,
          );
          expect(rows, `${table} como ${role}`).toBe(0);
        }
      }
    });

    it("no se inserta una fila de otro tenant (42501) ni se lee la del vecino por id", async () => {
      await expectFails(
        commitAs(a.tenantId, async (c) =>
          insertRow(c, "Alert", alertValues(b, { dedupeKey: `overdue:${randomUUID()}` })),
        ),
        "42501",
      );
      const { rows: other } = await migrator.query<{ id: string }>(
        `SELECT "id" FROM "Installment" WHERE "tenantId" = $1 LIMIT 1`,
        [b.tenantId],
      );
      const seen = await inContext(
        app,
        { tenantId: a.tenantId },
        async (c) =>
          (await c.query(`SELECT 1 FROM "Installment" WHERE "id" = $1`, [other[0]!.id])).rowCount,
      );
      expect(seen).toBe(0);
    });

    it("un UPDATE o DELETE de una fila ajena no toca nada (0 filas)", async () => {
      const updated = await commitAs(a.tenantId, async (c) => {
        const { rowCount } = await c.query(
          `UPDATE "Alert" SET "severity" = 'critical' WHERE "tenantId" = $1`,
          [b.tenantId],
        );
        return rowCount;
      });
      expect(updated).toBe(0);
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM "Alert" WHERE "tenantId" = $1 AND "severity" = 'critical'`,
          [b.tenantId],
        ),
      ).toBe(0);
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------------
  describe("IndexValue · receta RLS `index` (SEC-33)", () => {
    let seq = 0;
    /** Fecha ICL distinta por prueba: el ICL es un valor diario. */
    const iclDate = (): string => {
      seq += 1;
      const d = new Date(Date.UTC(2040, 0, 1 + seq));
      return d.toISOString().slice(0, 10);
    };
    const valueRow = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
      series: "icl",
      valueDate: iclDate(),
      valueE6: 8_123_456,
      source: "provider",
      ...extra,
    });
    const insertAsSystem = (values: Record<string, unknown>): Promise<string> =>
      commit({ role: "system" }, (c) => insertRow(c, "IndexValue", values));
    const insertAsSuperadmin = (
      values: Record<string, unknown>,
      userId: string = superadminId,
    ): Promise<string> =>
      commit({ role: "superadmin", userId }, (c) => insertRow(c, "IndexValue", values));

    it("todos los roles LEEN los indices: un tenant de A y uno de B, el job system, el superadmin y un contexto vacio", async () => {
      const id = await insertAsSystem(valueRow());
      for (const ctx of [
        { tenantId: a.tenantId },
        { tenantId: b.tenantId },
        { role: "system" as const },
        { role: "superadmin" as const },
      ]) {
        const n = await inContext(
          app,
          ctx,
          async (c) => (await c.query(`SELECT 1 FROM "IndexValue" WHERE "id" = $1`, [id])).rowCount,
        );
        expect(n, JSON.stringify(ctx)).toBe(1);
      }
      const noContext = await inContext(
        app,
        null,
        async (c) => (await c.query(`SELECT 1 FROM "IndexValue" WHERE "id" = $1`, [id])).rowCount,
      );
      expect(noContext).toBe(1);
    });

    it("un contexto de TENANT no escribe: INSERT y UPDATE fallan con 42501 (aun en el tenant propio)", async () => {
      await expectFails(
        commitAs(a.tenantId, (c) => insertRow(c, "IndexValue", valueRow())),
        "42501",
      );
      const id = await insertAsSystem(valueRow());
      await expectFails(
        commitAs(a.tenantId, (c) =>
          c.query(`UPDATE "IndexValue" SET "valueE6" = 1 WHERE "id" = $1`, [id]),
        ),
        "42501",
      );
      // Sin contexto tampoco.
      await expectFails(
        commit({}, (c) => insertRow(c, "IndexValue", valueRow())),
        "42501",
      );
      expect(
        await scalar<string>(`SELECT "valueE6"::text AS v FROM "IndexValue" WHERE "id" = $1`, [id]),
      ).toBe("8123456");
    });

    it("nadie borra: app no tiene el privilegio DELETE ni como tenant, ni como system, ni como superadmin; tampoco TRUNCATE", async () => {
      const id = await insertAsSystem(valueRow());
      for (const ctx of [
        { tenantId: a.tenantId },
        { role: "system" as const },
        { role: "superadmin" as const, userId: superadminId },
      ]) {
        await expectFails(
          commit(ctx, (c) => c.query(`DELETE FROM "IndexValue" WHERE "id" = $1`, [id])),
          "42501",
        );
      }
      await expectFails(
        commit({ role: "system" }, (c) => c.query(`TRUNCATE "IndexValue"`)),
        "42501",
      );
      expect(
        await scalar<number>(`SELECT count(*)::int AS v FROM "IndexValue" WHERE "id" = $1`, [id]),
      ).toBe(1);
    });

    it("el job `system` inserta y actualiza valores del PROVEEDOR; no puede insertar uno manual ni con `loadedBy`", async () => {
      const row = valueRow();
      const id = await insertAsSystem(row);
      await commit({ role: "system" }, (c) =>
        c.query(`UPDATE "IndexValue" SET "valueE6" = 9000000 WHERE "id" = $1`, [id]),
      );
      expect(
        await scalar<string>(`SELECT "valueE6"::text AS v FROM "IndexValue" WHERE "id" = $1`, [id]),
      ).toBe("9000000");
      await expectFails(
        insertAsSystem(valueRow({ source: "manual", loadedBy: superadminId })),
        "23514",
        "IndexValue_system_source_check",
      );
      await expectFails(
        insertAsSystem(valueRow({ loadedBy: superadminId })),
        "23514",
        "IndexValue_system_source_check",
      );
      // La base lo exige tambien sin el guard: un valor del proveedor con `loadedBy` viola el CHECK (lo ve el migrator).
      await expectFails(
        insertRow(migrator, "IndexValue", valueRow({ loadedBy: superadminId })),
        "23514",
        "IndexValue_loadedBy_check",
      );
    });

    it("el superadmin carga a mano con su usuario; sin `userId`, con otro usuario o declarando `provider` falla", async () => {
      const id = await insertAsSuperadmin(valueRow({ source: "manual", loadedBy: superadminId }));
      expect(
        await scalar<string>(`SELECT "loadedBy"::text AS v FROM "IndexValue" WHERE "id" = $1`, [
          id,
        ]),
      ).toBe(superadminId);
      await expectFails(
        commit({ role: "superadmin" }, (c) =>
          insertRow(c, "IndexValue", valueRow({ source: "manual", loadedBy: superadminId })),
        ),
        "23514",
        "IndexValue_superadmin_source_check",
      );
      await expectFails(
        insertAsSuperadmin(valueRow({ source: "manual", loadedBy: otherSuperadminId })),
        "23514",
        "IndexValue_superadmin_source_check",
      );
      await expectFails(
        insertAsSuperadmin(valueRow({ source: "provider" })),
        "23514",
        "IndexValue_superadmin_source_check",
      );
      await expectFails(insertAsSuperadmin(valueRow({ source: "manual" })), "23514");
    });

    it("un valor MANUAL no lo pisa el job (L16-03), pero otro manual lo corrige y uno del proveedor puede ser corregido a mano", async () => {
      const manual = valueRow({ source: "manual", loadedBy: superadminId });
      const manualId = await insertAsSuperadmin(manual);
      await expectFails(
        commit({ role: "system" }, (c) =>
          c.query(`UPDATE "IndexValue" SET "valueE6" = 7000000 WHERE "id" = $1`, [manualId]),
        ),
        "23514",
        "IndexValue_manual_protected_check",
      );
      await commit({ role: "superadmin", userId: otherSuperadminId }, (c) =>
        c.query(`UPDATE "IndexValue" SET "valueE6" = 7100000, "loadedBy" = $2 WHERE "id" = $1`, [
          manualId,
          otherSuperadminId,
        ]),
      );
      expect(
        await scalar<string>(`SELECT "valueE6"::text AS v FROM "IndexValue" WHERE "id" = $1`, [
          manualId,
        ]),
      ).toBe("7100000");
      // Un valor del proveedor corregido a mano pasa a ser manual y ya no lo toca el job.
      const providerId = await insertAsSystem(valueRow());
      await commit({ role: "superadmin", userId: superadminId }, (c) =>
        c.query(
          `UPDATE "IndexValue" SET "valueE6" = 5000000, "source" = 'manual', "loadedBy" = $2 WHERE "id" = $1`,
          [providerId, superadminId],
        ),
      );
      await expectFails(
        commit({ role: "system" }, (c) =>
          c.query(`UPDATE "IndexValue" SET "valueE6" = 6000000 WHERE "id" = $1`, [providerId]),
        ),
        "23514",
        "IndexValue_manual_protected_check",
      );
      // Un UPDATE que deja el valor manual sin `loadedBy` o de nuevo `provider` lo frena el CHECK o el guard.
      await expectFails(
        commit({ role: "superadmin", userId: superadminId }, (c) =>
          c.query(
            `UPDATE "IndexValue" SET "source" = 'provider', "loadedBy" = NULL WHERE "id" = $1`,
            [manualId],
          ),
        ),
        "23514",
        "IndexValue_superadmin_source_check",
      );
    });

    it("el UPSERT del job con WHERE source = 'provider' no pisa un manual (0 filas) y actualiza uno del proveedor", async () => {
      const date = iclDate();
      await insertAsSuperadmin({
        series: "icl",
        valueDate: date,
        valueE6: 1_000_000,
        source: "manual",
        loadedBy: superadminId,
      });
      const upsert = (value: number) =>
        commit({ role: "system" }, async (c) => {
          const { rowCount } = await c.query(
            `INSERT INTO "IndexValue" ("series","valueDate","valueE6","source") VALUES ('icl',$1,$2,'provider')
             ON CONFLICT ("series","valueDate") DO UPDATE SET "valueE6" = EXCLUDED."valueE6", "updatedAt" = now()
             WHERE "IndexValue"."source" = 'provider'`,
            [date, value],
          );
          return rowCount;
        });
      expect(await upsert(2_000_000)).toBe(0);
      expect(
        await scalar<string>(
          `SELECT "valueE6"::text AS v FROM "IndexValue" WHERE "series" = 'icl' AND "valueDate" = $1`,
          [date],
        ),
      ).toBe("1000000");
      const other = iclDate();
      await insertAsSystem({
        series: "icl",
        valueDate: other,
        valueE6: 1_000_000,
        source: "provider",
      });
      const { rowCount } = await commit({ role: "system" }, (c) =>
        c.query(
          `INSERT INTO "IndexValue" ("series","valueDate","valueE6","source") VALUES ('icl',$1,3000000,'provider')
           ON CONFLICT ("series","valueDate") DO UPDATE SET "valueE6" = EXCLUDED."valueE6" WHERE "IndexValue"."source" = 'provider'`,
          [other],
        ),
      );
      expect(rowCount).toBe(1);
    });

    it("la serie, la fecha y el alta no cambian; CHECKs: serie, IPC solo dia 1, nivel entre 1 y el tope, unicidad (serie, fecha)", async () => {
      const id = await insertAsSystem(valueRow());
      await expectFails(
        commit({ role: "system" }, (c) =>
          c.query(`UPDATE "IndexValue" SET "valueDate" = '2041-01-01' WHERE "id" = $1`, [id]),
        ),
        "23514",
        "IndexValue_immutable_columns_check",
      );
      await expectFails(
        commit({ role: "system" }, (c) =>
          c.query(`UPDATE "IndexValue" SET "series" = 'ipc' WHERE "id" = $1`, [id]),
        ),
        "23514",
        "IndexValue_immutable_columns_check",
      );
      await expectFails(
        insertAsSystem(valueRow({ series: "uva" })),
        "23514",
        "IndexValue_series_check",
      );
      await expectFails(
        insertAsSystem(valueRow({ series: "ipc", valueDate: "2040-03-15" })),
        "23514",
        "IndexValue_ipc_day_check",
      );
      await insertAsSystem(valueRow({ series: "ipc", valueDate: "2040-03-01" }));
      await expectFails(
        insertAsSystem(valueRow({ valueE6: 0 })),
        "23514",
        "IndexValue_valueE6_check",
      );
      await expectFails(
        insertAsSystem(valueRow({ valueE6: -5 })),
        "23514",
        "IndexValue_valueE6_check",
      );
      await insertAsSystem(valueRow({ valueE6: INDEX_VALUE_E6_MAX }));
      await expectFails(
        insertAsSystem(valueRow({ valueE6: String(INDEX_VALUE_E6_MAX + 1) })),
        "23514",
        "IndexValue_valueE6_check",
      );
      await expectFails(
        insertAsSystem(valueRow({ series: "ipc", valueDate: "2040-03-01" })),
        "23505",
        "IndexValue_series_valueDate_key",
      );
    });

    it("loadedBy apunta a un usuario real (FK)", async () => {
      const ghost = randomUUID();
      await expectFails(
        commit({ role: "superadmin", userId: ghost }, (c) =>
          insertRow(c, "IndexValue", valueRow({ source: "manual", loadedBy: ghost })),
        ),
        "23503",
      );
    });

    it("modelo Sequelize: el job `system` y el superadmin escriben; un tenant lee y no escribe; nivel como bigint", async () => {
      const date = iclDate();
      // `IndexValue` es un modelo GLOBAL: el guard no le asigna la transaccion del contexto, asi que cada llamada la pasa explicita.
      await withSystemContext(appSequelize, async ({ transaction }) => {
        await IndexValueModel.create(
          { series: "icl", valueDate: date, valueE6: 8_123_456n, source: "provider" },
          { transaction },
        );
      });
      const manualDate = iclDate();
      await withSuperadminContext(
        appSequelize,
        async ({ transaction }) => {
          await IndexValueModel.create(
            {
              series: "icl",
              valueDate: manualDate,
              valueE6: 9_000_000n,
              source: "manual",
              loadedBy: superadminId,
            },
            { transaction },
          );
        },
        { userId: superadminId },
      );
      const read = await withTenantContext(appSequelize, a.tenantId, async ({ transaction }) => {
        const found = await IndexValueModel.findOne({
          where: { series: "icl", valueDate: date },
          transaction,
        });
        const manual = await IndexValueModel.findOne({
          where: { series: "icl", valueDate: manualDate },
          transaction,
        });
        return { found, manual };
      });
      expect(read.found?.valueE6).toBe(8_123_456n);
      expect(read.found?.source).toBe("provider");
      expect(read.found?.loadedBy).toBeNull();
      expect(read.manual?.valueE6).toBe(9_000_000n);
      expect(read.manual?.loadedBy).toBe(superadminId);
      await expect(
        withTenantContext(appSequelize, a.tenantId, ({ transaction }) =>
          IndexValueModel.create(
            { series: "icl", valueDate: iclDate(), valueE6: 1n, source: "provider" },
            { transaction },
          ),
        ),
      ).rejects.toMatchObject({ original: { code: "42501" } });
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------------
  describe("RentAdjustment", () => {
    const insert = (w: World, values: Record<string, unknown>) =>
      commitAs(w.tenantId, (c) => insertRow(c, "RentAdjustment", values));

    it("acepta un ajuste pending_index (sin monto ni niveles) y uno proposed (con monto y los dos niveles)", async () => {
      const contractId = await freshContract(a);
      await insert(
        a,
        adjustmentValues(a, contractId, 1, {
          status: "pending_index",
          newAmount: null,
          startIndexE6: null,
          endIndexE6: null,
        }),
      );
      await insert(a, adjustmentValues(a, contractId, 13));
    });

    it("CHECKs: periodo dia 1, enums, montos, niveles, monto segun estado, motivo de omision, nota, manual y aviso", async () => {
      const contractId = await freshContract(a);
      let n = 100;
      // Solo CHECKs: se inserta con el migrator (el guard de estado inicial de `app` se prueba aparte).
      const fails = (extra: Record<string, unknown>, constraint: string) => {
        n += 1;
        return expectFails(
          insertRow(migrator, "RentAdjustment", adjustmentValues(a, contractId, n, extra)),
          "23514",
          constraint,
        );
      };
      await fails({ effectivePeriod: "2040-05-15" }, "RentAdjustment_effectivePeriod_check");
      // Estado y origen fuera del enum: los frena el CHECK (el migrator no pasa por el guard de estado inicial).
      // (Un estado desconocido incumple tambien los CHECK que derivan campos del estado; PostgreSQL informa el primero por nombre.)
      n += 1;
      const unknownStatus = await failure(
        insertRow(
          migrator,
          "RentAdjustment",
          adjustmentValues(a, contractId, n, { status: "approved" }),
        ),
      );
      expect(unknownStatus?.code).toBe("23514");
      expect(unknownStatus?.constraint).toMatch(/^RentAdjustment_(levels_)?status_check$/);
      n += 1;
      const unknownSource = await failure(
        insertRow(migrator, "RentAdjustment", adjustmentValues(a, contractId, n, { source: "ia" })),
      );
      expect(unknownSource?.code).toBe("23514");
      expect(unknownSource?.constraint).toMatch(/^RentAdjustment_(manual|source)_check$/);
      await fails({ previousAmount: 0 }, "RentAdjustment_previousAmount_check");
      await fails({ newAmount: 0 }, "RentAdjustment_newAmount_check");
      await fails({ startIndexE6: 0 }, "RentAdjustment_indexLevels_check");
      await fails({ endIndexE6: INDEX_VALUE_E6_MAX + 1 }, "RentAdjustment_indexLevels_check");
      // No se inventa el monto: pending_index no lo lleva y los demas estados si.
      await fails({ status: "pending_index" }, "RentAdjustment_newAmount_status_check");
      await fails({ newAmount: null }, "RentAdjustment_newAmount_status_check");
      // Propuesto: los dos niveles.
      await fails({ endIndexE6: null }, "RentAdjustment_levels_status_check");
      await fails({ skipReason: "other" }, "RentAdjustment_skipReason_check");
      await fails({ status: "skipped" }, "RentAdjustment_skipReason_check");
      await fails({ status: "skipped", skipReason: "tarde" }, "RentAdjustment_skipReason_check");
      await fails({ note: "x".repeat(141), status: "applied" }, "RentAdjustment_note_check");
      await fails({ note: "con\ncontrol", status: "applied" }, "RentAdjustment_note_check");
      await fails({ note: "", status: "applied" }, "RentAdjustment_note_check");
      // Manual: solo resuelto y siempre con nota.
      await fails({ source: "manual", status: "applied" }, "RentAdjustment_manual_check");
      await fails({ source: "manual", note: "acuerdo" }, "RentAdjustment_manual_check");
      await fails({ noticeSentAt: new Date().toISOString() }, "RentAdjustment_noticeSentAt_check");
    });

    it("nace pending_index o proposed: applied, skipped o reverted directos fallan", async () => {
      const contractId = await freshContract(a);
      for (const [n, status] of (["applied", "skipped", "reverted"] as const).entries()) {
        await expectFails(
          insert(
            a,
            adjustmentValues(a, contractId, 200 + n, {
              status,
              ...(status === "skipped" ? { skipReason: "other" } : {}),
            }),
          ),
          "23514",
          "RentAdjustment_initial_status_check",
        );
      }
    });

    it("UNIQUE (contractId, effectivePeriod): un segundo ajuste del mismo periodo falla (23505)", async () => {
      const contractId = await freshContract(a);
      await insert(a, adjustmentValues(a, contractId, 300));
      await expectFails(
        insert(a, adjustmentValues(a, contractId, 300)),
        "23505",
        "RentAdjustment_contract_period_key",
      );
    });

    it("FK compuesta: no apunta al contrato de otro tenant (23503), ni se inserta con el tenant ajeno (42501)", async () => {
      const foreign = await freshContract(b);
      await expectFails(
        insert(a, adjustmentValues(a, foreign, 301)),
        "23503",
        "RentAdjustment_contract_fkey",
      );
    });

    /** Un ajuste propuesto propio, resuelto por el camino que pida cada prueba. */
    async function proposed(n: number, extra: Record<string, unknown> = {}) {
      const contractId = await freshContract(a);
      const id = await insert(a, adjustmentValues(a, contractId, n, extra));
      return { id, contractId };
    }
    const setStatus = (id: string, sql: string, params: unknown[] = []) =>
      commitAs(a.tenantId, (c) =>
        c.query(
          `UPDATE "RentAdjustment" SET ${sql} WHERE "id" = $1 AND "tenantId" = $${String(params.length + 2)}`,
          [id, ...params, a.tenantId],
        ),
      );

    it("la maquina de estados sigue ADJUSTMENT_STATUS_TRANSITIONS: toda transicion permitida pasa y toda otra falla", async () => {
      let n = 400;
      for (const from of ADJUSTMENT_STATUSES) {
        for (const to of ADJUSTMENT_STATUSES) {
          if (from === to) continue;
          const allowed = (
            ADJUSTMENT_STATUS_TRANSITIONS[from] as readonly AdjustmentStatus[]
          ).includes(to);
          n += 1;
          // Se llega a `from` con un ajuste real del flujo: el migrator siembra el estado de partida, `app` hace la transicion.
          const contractId = await freshContract(a);
          const base = adjustmentValues(a, contractId, n, {
            status: from,
            ...(from === "pending_index"
              ? { newAmount: null, startIndexE6: null, endIndexE6: null }
              : {}),
            ...(from === "skipped" ? { skipReason: "other" } : {}),
          });
          const id = await insertRow(migrator, "RentAdjustment", base);
          const changes: Record<AdjustmentStatus, string> = {
            pending_index: `"status" = 'pending_index', "newAmount" = NULL`,
            proposed: `"status" = 'proposed', "newAmount" = 106118, "startIndexE6" = 100000000, "endIndexE6" = 106118000`,
            applied: `"status" = 'applied', "newAmount" = COALESCE("newAmount", 106118), "startIndexE6" = COALESCE("startIndexE6", 100000000), "endIndexE6" = COALESCE("endIndexE6", 106118000)`,
            skipped: `"status" = 'skipped', "skipReason" = 'other'`,
            reverted: `"status" = 'reverted'`,
          };
          const op = setStatus(id, changes[to]);
          if (allowed) {
            await op;
          } else {
            const error = await failure(op);
            expect(error, `${from} -> ${to} debia fallar`).not.toBeNull();
            expect(error?.code, `${from} -> ${to}: ${error?.message ?? ""}`).toBe("23514");
          }
        }
      }
    });

    it("un ajuste skipped o reverted es final: no cambia ni una columna", async () => {
      const skippedContract = await freshContract(a);
      const skipped = await insertRow(
        migrator,
        "RentAdjustment",
        adjustmentValues(a, skippedContract, 500, { status: "skipped", skipReason: "other" }),
      );
      await expectFails(
        setStatus(skipped, `"note" = 'tarde'`),
        "23514",
        "RentAdjustment_final_immutable_check",
      );
      const revertedContract = await freshContract(a);
      const reverted = await insertRow(
        migrator,
        "RentAdjustment",
        adjustmentValues(a, revertedContract, 501, { status: "reverted" }),
      );
      await expectFails(
        setStatus(reverted, `"newAmount" = 1`),
        "23514",
        "RentAdjustment_final_immutable_check",
      );
    });

    it("un ajuste applied solo admite fijar noticeSentAt UNA vez y pasar a reverted; el monto y la ventana no se tocan", async () => {
      const { id } = await proposed(510);
      await setStatus(id, `"status" = 'applied'`);
      await expectFails(
        setStatus(id, `"newAmount" = 999`),
        "23514",
        "RentAdjustment_applied_immutable_check",
      );
      await expectFails(
        setStatus(id, `"endIndexE6" = 1`),
        "23514",
        "RentAdjustment_applied_immutable_check",
      );
      await expectFails(
        setStatus(id, `"note" = 'otra'`),
        "23514",
        "RentAdjustment_applied_immutable_check",
      );
      await setStatus(id, `"noticeSentAt" = now()`);
      await expectFails(
        setStatus(id, `"noticeSentAt" = now() + interval '1 day'`),
        "23514",
        "RentAdjustment_notice_once_check",
      );
      await setStatus(id, `"status" = 'reverted'`);
      expect(
        await scalar<string>(`SELECT "status" AS v FROM "RentAdjustment" WHERE "id" = $1`, [id]),
      ).toBe("reverted");
    });

    it("la identidad no cambia: id, contrato, periodo y alta", async () => {
      const { id } = await proposed(520);
      await expectFails(
        setStatus(id, `"effectivePeriod" = '2041-01-01'`),
        "23514",
        "RentAdjustment_immutable_columns_check",
      );
      await expectFails(
        commitAs(a.tenantId, (c) =>
          c.query(
            `UPDATE "RentAdjustment" SET "contractId" = $3 WHERE "id" = $1 AND "tenantId" = $2`,
            [id, a.tenantId, a.contractId],
          ),
        ),
        "23514",
        "RentAdjustment_immutable_columns_check",
      );
    });

    it("ADJUSTMENT_ORDER (O-34): no se aplica un ajuste con otro anterior sin resolver; skipped y reverted cuentan como resueltos (O-31)", async () => {
      const contractId = await freshContract(a);
      const first = await insert(a, adjustmentValues(a, contractId, 530));
      const second = await insert(a, adjustmentValues(a, contractId, 542));
      await expectFails(
        setStatus(second, `"status" = 'applied'`),
        "23514",
        "RentAdjustment_order_check",
      );
      // Resolver el primero por omision libera al segundo.
      await setStatus(first, `"status" = 'skipped', "skipReason" = 'agreed_no_adjustment'`);
      await setStatus(second, `"status" = 'applied'`);
      // Un ajuste anterior REVERTIDO tampoco bloquea al siguiente (O-31).
      const c2 = await freshContract(a);
      const early = await insert(a, adjustmentValues(a, c2, 550));
      await setStatus(early, `"status" = 'applied'`);
      await setStatus(early, `"status" = 'reverted'`);
      const late = await insert(a, adjustmentValues(a, c2, 562));
      await setStatus(late, `"status" = 'applied'`);
      // Omitir si hay uno anterior sin resolver si se permite (no cambia el alquiler).
      const c3 = await freshContract(a);
      await insert(a, adjustmentValues(a, c3, 570));
      const next = await insert(a, adjustmentValues(a, c3, 582));
      await setStatus(next, `"status" = 'skipped', "skipReason" = 'other'`);
    });

    it("ADJUSTMENT_PERIOD_ISSUED: no se aplica ni se revierte con la cuota de ese periodo emitida; una cuota en borrador o anulada no bloquea", async () => {
      const contractId = await freshContract(a);
      const adjId = await insert(a, adjustmentValues(a, contractId, 590));
      await issuedInstallment(a, contractId, 590);
      await expectFails(
        setStatus(adjId, `"status" = 'applied'`),
        "23514",
        "RentAdjustment_period_issued_check",
      );

      // Con la cuota en borrador, aplicar se puede; ya aplicado, emitir la cuota hace que revertir falle.
      const c2 = await freshContract(a);
      const adj2 = await insert(a, adjustmentValues(a, c2, 591));
      const draftId = await draftInstallment(a, c2, 591);
      await setStatus(adj2, `"status" = 'applied'`);
      const tx = await ledgerTx(a);
      await commitAs(a.tenantId, async (c) => {
        await insertRow(c, "InstallmentLine", lineValues(a, draftId, 1));
        await issueUpdate(c, a, draftId, 100_000, tx);
      });
      await expectFails(
        setStatus(adj2, `"status" = 'reverted'`),
        "23514",
        "RentAdjustment_period_issued_check",
      );

      // Con la cuota anulada, revertir se puede (se anula antes, L22-09).
      const voidTx = await ledgerTx(a);
      await commitAs(a.tenantId, (c) =>
        c.query(
          `UPDATE "Installment" SET "status" = 'void', "voidedAt" = now(), "voidTransactionId" = $3 WHERE "id" = $1 AND "tenantId" = $2`,
          [draftId, a.tenantId, voidTx],
        ),
      );
      await setStatus(adj2, `"status" = 'reverted'`);
    });

    it("O-40 · revertir se rechaza con una cuota emitida, parcial o pagada de un periodo POSTERIOR; aplicar sigue mirando solo su periodo", async () => {
      const contractId = await freshContract(a);
      const adjId = await insert(a, adjustmentValues(a, contractId, 600));
      // Una cuota en borrador del propio periodo no bloquea aplicar; una emitida del periodo SIGUIENTE tampoco.
      await draftInstallment(a, contractId, 600);
      await issuedInstallment(a, contractId, 601);
      await setStatus(adjId, `"status" = 'applied'`);
      await expectFails(
        setStatus(adjId, `"status" = 'reverted'`),
        "23514",
        "RentAdjustment_period_issued_check",
      );
      // Una cuota posterior en borrador no bloquea, y una ANTERIOR emitida tampoco: con solo esas, revertir se puede.
      const c2 = await freshContract(a);
      const adj2 = await insert(a, adjustmentValues(a, c2, 610));
      await issuedInstallment(a, c2, 609);
      await setStatus(adj2, `"status" = 'applied'`);
      await draftInstallment(a, c2, 611);
      await setStatus(adj2, `"status" = 'reverted'`);
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------------
  describe("Installment", () => {
    it("nace en borrador (sin asiento) y acepta un total negativo provisional (O-37)", async () => {
      const contractId = await freshContract(a);
      const id = await draftInstallment(a, contractId, 1, {
        totalAmount: -5_000,
        reviewReason: "variable_amount",
      });
      expect(
        await scalar<string>(`SELECT "status" AS v FROM "Installment" WHERE "id" = $1`, [id]),
      ).toBe("draft");
      // El total negativo queda en borrador con el motivo `negative_total` (O-37); el total llega al tope negativo.
      await draftInstallment(a, contractId, 2, {
        totalAmount: -9_000_000_000_000_000,
        reviewReason: "negative_total",
      });
      await expectFails(
        draftInstallment(a, contractId, 3, { totalAmount: "-9000000000000001" }),
        "23514",
        "Installment_totalAmount_check",
      );
    });

    it("CHECKs: periodo dia 1, vencimiento dentro del mes, enums, motivo, lo cobrado en un borrador, trazabilidad de emision y de anulacion", async () => {
      const contractId = await freshContract(a);
      let n = 10;
      const fails = (extra: Record<string, unknown>, constraint: string) => {
        n += 1;
        return expectFails(draftInstallment(a, contractId, n, extra), "23514", constraint);
      };
      await fails(
        { periodMonth: "2040-05-02", dueDate: "2040-05-10" },
        "Installment_periodMonth_check",
      );
      await fails({ dueDate: "2039-04-30" }, "Installment_dueDate_check");
      await fails({ dueDate: "2040-07-02" }, "Installment_dueDate_check");
      // Un estado desconocido lo frena el guard de estado inicial (app) o los CHECK del estado (migrator, que informa el primero por nombre).
      await fails({ status: "pagada" }, "Installment_initial_status_check");
      n += 1;
      const unknownStatus = await failure(
        insertRow(
          migrator,
          "Installment",
          installmentValues(a, contractId, n, { status: "pagada" }),
        ),
      );
      expect(unknownStatus?.code).toBe("23514");
      expect(unknownStatus?.constraint).toMatch(
        /^Installment_(issued_|paidAmount_|totalAmount_)?(status_)?check$/,
      );
      await fails({ reviewReason: "otro_motivo" }, "Installment_reviewReason_check");
      await fails({ paidAmount: 100 }, "Installment_paidAmount_check");
      await fails({ lateFeeUnpaid: -1 }, "Installment_lateFeeUnpaid_check");
      await fails({ interestFromDate: "2040-01-10" }, "Installment_issued_check");
      await fails({ voidedAt: new Date().toISOString() }, "Installment_void_check");
    });

    it("una cuota NACE en borrador: insertarla directo como emitida falla (O-36/INV: el servicio emite al final)", async () => {
      const contractId = await freshContract(a);
      const tx = await ledgerTx(a);
      await expectFails(
        draftInstallment(a, contractId, 20, {
          status: "issued",
          totalAmount: 100,
          issuedAt: new Date().toISOString(),
          issueTransactionId: tx,
          interestFromDate: dueOf(20),
        }),
        "23514",
        "Installment_initial_status_check",
      );
    });

    it("UNIQUE parcial (contrato, periodo) para cuotas no anuladas: una anulada permite emitir de nuevo", async () => {
      const contractId = await freshContract(a);
      const first = await issuedInstallment(a, contractId, 30);
      await expectFails(
        draftInstallment(a, contractId, 30),
        "23505",
        "Installment_contract_period_key",
      );
      const voidTx = await ledgerTx(a);
      await commitAs(a.tenantId, (c) =>
        c.query(
          `UPDATE "Installment" SET "status" = 'void', "voidedAt" = now(), "voidTransactionId" = $3 WHERE "id" = $1 AND "tenantId" = $2`,
          [first.id, a.tenantId, voidTx],
        ),
      );
      await draftInstallment(a, contractId, 30);
    });

    it("FK compuestas: no apunta a un contrato ni a un asiento de otro tenant (23503)", async () => {
      const foreignContract = await freshContract(b);
      await expectFails(
        draftInstallment(a, foreignContract, 40),
        "23503",
        "Installment_contract_fkey",
      );
      const foreignTx = await ledgerTx(b);
      const contractId = await freshContract(a);
      const id = await draftInstallment(a, contractId, 41);
      await expectFails(
        commitAs(a.tenantId, async (c) => {
          await insertRow(c, "InstallmentLine", lineValues(a, id, 1));
          await issueUpdate(c, a, id, 100_000, foreignTx);
        }),
        "23503",
        "Installment_issueTransaction_fkey",
      );
    });

    it("emitir exige lineas: sin lineas, o con el total distinto de su suma, el COMMIT falla (diferido)", async () => {
      const contractId = await freshContract(a);
      const tx = await ledgerTx(a);
      const noLines = await draftInstallment(a, contractId, 50);
      await expectFails(
        commitAs(a.tenantId, (c) => issueUpdate(c, a, noLines, 100_000, tx)),
        "23514",
        "Installment_lines_required_check",
      );
      const wrongTotal = await draftInstallment(a, contractId, 51);
      await expectFails(
        commitAs(a.tenantId, async (c) => {
          await insertRow(c, "InstallmentLine", lineValues(a, wrongTotal, 1, { amount: 100_000 }));
          await issueUpdate(c, a, wrongTotal, 99_999, tx);
        }),
        "23514",
        "Installment_total_sum_check",
      );
      // El total es la suma con signo: alquiler 100.000 y descuento -10.000 dan 90.000.
      const ok = await issuedInstallment(a, contractId, 52, [100_000, -10_000]);
      expect(ok.total).toBe(90_000);
      expect(
        await scalar<string>(`SELECT "totalAmount"::text AS v FROM "Installment" WHERE "id" = $1`, [
          ok.id,
        ]),
      ).toBe("90000");
    });

    it("O-36: emitir con una linea SIN monto falla; con el monto cargado en la misma transaccion, pasa", async () => {
      const contractId = await freshContract(a);
      const tx = await ledgerTx(a);
      const id = await draftInstallment(a, contractId, 60, { reviewReason: "variable_amount" });
      // Las dos defensas diferidas la frenan (la de la linea y la de la cuota); cual dispara primero lo decide el orden de los nombres.
      const error = await failure(
        commitAs(a.tenantId, async (c) => {
          await insertRow(c, "InstallmentLine", lineValues(a, id, 1));
          await insertRow(
            c,
            "InstallmentLine",
            lineValues(a, id, 2, { kind: "expenses", description: "Expensas", amount: null }),
          );
          await issueUpdate(c, a, id, 100_000, tx);
        }),
      );
      expect(error?.code, error?.message).toBe("23514");
      expect([
        "InstallmentLine_amount_required_check",
        "Installment_line_amount_required_check",
      ]).toContain(error?.constraint);
      await commitAs(a.tenantId, async (c) => {
        await insertRow(c, "InstallmentLine", lineValues(a, id, 1));
        const expenses = await insertRow(
          c,
          "InstallmentLine",
          lineValues(a, id, 2, { kind: "expenses", description: "Expensas", amount: null }),
        );
        // Completada antes de emitir (el servicio edita el borrador y emite).
        await c.query(
          `UPDATE "InstallmentLine" SET "amount" = 25000 WHERE "id" = $1 AND "tenantId" = $2`,
          [expenses, a.tenantId],
        );
        await issueUpdate(c, a, id, 125_000, tx);
      });
      expect(
        await scalar<string>(`SELECT "status" AS v FROM "Installment" WHERE "id" = $1`, [id]),
      ).toBe("issued");
    });

    it("O-37: una cuota emitida vale al menos 1: total 0 o negativo al emitir falla; el borrador negativo sigue siendo borrador", async () => {
      const contractId = await freshContract(a);
      const tx = await ledgerTx(a);
      const zero = await draftInstallment(a, contractId, 70);
      await expectFails(
        commitAs(a.tenantId, async (c) => {
          await insertRow(c, "InstallmentLine", lineValues(a, zero, 1, { amount: 100 }));
          await insertRow(
            c,
            "InstallmentLine",
            lineValues(a, zero, 2, { kind: "discount", description: "Descuento", amount: -100 }),
          );
          await issueUpdate(c, a, zero, 0, tx);
        }),
        "23514",
        "Installment_totalAmount_check",
      );
      const negative = await draftInstallment(a, contractId, 71);
      await commitAs(a.tenantId, async (c) => {
        await insertRow(c, "InstallmentLine", lineValues(a, negative, 1, { amount: 100 }));
        await insertRow(
          c,
          "InstallmentLine",
          lineValues(a, negative, 2, { kind: "discount", description: "Descuento", amount: -500 }),
        );
        // El servicio deja el total provisional (negativo) y la cuota en borrador.
        await c.query(
          `UPDATE "Installment" SET "totalAmount" = -400, "reviewReason" = NULL WHERE "id" = $1 AND "tenantId" = $2`,
          [negative, a.tenantId],
        );
      });
      await expectFails(
        commitAs(a.tenantId, (c) => issueUpdate(c, a, negative, -400, tx)),
        "23514",
        "Installment_totalAmount_check",
      );
      expect(
        await scalar<string>(`SELECT "status" AS v FROM "Installment" WHERE "id" = $1`, [negative]),
      ).toBe("draft");
    });

    it("INV-10: el estado deriva de lo cobrado: issued sin cobros, partial entre 0 y el total, paid con el total, y vuelve atras con la reversa", async () => {
      const contractId = await freshContract(a);
      const { id } = await issuedInstallment(a, contractId, 80, [100_000]);
      const set = (sql: string) =>
        commitAs(a.tenantId, (c) =>
          c.query(`UPDATE "Installment" SET ${sql} WHERE "id" = $1 AND "tenantId" = $2`, [
            id,
            a.tenantId,
          ]),
        );
      await expectFails(set(`"paidAmount" = 10`), "23514", "Installment_paidAmount_check");
      await expectFails(
        set(`"status" = 'partial', "paidAmount" = 0`),
        "23514",
        "Installment_paidAmount_check",
      );
      await expectFails(
        set(`"status" = 'partial', "paidAmount" = 100000`),
        "23514",
        "Installment_paidAmount_check",
      );
      await expectFails(
        set(`"status" = 'paid', "paidAmount" = 99999`),
        "23514",
        "Installment_paidAmount_check",
      );
      await expectFails(
        set(`"status" = 'partial', "paidAmount" = 100001`),
        "23514",
        "Installment_paidAmount_check",
      );
      await set(
        `"status" = 'partial', "paidAmount" = 40000, "interestFromDate" = '2040-09-20', "lateFeeUnpaid" = 150`,
      );
      await set(`"status" = 'paid', "paidAmount" = 100000, "lateFeeUnpaid" = 0`);
      await set(`"status" = 'partial', "paidAmount" = 60000`);
      await set(`"status" = 'issued', "paidAmount" = 0`);
    });

    it("transiciones: draft solo emite; issued va a partial, paid o void; partial y paid vuelven; void es final y no se modifica", async () => {
      const contractId = await freshContract(a);
      // draft -> partial y paid: no. draft -> void si, SIN asiento (un borrador no asento nada): se descarta.
      const draft = await draftInstallment(a, contractId, 90);
      const setOn = (id: string, sql: string, params: unknown[] = []) =>
        commitAs(a.tenantId, (c) =>
          c.query(
            `UPDATE "Installment" SET ${sql} WHERE "id" = $1 AND "tenantId" = $${String(params.length + 2)}`,
            [id, ...params, a.tenantId],
          ),
        );
      const voidTx = await ledgerTx(a);
      await expectFails(
        setOn(draft, `"status" = 'paid', "paidAmount" = 0`),
        "23514",
        "Installment_status_transition_check",
      );
      // Descartar un borrador: con la reversa de un asiento que nunca existio, o sin voidedAt, falla.
      await expectFails(
        setOn(draft, `"status" = 'void', "voidedAt" = now(), "voidTransactionId" = $2`, [voidTx]),
        "23514",
        "Installment_void_check",
      );
      await expectFails(setOn(draft, `"status" = 'void'`), "23514", "Installment_void_check");
      await setOn(draft, `"status" = 'void', "voidedAt" = now()`);
      // `void` sigue final, tambien el descartado: no vuelve a borrador ni cambia nada.
      await expectFails(
        setOn(draft, `"status" = 'draft', "voidedAt" = NULL`),
        "23514",
        "Installment_void_immutable_check",
      );
      await expectFails(
        setOn(draft, `"totalAmount" = 5`),
        "23514",
        "Installment_void_immutable_check",
      );
      // Un descartado libera el periodo: se vuelve a generar el borrador (O-33/L15) y se puede descartar con lineas sin monto (O-36).
      const again = await draftInstallment(a, contractId, 90);
      await commitAs(a.tenantId, (c) =>
        insertRow(
          c,
          "InstallmentLine",
          lineValues(a, again, 1, { kind: "expenses", description: "Expensas", amount: null }),
        ),
      );
      await setOn(again, `"status" = 'void', "voidedAt" = now(), "totalAmount" = -10`);
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM "InstallmentLine" WHERE "installmentId" = $1 AND "amount" IS NULL`,
          [again],
        ),
      ).toBe(1);
      // issued -> void solo sin cobros (el CHECK exige 0 cobrado) y void queda final.
      const { id } = await issuedInstallment(a, contractId, 91);
      await setOn(id, `"status" = 'void', "voidedAt" = now(), "voidTransactionId" = $2`, [voidTx]);
      await expectFails(
        setOn(id, `"status" = 'issued', "voidedAt" = NULL, "voidTransactionId" = NULL`),
        "23514",
        "Installment_void_immutable_check",
      );
      await expectFails(
        setOn(id, `"lateFeeUnpaid" = 5`),
        "23514",
        "Installment_void_immutable_check",
      );
      // Con cobros no se anula: pasa por partial y se revierte el cobro antes (INSTALLMENT_HAS_PAYMENTS, L22-10).
      const paid = await issuedInstallment(a, contractId, 92);
      await setOn(paid.id, `"status" = 'partial', "paidAmount" = 10`);
      await expectFails(
        setOn(
          paid.id,
          `"status" = 'void', "paidAmount" = 0, "voidedAt" = now(), "voidTransactionId" = $2`,
          [voidTx],
        ),
        "23514",
        "Installment_status_transition_check",
      );
    });

    it("una cuota emitida solo cambia estado, cobrado, interes, punitorios y anulacion: total, vencimiento, motivo y emision son inmutables; la identidad tambien", async () => {
      const contractId = await freshContract(a);
      const { id } = await issuedInstallment(a, contractId, 100);
      const set = (sql: string, params: unknown[] = []) =>
        commitAs(a.tenantId, (c) =>
          c.query(
            `UPDATE "Installment" SET ${sql} WHERE "id" = $1 AND "tenantId" = $${String(params.length + 2)}`,
            [id, ...params, a.tenantId],
          ),
        );
      await expectFails(
        set(`"totalAmount" = 200000`),
        "23514",
        "Installment_issued_immutable_check",
      );
      await expectFails(
        set(`"dueDate" = $2`, [`${period(100).slice(0, 8)}11`]),
        "23514",
        "Installment_issued_immutable_check",
      );
      await expectFails(
        set(`"reviewReason" = 'partial_period'`),
        "23514",
        "Installment_issued_immutable_check",
      );
      await expectFails(
        set(`"issuedAt" = now() + interval '1 day'`),
        "23514",
        "Installment_issued_immutable_check",
      );
      await expectFails(
        set(`"periodMonth" = '2041-01-01'`),
        "23514",
        "Installment_immutable_columns_check",
      );
      await expectFails(
        set(`"createdAt" = now() + interval '1 day'`),
        "23514",
        "Installment_immutable_columns_check",
      );
      await set(`"interestFromDate" = $2`, [dueOf(100).replace("-10", "-12")]);
      await set(`"lateFeeUnpaid" = 300`);
    });

    it("un borrador se edita (total, vencimiento, motivo) y su emision exige que las lineas existan; el borrador no se borra (sin DELETE)", async () => {
      const contractId = await freshContract(a);
      const id = await draftInstallment(a, contractId, 110, { reviewReason: "partial_period" });
      await commitAs(a.tenantId, (c) =>
        c.query(
          `UPDATE "Installment" SET "totalAmount" = 50, "reviewReason" = 'variable_amount' WHERE "id" = $1 AND "tenantId" = $2`,
          [id, a.tenantId],
        ),
      );
      await expectFails(
        commitAs(a.tenantId, (c) => c.query(`DELETE FROM "Installment" WHERE "id" = $1`, [id])),
        "42501",
      );
    });

    it("modelo Sequelize: crea un borrador, lo lee con bigint y el guard del ORM exige tenantId", async () => {
      const contractId = await freshContract(a);
      const created = await withTenantContext(appSequelize, a.tenantId, async () => {
        const model = await InstallmentModel.create({
          tenantId: a.tenantId,
          contractId,
          periodMonth: period(120),
          dueDate: dueOf(120),
          totalAmount: -400n,
        });
        return InstallmentModel.findOne({ where: { id: model.id, tenantId: a.tenantId } });
      });
      expect(created?.status).toBe("draft");
      expect(created?.totalAmount).toBe(-400n);
      expect(created?.paidAmount).toBe(0n);
      expect(created?.lateFeeUnpaid).toBe(0n);
      expect(created?.interestFromDate).toBeNull();
      await expect(
        withTenantContext(appSequelize, a.tenantId, () =>
          InstallmentModel.findAll({ where: { status: "draft" } }),
        ),
      ).rejects.toBeInstanceOf(TenantGuardError);
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------------
  describe("InstallmentLine", () => {
    it("CHECKs: tipo, descripcion (1 a 80), posicion (1 a 50), signo por tipo y monto 0", async () => {
      const contractId = await freshContract(a);
      const id = await draftInstallment(a, contractId, 200);
      let nextPosition = 0;
      const insert = (extra: Record<string, unknown>) =>
        commitAs(a.tenantId, (c) =>
          insertRow(c, "InstallmentLine", lineValues(a, id, (nextPosition += 1), extra)),
        );
      await expectFails(insert({ kind: "otro" }), "23514", "InstallmentLine_kind_check");
      await expectFails(insert({ description: "" }), "23514", "InstallmentLine_description_check");
      await expectFails(
        insert({ description: "   " }),
        "23514",
        "InstallmentLine_description_check",
      );
      await expectFails(
        insert({ description: "x".repeat(81) }),
        "23514",
        "InstallmentLine_description_check",
      );
      await expectFails(
        commitAs(a.tenantId, (c) => insertRow(c, "InstallmentLine", lineValues(a, id, 0))),
        "23514",
        "InstallmentLine_position_check",
      );
      await expectFails(
        commitAs(a.tenantId, (c) =>
          insertRow(c, "InstallmentLine", lineValues(a, id, MAX_INSTALLMENT_LINES + 1)),
        ),
        "23514",
        "InstallmentLine_position_check",
      );
      await expectFails(insert({ amount: 0 }), "23514", "InstallmentLine_amount_check");
      await expectFails(
        insert({ kind: "rent", amount: -1 }),
        "23514",
        "InstallmentLine_amount_check",
      );
      await expectFails(
        insert({ kind: "discount", amount: 1 }),
        "23514",
        "InstallmentLine_amount_check",
      );
      await expectFails(
        insert({ kind: "discount", amount: 0 }),
        "23514",
        "InstallmentLine_amount_check",
      );
      await expectFails(
        insert({ amount: "9000000000000001" }),
        "23514",
        "InstallmentLine_amount_check",
      );
      // Validas: un descuento negativo, un monto positivo y uno sin monto (borrador, O-36).
      await insert({ kind: "discount", description: "Descuento", amount: -1 });
      await insert({ kind: "charge", description: "Cargo", amount: 1 });
      await insert({ kind: "utilities", description: "Servicio", amount: null });
    });

    it("UNIQUE (cuota, posicion): una posicion repetida falla (23505)", async () => {
      const contractId = await freshContract(a);
      const id = await draftInstallment(a, contractId, 210);
      await commitAs(a.tenantId, (c) => insertRow(c, "InstallmentLine", lineValues(a, id, 1)));
      await expectFails(
        commitAs(a.tenantId, (c) => insertRow(c, "InstallmentLine", lineValues(a, id, 1))),
        "23505",
        "InstallmentLine_installment_position_key",
      );
    });

    it("FK compuestas: ni la cuota ni el cargo programado de otro tenant (23503)", async () => {
      const contractId = await freshContract(a);
      const foreignInstallment = await draftInstallment(b, await freshContract(b), 220);
      await expectFails(
        commitAs(a.tenantId, (c) =>
          insertRow(c, "InstallmentLine", lineValues(a, foreignInstallment, 1)),
        ),
        "23503",
        "InstallmentLine_installment_fkey",
      );
      const own = await draftInstallment(a, contractId, 221);
      await expectFails(
        commitAs(a.tenantId, (c) =>
          insertRow(c, "InstallmentLine", lineValues(a, own, 1, { templateId: b.templateId })),
        ),
        "23503",
        "InstallmentLine_template_fkey",
      );
      await commitAs(a.tenantId, (c) =>
        insertRow(
          c,
          "InstallmentLine",
          lineValues(a, own, 1, {
            kind: "expenses",
            description: "Expensas",
            templateId: a.templateId,
          }),
        ),
      );
    });

    it("las lineas se editan y se borran con la cuota en borrador (reemplazo del conjunto) y quedan INMUTABLES al emitirla", async () => {
      const contractId = await freshContract(a);
      const id = await draftInstallment(a, contractId, 230);
      const lineId = await commitAs(a.tenantId, (c) =>
        insertRow(c, "InstallmentLine", lineValues(a, id, 1, { amount: 5 })),
      );
      await commitAs(a.tenantId, async (c) => {
        await c.query(
          `UPDATE "InstallmentLine" SET "amount" = 6 WHERE "id" = $1 AND "tenantId" = $2`,
          [lineId, a.tenantId],
        );
        await c.query(
          `DELETE FROM "InstallmentLine" WHERE "installmentId" = $1 AND "tenantId" = $2`,
          [id, a.tenantId],
        );
        await insertRow(c, "InstallmentLine", lineValues(a, id, 1, { amount: 7 }));
      });
      const issued = await issuedInstallment(a, contractId, 231);
      const lineOf = issued.lineIds[0]!;
      await expectFails(
        commitAs(a.tenantId, (c) =>
          c.query(`UPDATE "InstallmentLine" SET "amount" = 1 WHERE "id" = $1 AND "tenantId" = $2`, [
            lineOf,
            a.tenantId,
          ]),
        ),
        "23514",
        "InstallmentLine_installment_status_check",
      );
      await expectFails(
        commitAs(a.tenantId, (c) =>
          c.query(`DELETE FROM "InstallmentLine" WHERE "id" = $1 AND "tenantId" = $2`, [
            lineOf,
            a.tenantId,
          ]),
        ),
        "23514",
        "InstallmentLine_installment_status_check",
      );
      await expectFails(
        commitAs(a.tenantId, (c) => insertRow(c, "InstallmentLine", lineValues(a, issued.id, 9))),
        "23514",
        "InstallmentLine_installment_status_check",
      );
      // Tampoco cuando ya esta pagada o anulada.
      await commitAs(a.tenantId, (c) =>
        c.query(
          `UPDATE "Installment" SET "status" = 'paid', "paidAmount" = "totalAmount" WHERE "id" = $1 AND "tenantId" = $2`,
          [issued.id, a.tenantId],
        ),
      );
      await expectFails(
        commitAs(a.tenantId, (c) =>
          c.query(
            `UPDATE "InstallmentLine" SET "description" = 'x' WHERE "id" = $1 AND "tenantId" = $2`,
            [lineOf, a.tenantId],
          ),
        ),
        "23514",
        "InstallmentLine_installment_status_check",
      );
    });

    it("una linea no cambia de cuota ni de tenant", async () => {
      const contractId = await freshContract(a);
      const one = await draftInstallment(a, contractId, 240);
      const two = await draftInstallment(a, contractId, 241);
      const lineId = await commitAs(a.tenantId, (c) =>
        insertRow(c, "InstallmentLine", lineValues(a, one, 1)),
      );
      await expectFails(
        commitAs(a.tenantId, (c) =>
          c.query(
            `UPDATE "InstallmentLine" SET "installmentId" = $3 WHERE "id" = $1 AND "tenantId" = $2`,
            [lineId, a.tenantId, two],
          ),
        ),
        "23514",
        "InstallmentLine_installment_immutable_check",
      );
    });

    it("O-36 sin excepcion: ni el migrator deja una linea sin monto en una cuota emitida (disparador diferido)", async () => {
      const contractId = await freshContract(a);
      const { id } = await issuedInstallment(a, contractId, 250);
      await expectFails(
        commitMigrator((c) =>
          insertRow(
            c,
            "InstallmentLine",
            lineValues(a, id, 9, { kind: "expenses", description: "Expensas", amount: null }),
          ),
        ),
        "23514",
        "InstallmentLine_amount_required_check",
      );
      // En un borrador la linea sin monto convive con la cuota.
      const draft = await draftInstallment(a, contractId, 251);
      await commitMigrator((c) =>
        insertRow(
          c,
          "InstallmentLine",
          lineValues(a, draft, 1, { kind: "expenses", description: "Expensas", amount: null }),
        ),
      );
    });

    it("el borrador admite hasta 50 lineas (posiciones 1 a 50) y la 51 no entra", async () => {
      const contractId = await freshContract(a);
      const id = await draftInstallment(a, contractId, 260);
      await commitAs(a.tenantId, async (c) => {
        for (let position = 1; position <= MAX_INSTALLMENT_LINES; position += 1) {
          await insertRow(c, "InstallmentLine", lineValues(a, id, position, { amount: 1 }));
        }
      });
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM "InstallmentLine" WHERE "installmentId" = $1`,
          [id],
        ),
      ).toBe(MAX_INSTALLMENT_LINES);
    });

    it("modelo Sequelize: monto con signo y linea sin monto (null) round-trip como bigint y null", async () => {
      const contractId = await freshContract(a);
      const id = await draftInstallment(a, contractId, 270);
      const lines = await withTenantContext(appSequelize, a.tenantId, async () => {
        await InstallmentLineModel.create({
          tenantId: a.tenantId,
          installmentId: id,
          position: 1,
          kind: "discount",
          description: "Descuento",
          amount: -2_500n,
        });
        await InstallmentLineModel.create({
          tenantId: a.tenantId,
          installmentId: id,
          position: 2,
          kind: "expenses",
          description: "Expensas",
          amount: null,
        });
        return InstallmentLineModel.findAll({
          where: { tenantId: a.tenantId, installmentId: id },
          order: [["position", "ASC"]],
        });
      });
      expect(lines.map((l) => l.amount)).toEqual([-2_500n, null]);
      expect(lines[0]!.templateId).toBeNull();
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------------
  describe("Alert", () => {
    /** `data` viaja como texto JSON (un arreglo de JS lo serializaria pg como arreglo de Postgres, no como JSON). */
    const insert = (w: World, values: Record<string, unknown>) =>
      commitAs(w.tenantId, (c) =>
        insertRow(c, "Alert", {
          ...values,
          ...("data" in values ? { data: JSON.stringify(values.data) } : {}),
        }),
      );

    it("acepta cada tipo con SOLO las claves de su schema (las claves salen de ALERT_DATA_SCHEMAS)", async () => {
      expect(Object.keys(ALERT_SAMPLES).sort()).toEqual([...ALERT_TYPES].sort());
      for (const type of ALERT_TYPES) {
        expect(Object.keys(ALERT_SAMPLES[type]!).sort(), type).toEqual(
          Object.keys(ALERT_DATA_SCHEMAS[type].shape).sort(),
        );
        await insert(
          a,
          alertValues(a, { type, dedupeKey: `${type}:${randomUUID()}`, data: ALERT_SAMPLES[type] }),
        );
      }
    });

    it("el CHECK de `data` rechaza una clave de mas (un nombre o un email), una faltante, un tipo distinto y un valor que no es objeto", async () => {
      for (const data of [
        { ...ALERT_SAMPLES.overdue, name: "Maria Gomez" },
        { ...ALERT_SAMPLES.overdue, email: "maria@example.com" },
        { daysOverdue: 3, amount: 1000 },
        ALERT_SAMPLES.contract_ending,
        {},
        [1, 2],
        "texto",
      ]) {
        await expectFails(insert(a, alertValues(a, { data })), "23514", "Alert_data_check");
      }
      // Cada tipo exige las claves del SUYO: un `overdue` con las de `coverage_deficit` falla.
      await expectFails(
        insert(
          a,
          alertValues(a, {
            type: "coverage_deficit",
            dedupeKey: "coverage_deficit:ARS",
            data: ALERT_SAMPLES.overdue,
          }),
        ),
        "23514",
        "Alert_data_check",
      );
    });

    it("CHECKs: tipo, severidad, estado y formato de dedupeKey (solo UUID y etiquetas, sin texto libre)", async () => {
      // Un tipo fuera del enum no tiene `data` valido: lo frena el CHECK de `data` (se evalua antes por orden de nombre) o el del tipo.
      const unknownType = await failure(insert(a, alertValues(a, { type: "otra" })));
      expect(unknownType?.code).toBe("23514");
      expect(["Alert_data_check", "Alert_type_check"]).toContain(unknownType?.constraint);
      await expectFails(
        commitMigrator((c) =>
          insertRow(c, "Alert", {
            ...alertValues(a, { type: "otra" }),
            data: JSON.stringify(ALERT_SAMPLES.overdue),
          }),
        ),
        "23514",
      );
      await expectFails(
        insert(a, alertValues(a, { severity: "grave" })),
        "23514",
        "Alert_severity_check",
      );
      await expectFails(
        insert(a, alertValues(a, { status: "cerrada" })),
        "23514",
        "Alert_status_check",
      );
      for (const dedupeKey of [
        "",
        "sin-dos-puntos",
        "overdue:Maria Gomez",
        "overdue:maria@example.com",
        `overdue:${"x".repeat(200)}`,
        "OVERDUE:abc",
      ]) {
        await expectFails(
          insert(a, alertValues(a, { dedupeKey })),
          "23514",
          "Alert_dedupeKey_check",
        );
      }
      await insert(
        a,
        alertValues(a, {
          type: "coverage_deficit",
          dedupeKey: "coverage_deficit:USD",
          data: ALERT_SAMPLES.coverage_deficit,
        }),
      );
    });

    it("UNIQUE (tenant, dedupeKey): el mismo tenant no duplica y otro tenant si puede usar la clave; el UPSERT del job no duplica", async () => {
      const dedupeKey = `overdue:${randomUUID()}`;
      await insert(a, alertValues(a, { dedupeKey }));
      await expectFails(
        insert(a, alertValues(a, { dedupeKey })),
        "23505",
        "Alert_tenant_dedupeKey_key",
      );
      await insert(b, alertValues(b, { dedupeKey }));
      for (const days of [4, 5]) {
        await commitAs(a.tenantId, (c) =>
          c.query(
            `INSERT INTO "Alert" ("tenantId","type","severity","dedupeKey","data") VALUES ($1,'overdue','warning',$2,$3)
             ON CONFLICT ("tenantId","dedupeKey") DO UPDATE SET "data" = EXCLUDED."data", "updatedAt" = now()`,
            [a.tenantId, dedupeKey, { daysOverdue: days, amount: 1000, currency: "ARS" }],
          ),
        );
      }
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM "Alert" WHERE "tenantId" = $1 AND "dedupeKey" = $2`,
          [a.tenantId, dedupeKey],
        ),
      ).toBe(1);
    });

    it("FK compuestas: contrato, persona y cuota deben ser del tenant (23503)", async () => {
      await expectFails(
        insert(a, alertValues(a, { contractId: b.contractId })),
        "23503",
        "Alert_contract_fkey",
      );
      await expectFails(
        insert(a, alertValues(a, { personId: b.ownerId })),
        "23503",
        "Alert_person_fkey",
      );
      const { rows } = await migrator.query<{ id: string }>(
        `SELECT "id" FROM "Installment" WHERE "tenantId" = $1 LIMIT 1`,
        [b.tenantId],
      );
      await expectFails(
        insert(a, alertValues(a, { installmentId: rows[0]!.id })),
        "23503",
        "Alert_installment_fkey",
      );
      await insert(a, alertValues(a, { contractId: a.contractId, personId: a.ownerId }));
    });

    it("la identidad no cambia (tipo, clave, referencias, alta)", async () => {
      const id = await insert(a, alertValues(a, { contractId: a.contractId }));
      const set = (sql: string, params: unknown[] = []) =>
        commitAs(a.tenantId, (c) =>
          c.query(
            `UPDATE "Alert" SET ${sql} WHERE "id" = $1 AND "tenantId" = $${String(params.length + 2)}`,
            [id, ...params, a.tenantId],
          ),
        );
      await expectFails(
        set(`"type" = 'contract_ending'`),
        "23514",
        "Alert_immutable_columns_check",
      );
      await expectFails(
        set(`"dedupeKey" = 'overdue:otra'`),
        "23514",
        "Alert_immutable_columns_check",
      );
      await expectFails(set(`"contractId" = NULL`), "23514", "Alert_immutable_columns_check");
      await expectFails(
        set(`"personId" = $2`, [a.ownerId]),
        "23514",
        "Alert_immutable_columns_check",
      );
      await expectFails(
        set(`"createdAt" = now() + interval '1 day'`),
        "23514",
        "Alert_immutable_columns_check",
      );
      await set(`"severity" = 'critical', "data" = $2`, [
        { daysOverdue: 31, amount: 2000, currency: "ARS" },
      ]);
    });

    it("estados: open pasa a resolved o dismissed y resolved vuelve a open; una descartada reaparece solo si la severidad SUBE (L21-11)", async () => {
      const id = await insert(a, alertValues(a, { severity: "warning" }));
      const set = (sql: string) =>
        commitAs(a.tenantId, (c) =>
          c.query(`UPDATE "Alert" SET ${sql} WHERE "id" = $1 AND "tenantId" = $2`, [
            id,
            a.tenantId,
          ]),
        );
      await set(`"status" = 'resolved'`);
      await set(`"status" = 'open'`);
      await set(`"status" = 'dismissed'`);
      // Misma severidad o menor: sigue descartada.
      await expectFails(set(`"status" = 'open'`), "23514", "Alert_reopen_severity_check");
      await expectFails(
        set(`"status" = 'open', "severity" = 'info'`),
        "23514",
        "Alert_reopen_severity_check",
      );
      // La severidad sube: reaparece.
      await set(`"status" = 'open', "severity" = 'critical'`);
      // Descartada y luego resuelta (la condicion dejo de cumplirse) tambien se permite; y de ahi vuelve a abrirse.
      await set(`"status" = 'dismissed'`);
      await set(`"status" = 'resolved'`);
      await set(`"status" = 'open'`);
      // Una descartada con severidad `info` reaparece como `warning` y no como `info`.
      const low = await insert(a, alertValues(a, { severity: "info" }));
      await commitAs(a.tenantId, (c) =>
        c.query(`UPDATE "Alert" SET "status" = 'dismissed' WHERE "id" = $1 AND "tenantId" = $2`, [
          low,
          a.tenantId,
        ]),
      );
      await expectFails(
        commitAs(a.tenantId, (c) =>
          c.query(`UPDATE "Alert" SET "status" = 'open' WHERE "id" = $1 AND "tenantId" = $2`, [
            low,
            a.tenantId,
          ]),
        ),
        "23514",
        "Alert_reopen_severity_check",
      );
      await commitAs(a.tenantId, (c) =>
        c.query(
          `UPDATE "Alert" SET "status" = 'open', "severity" = 'warning' WHERE "id" = $1 AND "tenantId" = $2`,
          [low, a.tenantId],
        ),
      );
    });

    it("sin DELETE: app no borra alertas", async () => {
      const id = await insert(a, alertValues(a));
      await expectFails(
        commitAs(a.tenantId, (c) => c.query(`DELETE FROM "Alert" WHERE "id" = $1`, [id])),
        "42501",
      );
    });

    it("modelo Sequelize: crea y lee `data` como objeto y el guard del ORM exige tenantId", async () => {
      const dedupeKey = `overdue:${randomUUID()}`;
      const found = await withTenantContext(appSequelize, a.tenantId, async () => {
        await AlertModel.create({
          tenantId: a.tenantId,
          type: "overdue",
          severity: "warning",
          dedupeKey,
          data: ALERT_SAMPLES.overdue!,
        });
        return AlertModel.findOne({ where: { tenantId: a.tenantId, dedupeKey } });
      });
      expect(found?.data).toEqual(ALERT_SAMPLES.overdue);
      expect(found?.status).toBe("open");
      await expect(
        withTenantContext(appSequelize, a.tenantId, () =>
          AlertModel.findAll({ where: { status: "open" } }),
        ),
      ).rejects.toBeInstanceOf(TenantGuardError);
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------------
  describe("modelos de ajuste y guard del ORM", () => {
    it("RentAdjustment: crea y lee montos y niveles como bigint (null cuando faltan) y el guard exige tenantId", async () => {
      const contractId = await freshContract(a);
      const found = await withTenantContext(appSequelize, a.tenantId, async () => {
        const model = await RentAdjustmentModel.create({
          tenantId: a.tenantId,
          contractId,
          effectivePeriod: period(700),
          status: "pending_index",
          previousAmount: 250_000n,
          startIndexDate: "2039-10-01",
          endIndexDate: "2040-01-01",
        });
        return RentAdjustmentModel.findOne({ where: { id: model.id, tenantId: a.tenantId } });
      });
      expect(found?.previousAmount).toBe(250_000n);
      expect(found?.newAmount).toBeNull();
      expect(found?.startIndexE6).toBeNull();
      expect(found?.source).toBe("index");
      await expect(
        withTenantContext(appSequelize, a.tenantId, () =>
          RentAdjustmentModel.findAll({ where: { status: "proposed" } }),
        ),
      ).rejects.toBeInstanceOf(TenantGuardError);
      await expect(
        withTenantContext(appSequelize, a.tenantId, () =>
          InstallmentLineModel.findAll({ where: { position: 1 } }),
        ),
      ).rejects.toBeInstanceOf(TenantGuardError);
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------------
  describe("down / up", () => {
    it("down quita las cinco tablas, las funciones y la unicidad agregada a ContractLineTemplate aun con datos; up los restaura (064 intacta)", async () => {
      const api = createMigrator(sequelize);
      const toRevert = revertedDownTo(NAME);
      expect(toRevert.at(-1)).toBe(NAME);
      const reverted = await api.down({ step: toRevert.length });
      expect(reverted.map((m) => m.name)).toEqual(toRevert);
      expect(
        await scalar<number>(`SELECT count(*)::int AS v FROM pg_class WHERE relname = ANY($1)`, [
          [...TENANT_TABLES, "IndexValue"],
        ]),
      ).toBe(0);
      expect(
        await scalar<number>(`SELECT count(*)::int AS v FROM pg_proc WHERE proname = ANY($1)`, [
          FUNCTIONS,
        ]),
      ).toBe(0);
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM pg_constraint WHERE conname = 'ContractLineTemplate_id_tenantId_key'`,
        ),
      ).toBe(0);
      // La 064 sigue entera.
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM pg_class WHERE relname = 'ContractLineTemplate' AND relkind = 'r'`,
        ),
      ).toBe(1);
      expect(await scalar<number>(`SELECT count(*)::int AS v FROM pg_proc WHERE prosecdef`)).toBe(
        5,
      );

      const applied = await api.up();
      expect(applied.map((m) => m.name)).toEqual(migrationsFrom(NAME));
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM pg_class WHERE relname = ANY($1) AND relkind = 'r'`,
          [[...TENANT_TABLES, "IndexValue"]],
        ),
      ).toBe(TENANT_TABLES.length + 1);
      // Restaurada, la receta `index` y los diferidos siguen activos.
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM pg_policies WHERE tablename = 'IndexValue' AND policyname LIKE 'index_%'`,
        ),
      ).toBe(3);
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM pg_trigger WHERE tgname IN ('Installment_complete','InstallmentLine_amount_required') AND tgdeferrable AND tginitdeferred AND tgenabled = 'A'`,
        ),
      ).toBe(2);
    });
  });
});
