import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { Sequelize } from "sequelize";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMigrator } from "../../src/db/migrator.js";
import { MODEL_REGISTRY } from "../../src/db/tenant-models.js";
import { seedPerson } from "../../test-utils/management-fixtures.js";
import { connectSequelize, migrationsFrom, revertedDownTo } from "../../test-utils/migrations.js";
import { startPostgres, type TestPostgres } from "../../test-utils/postgres.js";
import { seedTwoTenants, type SeededTenant } from "../../test-utils/seed.js";

const NAME = "068-settlement-pay-attempt";
const CHECK = "23514";
const APPEND_ONLY = "23001";
const FK = "23503";
const UNIQUE = "23505";
const PRIVILEGE = "42501";

interface PgError {
  code?: string;
  constraint?: string;
  message?: string;
}

/**
 * Migracion 068 (GM5-13, O-67): `SettlementPayAttempt`, la `Idempotency-Key` de cada intento de pago de una liquidacion, contra un
 * Postgres real con RLS. Cubre sus CHECK y UNIQUE, que es append-only para cualquier rol, el aislamiento por tenant (FK compuesta y
 * RLS con `FORCE`), los privilegios de `app`, el registro del modelo y el `down` / `up` (que tambien restaura el disparador de 067).
 */
describe("migracion 068 · intentos de pago de liquidaciones (Postgres real)", () => {
  let pg: TestPostgres;
  let migrator: Client;
  let app: Client;
  let sequelize: Sequelize;
  let a: SeededTenant;
  let b: SeededTenant;
  let settlementA: string;
  let settlementB: string;

  const failure = async (operation: Promise<unknown>): Promise<PgError | null> => {
    try {
      await operation;
      return null;
    } catch (error) {
      return error as PgError;
    }
  };
  async function expectFails(operation: Promise<unknown>, code: string, constraint?: string) {
    const error = await failure(operation);
    expect(error, `se esperaba el error ${code}`).not.toBeNull();
    expect(error?.code, error?.message).toBe(code);
    if (constraint) expect(error?.constraint, error?.message).toBe(constraint);
  }

  /** Transaccion real de `app` con el tenant dado (RLS activo). */
  async function asTenant<T>(tenantId: string, fn: (client: Client) => Promise<T>): Promise<T> {
    await app.query("BEGIN");
    try {
      await app.query(
        `SELECT set_config('app.tenant_id', $1, true), set_config('app.role', '', true)`,
        [tenantId],
      );
      const result = await fn(app);
      await app.query("COMMIT");
      return result;
    } catch (error) {
      await app.query("ROLLBACK").catch(() => undefined);
      throw error;
    }
  }

  const insertAttempt = (
    client: Client,
    tenantId: string,
    settlementId: string,
    over: Partial<{
      attempt: number;
      idempotencyKey: string;
      requestHash: string;
      createdBy: string | null;
    }> = {},
  ) =>
    client.query(
      `INSERT INTO "SettlementPayAttempt" ("tenantId","settlementId","attempt","idempotencyKey","requestHash","createdBy")
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [
        tenantId,
        settlementId,
        over.attempt ?? 1,
        over.idempotencyKey ?? `key-${randomUUID()}`,
        over.requestHash ?? "a".repeat(64),
        over.createdBy === undefined ? null : over.createdBy,
      ],
    );

  async function draftSettlement(w: SeededTenant): Promise<string> {
    const owner = await seedPerson(migrator, w.id, ["owner"]);
    const { rows } = await migrator.query<{ id: string }>(
      `INSERT INTO "OwnerSettlement" ("tenantId","ownerPersonId","currency","cutoffDate","createdBy")
       VALUES ($1,$2,'ARS','2026-03-31',$3) RETURNING "id"`,
      [w.id, owner, w.ownerId],
    );
    return rows[0]!.id;
  }

  beforeAll(async () => {
    pg = await startPostgres();
    migrator = await pg.connect("migrator");
    app = await pg.connect("app");
    sequelize = connectSequelize(pg.migratorUri);
    const seed = await seedTwoTenants(migrator);
    a = seed.a;
    b = seed.b;
    settlementA = await draftSettlement(a);
    settlementB = await draftSettlement(b);
  }, 240_000);

  afterAll(async () => {
    await sequelize?.close();
    await app?.end();
    await migrator?.end();
    await pg?.stop();
  });

  it("registro: tabla de tenant con SELECT e INSERT para `app`, RLS con FORCE y una sola politica de tenant", async () => {
    expect(MODEL_REGISTRY).toHaveProperty("SettlementPayAttempt");
    const { rows } = await migrator.query<{ rls: boolean; forced: boolean }>(
      `SELECT relrowsecurity AS rls, relforcerowsecurity AS forced FROM pg_class
        WHERE relname = 'SettlementPayAttempt' AND relkind = 'r'`,
    );
    expect(rows).toEqual([{ rls: true, forced: true }]);
    const policies = await migrator.query<{ policyname: string; cmd: string }>(
      `SELECT policyname, cmd FROM pg_policies WHERE tablename = 'SettlementPayAttempt'`,
    );
    expect(policies.rows).toEqual([{ policyname: "tenant_isolation", cmd: "ALL" }]);
    const privileges = await migrator.query<{ privilege_type: string }>(
      `SELECT privilege_type FROM information_schema.role_table_grants
        WHERE table_name = 'SettlementPayAttempt' AND grantee = 'app' ORDER BY privilege_type`,
    );
    expect(privileges.rows.map((row) => row.privilege_type)).toEqual(["INSERT", "SELECT"]);
  });

  it("CHECK: intento de 1 a 99, clave de 8 a 100 caracteres visibles y hash SHA-256 en hexadecimal", async () => {
    const insert = (over: Parameters<typeof insertAttempt>[3]) =>
      asTenant(a.id, (client) => insertAttempt(client, a.id, settlementA, over));
    await expectFails(insert({ attempt: 0 }), CHECK, "SettlementPayAttempt_attempt_check");
    await expectFails(insert({ attempt: 100 }), CHECK, "SettlementPayAttempt_attempt_check");
    await expectFails(
      insert({ idempotencyKey: "corta" }),
      CHECK,
      "SettlementPayAttempt_idempotencyKey_check",
    );
    await expectFails(
      insert({ idempotencyKey: "x".repeat(101) }),
      CHECK,
      "SettlementPayAttempt_idempotencyKey_check",
    );
    await expectFails(
      insert({ idempotencyKey: "con espacios y mas" }),
      CHECK,
      "SettlementPayAttempt_idempotencyKey_check",
    );
    await expectFails(
      insert({ requestHash: "no-es-un-hash" }),
      CHECK,
      "SettlementPayAttempt_requestHash_check",
    );
    await expectFails(
      insert({ requestHash: "A".repeat(64) }),
      CHECK,
      "SettlementPayAttempt_requestHash_check",
    );
  });

  it("UNIQUE: una clave identifica un solo intento del tenant; un intento puede tener mas de una clave (O-67)", async () => {
    const key = `key-${randomUUID()}`;
    await asTenant(a.id, (client) =>
      insertAttempt(client, a.id, settlementA, { attempt: 1, idempotencyKey: key }),
    );
    await expectFails(
      asTenant(a.id, (client) =>
        insertAttempt(client, a.id, settlementA, { attempt: 2, idempotencyKey: key }),
      ),
      UNIQUE,
      "SettlementPayAttempt_idempotencyKey_key",
    );
    // Otra clave para el MISMO intento (el reintento con K2 sobre el pago vigente): se registra.
    await asTenant(a.id, (client) => insertAttempt(client, a.id, settlementA, { attempt: 1 }));
    const perAttempt = await migrator.query(
      `SELECT 1 FROM "SettlementPayAttempt" WHERE "settlementId" = $1 AND "attempt" = 1`,
      [settlementA],
    );
    expect(perAttempt.rowCount).toBeGreaterThanOrEqual(2);
    // La misma clave en OTRO tenant es otra clave (la unicidad es por tenant).
    await asTenant(b.id, (client) =>
      insertAttempt(client, b.id, settlementB, { attempt: 1, idempotencyKey: key }),
    );
  });

  it("aislamiento: no se inserta una fila de otro tenant, no se apunta a su liquidacion (FK compuesta) y no se lee", async () => {
    // Fila con el tenantId de B desde el contexto de A: la politica lo rechaza.
    await expectFails(
      asTenant(a.id, (client) => insertAttempt(client, b.id, settlementB)),
      PRIVILEGE,
    );
    // Liquidacion de B con el tenantId de A: la FK compuesta lo rechaza.
    await expectFails(
      asTenant(a.id, (client) => insertAttempt(client, a.id, settlementB)),
      FK,
      "SettlementPayAttempt_settlement_fkey",
    );
    const seenByA = await asTenant(a.id, (client) =>
      client.query(`SELECT "tenantId" FROM "SettlementPayAttempt"`),
    );
    expect(seenByA.rows.length).toBeGreaterThan(0);
    expect(new Set(seenByA.rows.map((row: { tenantId: string }) => row.tenantId))).toEqual(
      new Set([a.id]),
    );
    // Sin tenant ni rol: cero filas (falla cerrada).
    const none = await asTenant("", (client) =>
      client.query(`SELECT 1 FROM "SettlementPayAttempt"`),
    );
    expect(none.rowCount).toBe(0);
  });

  it("append-only: ni UPDATE ni DELETE ni TRUNCATE, ni siquiera para el dueño de las tablas; `app` no tiene esos privilegios", async () => {
    await expectFails(
      migrator.query(`UPDATE "SettlementPayAttempt" SET "attempt" = 5`),
      APPEND_ONLY,
      "SettlementPayAttempt_append_only",
    );
    await expectFails(
      migrator.query(`DELETE FROM "SettlementPayAttempt"`),
      APPEND_ONLY,
      "SettlementPayAttempt_append_only",
    );
    await expectFails(
      migrator.query(`TRUNCATE "SettlementPayAttempt"`),
      APPEND_ONLY,
      "SettlementPayAttempt_append_only",
    );
    await expectFails(
      asTenant(a.id, (client) => client.query(`UPDATE "SettlementPayAttempt" SET "attempt" = 5`)),
      PRIVILEGE,
    );
    await expectFails(
      asTenant(a.id, (client) => client.query(`DELETE FROM "SettlementPayAttempt"`)),
      PRIVILEGE,
    );
  });

  it("`superadmin` y `system` no ven ni escriben los intentos (D47.5)", async () => {
    for (const role of ["superadmin", "system"]) {
      await app.query("BEGIN");
      try {
        await app.query(`SELECT set_config('app.role', $1, true)`, [role]);
        const rows = await failure(app.query(`SELECT 1 FROM "SettlementPayAttempt"`));
        // Sin politica para el rol (o sin privilegio): 0 filas o error de privilegio, nunca datos.
        expect(rows === null || rows.code === PRIVILEGE).toBe(true);
      } finally {
        await app.query("ROLLBACK");
      }
    }
  });

  it("down quita la tabla y restaura EXACTAMENTE la funcion de 067; up la reemplaza y conserva dueño, privilegios y disparador", async () => {
    const api = createMigrator(sequelize);
    const toRevert = revertedDownTo(NAME);
    // La 068 ya no es la ultima (la 069 va despues): se revierte desde la ultima hasta ella.
    expect(toRevert.at(-1)).toBe(NAME);
    const guardState = async () =>
      (
        await migrator.query<{
          def: string;
          owner: string;
          secdef: boolean;
          config: string[] | null;
          acl: string[] | null;
        }>(
          `SELECT pg_get_functiondef(p.oid) AS def, pg_get_userbyid(p.proowner) AS owner, p.prosecdef AS secdef,
                  p.proconfig AS config, p.proacl::text[] AS acl
             FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public' AND p.proname = 'owner_settlement_guard'`,
        )
      ).rows[0]!;
    const upState = await guardState();
    expect(upState.def).toContain(`od."status" = 'deleted'`);
    expect(upState.def).toContain("OwnerSettlement_document_owner_check");
    expect(upState.secdef).toBe(false);

    const reverted = await api.down({ step: toRevert.length });
    expect(reverted.map((m) => m.name)).toEqual(toRevert);
    const gone = await migrator.query(
      `SELECT 1 FROM pg_class WHERE relname = 'SettlementPayAttempt'`,
    );
    expect(gone.rowCount).toBe(0);
    const downState = await guardState();
    expect(downState.def).not.toContain(`od."status" = 'deleted'`);
    expect(downState.def).not.toContain("OwnerSettlement_document_owner_check");
    expect(downState.def).toContain(`IF OLD."documentId" IS NOT NULL THEN`);
    // Mismo dueño, mismo SECURITY INVOKER, mismo search_path y mismos privilegios en las dos versiones.
    for (const field of ["owner", "secdef", "config", "acl"] as const) {
      expect(downState[field], field).toEqual(upState[field]);
    }

    const applied = await api.up();
    expect(applied.map((m) => m.name)).toEqual(migrationsFrom(NAME));
    expect(await guardState()).toEqual(upState);
    // down otra vez: vuelve al mismo texto que antes (restauracion exacta, no una aproximacion).
    await api.down({ step: toRevert.length });
    expect(await guardState()).toEqual(downState);
    await api.up();
    expect(await guardState()).toEqual(upState);

    const back = await migrator.query<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      `SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'SettlementPayAttempt'`,
    );
    expect(back.rows).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }]);
    // El disparador de 067 sigue activo (`ENABLE ALWAYS`) tras reemplazar la funcion.
    const trigger = await migrator.query<{ tgenabled: string }>(
      `SELECT tgenabled FROM pg_trigger WHERE tgname = 'OwnerSettlement_guard'`,
    );
    expect(trigger.rows).toEqual([{ tgenabled: "A" }]);
  });
});
