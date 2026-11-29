import { randomUUID } from "node:crypto";
import {
  LedgerMovementsQuerySchema,
  LedgerTransactionListQuerySchema,
  ManagementSequenceNameSchema,
} from "@smartprop/shared";
import request from "supertest";
import type { Client } from "pg";
import type { Model, ModelStatic } from "sequelize";
import { afterAll, describe, expect, it } from "vitest";
import {
  CashAccountModel,
  LedgerAccountModel,
  LedgerEntryModel,
  LedgerTransactionModel,
  ManagementSequenceModel,
  ManagementSettingsModel,
} from "../../src/db/models/index.js";
import { createLedgerRepository } from "../../src/db/repositories/management/ledger.repository.js";
import { TenantGuardError } from "../../src/db/tenant-guard.js";
import { MODEL_REGISTRY } from "../../src/db/tenant-models.js";
import { createLedgerService } from "../../src/modules/ledger/index.js";
import {
  findUngatedManagementRoutes,
  listManagementRoutes,
  MANAGEMENT_AGENT_ROUTES,
  MANAGEMENT_BASE_PATH,
  MANAGEMENT_FEATURE,
} from "../../src/modules/management/management.registry.js";
import { createManagementNumbering } from "../../src/modules/management-settings/index.js";
import { CodedError } from "../../src/shared/http/errors.js";
import { listRoutes, type RouteMeta } from "../../src/shared/http/route-registry.js";
import {
  TenancyError,
  withSuperadminContext,
  withSystemContext,
  withTenantContext,
  type TenancyContext,
} from "../../src/shared/tenancy/index.js";
import { countRows, inContext } from "../../test-utils/db-context.js";
import {
  diffSnapshots,
  snapshotTenant,
  startIsolationWorld,
  type TenantKey,
} from "../../test-utils/isolation-world.js";
import { ROUTE_CASES } from "./cases/route-cases.js";
import { routeKey } from "./engine/cases.js";
import { tenantMarkers } from "./engine/routes-engine.js";

/**
 * GESTION · LIBRO Y CAJA (GM1-05, D47, D48) · SEC-19 (parcial), SEC-20, SEC-22, SEC-23, SEC-35 y SEC-10..13 sobre las tablas del
 * hito: `LedgerAccount`, `LedgerTransaction`, `LedgerEntry`, `CashAccount`, `ManagementSettings`, `ManagementSequence` y la vista
 * `LedgerBalance`. Dos tenants (A y B) con libro, caja, ajustes y numeracion sembrados (`seed.ts`). Las rutas del hito ya las
 * recorre el motor generico de `routes.iso`; aca va lo que ese motor no cubre: el catalogo, el SQL directo con el `app.tenant_id`
 * del otro tenant, el guard del ORM, el acceso fuera de un tenant (D47.5, D20), la inmutabilidad y el balance en la base, el
 * servicio del libro, las rutas de punta a punta y la regla de que TODA ruta de gestion exige la feature (SEC-35).
 *
 * Todo lo que la prueba escribe se revierte (`inContext` termina en ROLLBACK; el servicio, en un `Rollback` forzado), salvo las
 * filas de `TenantFeature` de SEC-35, que se retiran al final de su bloque.
 */
const world = await startIsolationWorld();
const { seed, appClient, migrator } = world;

afterAll(async () => {
  await world.stop();
});

const TENANT_TABLES = [
  "CashAccount",
  "LedgerAccount",
  "LedgerTransaction",
  "LedgerEntry",
  "ManagementSettings",
  "ManagementSequence",
] as const;
const APPEND_ONLY = ["LedgerTransaction", "LedgerEntry"] as const;
type Table = (typeof TENANT_TABLES)[number];

/** Los modelos del hito, tipados como el guard los ve (cualquier modelo de Sequelize). */
const ORM_MODELS = [
  ["CashAccount", CashAccountModel],
  ["LedgerAccount", LedgerAccountModel],
  ["LedgerTransaction", LedgerTransactionModel],
  ["LedgerEntry", LedgerEntryModel],
  ["ManagementSettings", ManagementSettingsModel],
  ["ManagementSequence", ManagementSequenceModel],
] as unknown as readonly (readonly [Table, ModelStatic<Model>])[];

const other = (key: TenantKey): TenantKey => (key === "a" ? "b" : "a");

/** SQLSTATE del error de una operacion (`undefined` si no fallo). */
async function sqlCode(operation: Promise<unknown>): Promise<string | undefined> {
  try {
    await operation;
  } catch (error) {
    return (error as { code?: string }).code ?? "SIN_CODIGO";
  }
  return undefined;
}

/** Corre `fn` como `migrator` (dueño, BYPASSRLS) y siempre revierte. Devuelve el error, si hubo. */
async function asMigratorRolledBack(sql: string, params: unknown[] = []) {
  await migrator.query("BEGIN");
  try {
    await migrator.query(sql, params);
    return undefined;
  } catch (error) {
    return error as { code?: string; constraint?: string; message?: string };
  } finally {
    await migrator.query("ROLLBACK");
  }
}

class Rollback extends Error {}

/** Corre `fn` en el contexto de un tenant y SIEMPRE revierte (el servicio no deja nada en la base de la suite). */
async function peek<T>(tenant: TenantKey, fn: (ctx: TenancyContext) => Promise<T>): Promise<T> {
  let result: T | undefined;
  try {
    await withTenantContext(world.sequelize, seed[tenant].id, async (ctx) => {
      result = await fn(ctx);
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
  return result as T;
}

async function bothSnapshots() {
  return {
    a: await snapshotTenant(migrator, seed.a.id),
    b: await snapshotTenant(migrator, seed.b.id),
  };
}

async function expectUnchanged(before: Awaited<ReturnType<typeof bothSnapshots>>, label: string) {
  const after = await bothSnapshots();
  expect(diffSnapshots(before.a, after.a), `${label}: A cambio`).toEqual([]);
  expect(diffSnapshots(before.b, after.b), `${label}: B cambio`).toEqual([]);
}

const bearer = (token: string): Record<string, string> => ({ Authorization: `Bearer ${token}` });
const MGMT = MANAGEMENT_BASE_PATH;
const FAR_FUTURE = "2999-12-31";
/** Un dia antes del dia del reloj de la suite: nunca futuro ni mas viejo que 62 dias en cualquier huso. */
const YESTERDAY = new Date(world.clock.now().getTime() - 86_400_000).toISOString().slice(0, 10);

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-20 · catalogo de Postgres: las tablas del hito", () => {
  it("la siembra les da filas a las seis tablas y a la vista en AMBOS tenants (si no, las pruebas de abajo serian vacuas)", async () => {
    for (const table of TENANT_TABLES) {
      for (const key of ["a", "b"] as const) {
        const n = await countRows(migrator, table, `"tenantId" = '${seed[key].id}'`);
        expect(n, `${table} de ${key}`).toBeGreaterThan(0);
      }
    }
    for (const key of ["a", "b"] as const) {
      expect(await countRows(migrator, "LedgerBalance", `"tenantId" = '${seed[key].id}'`)).toBe(2);
    }
  });

  it("tenantId NOT NULL, RLS ENABLE + FORCE y solo las politicas esperadas, ninguna para superadmin ni system", async () => {
    for (const table of TENANT_TABLES) {
      const column = await migrator.query<{ is_nullable: string }>(
        `SELECT is_nullable FROM information_schema.columns WHERE table_name = $1 AND column_name = 'tenantId'`,
        [table],
      );
      expect(column.rows[0]?.is_nullable, `${table}.tenantId`).toBe("NO");
      const flags = await migrator.query<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
        `SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = $1 AND relkind = 'r'`,
        [table],
      );
      expect(flags.rows[0], table).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
      const policies = await migrator.query<{
        policyname: string;
        cmd: string;
        qual: string | null;
        with_check: string | null;
      }>(
        `SELECT policyname, cmd, qual, with_check FROM pg_policies WHERE tablename = $1 ORDER BY policyname`,
        [table],
      );
      const names = policies.rows.map((p) => p.policyname);
      if ((APPEND_ONLY as readonly string[]).includes(table)) {
        expect(names, `${table}: politicas`).toEqual([
          "tenant_isolation_insert",
          "tenant_isolation_select",
        ]);
        expect(policies.rows.map((p) => p.cmd).sort(), `${table}: comandos`).toEqual([
          "INSERT",
          "SELECT",
        ]);
      } else {
        expect(names, `${table}: politicas`).toEqual(["tenant_isolation"]);
      }
      // La condicion exige el tenant de la sesion Y que `app.role` este vacio: ni superadmin ni system caben.
      for (const policy of policies.rows) {
        const text = `${policy.qual ?? ""} ${policy.with_check ?? ""}`;
        expect(text, `${table}.${policy.policyname}`).toContain("app.tenant_id");
        expect(text, `${table}.${policy.policyname}`).toContain("app.role");
        expect(text, `${table}.${policy.policyname}`).not.toMatch(/'superadmin'|'system'/);
      }
    }
  });

  it("estan en el MODEL_REGISTRY como `tenant-column` sin ningun permiso fuera de un tenant (D20, D47.5)", () => {
    for (const table of TENANT_TABLES) {
      const entry = MODEL_REGISTRY[table];
      expect(entry.scope, table).toBe("tenant-column");
      for (const flag of [
        "superadminRead",
        "nullInsert",
        "superadminAuditInsert",
        "superadminAuditUpdate",
        "superadminWrite",
        "superadminInsertTypes",
        "superadminRowUpdate",
        "superadminSelf",
        "globalRls",
      ] as const) {
        expect(entry[flag as keyof typeof entry], `${table}.${flag}`).toBeUndefined();
      }
    }
  });

  it("los privilegios del rol app son EXACTOS (append-only: solo SELECT e INSERT; ninguno con DELETE, TRUNCATE, REFERENCES ni TRIGGER)", async () => {
    for (const table of TENANT_TABLES) {
      const granted = (
        await migrator.query<{ privilege_type: string }>(
          `SELECT privilege_type FROM information_schema.role_table_grants WHERE table_name = $1 AND grantee = 'app'`,
          [table],
        )
      ).rows
        .map((r) => r.privilege_type)
        .sort();
      expect(granted, `${table}: privilegios del rol app`).toEqual(
        [...(MODEL_REGISTRY[table].appPrivileges ?? [])].sort(),
      );
    }
    for (const table of APPEND_ONLY) {
      expect(MODEL_REGISTRY[table].appPrivileges, table).toEqual(["SELECT", "INSERT"]);
    }
  });

  it("`readonly` no tiene ningun privilegio sobre las tablas ni sobre la vista", async () => {
    for (const relation of [...TENANT_TABLES, "LedgerBalance"]) {
      const { rows } = await migrator.query<{ select: boolean; insert: boolean; update: boolean }>(
        `SELECT has_table_privilege('readonly', format('%I', $1::text), 'SELECT') AS "select",
                has_table_privilege('readonly', format('%I', $1::text), 'INSERT') AS "insert",
                has_table_privilege('readonly', format('%I', $1::text), 'UPDATE') AS "update"`,
        [relation],
      );
      expect(rows[0], relation).toEqual({ select: false, insert: false, update: false });
    }
  });

  it("LedgerBalance es una vista `security_invoker` de solo lectura, y ninguna tabla guarda un saldo (INV-04)", async () => {
    const view = await migrator.query<{ relkind: string; reloptions: string[] | null }>(
      `SELECT relkind, reloptions FROM pg_class WHERE relname = 'LedgerBalance'`,
    );
    expect(view.rows[0]?.relkind).toBe("v");
    expect(view.rows[0]?.reloptions).toContain("security_invoker=true");
    const privileges = (
      await migrator.query<{ privilege_type: string }>(
        `SELECT privilege_type FROM information_schema.role_table_grants WHERE table_name = 'LedgerBalance' AND grantee = 'app'`,
      )
    ).rows.map((r) => r.privilege_type);
    expect(privileges).toEqual(["SELECT"]);
    await inContext(appClient, { tenantId: seed.a.id }, async (c) => {
      expect(
        await sqlCode(
          c.query(
            `INSERT INTO "LedgerBalance" ("tenantId","accountId","currency","debitTotal","creditTotal","balance")
             VALUES ($1,$2,'ARS',1,1,0)`,
            [seed.a.id, seed.a.ledgerAccountId],
          ),
        ),
        // 42501: sin privilegio de INSERT. 55000: la vista agrega, no es actualizable. Cualquiera de las dos la deja cerrada.
      ).toMatch(/^(42501|55000)$/);
    });
    const stored = await migrator.query<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = ANY($1)
          AND column_name ~* '(balance|saldo|total)' AND column_name <> 'normalBalance'`,
      [[...TENANT_TABLES]],
    );
    expect(stored.rows, "ninguna columna guarda un saldo o un total").toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-10 / SEC-20 · el tenant B no lee ni escribe filas de A por SQL con app.tenant_id de B (y viceversa)", () => {
  const minimalInsert: Record<
    Table,
    (tenant: TenantKey, victim: TenantKey) => [string, unknown[]]
  > = {
    CashAccount: (_t, v) => [
      `INSERT INTO "CashAccount" ("tenantId","name","kind","custody","currency") VALUES ($1,'Caja cruzada','cash','third_party','ARS')`,
      [seed[v].id],
    ],
    LedgerAccount: (_t, v) => [
      `INSERT INTO "LedgerAccount" ("tenantId","code","type","normalBalance","currency") VALUES ($1,'3.1','equity','credit','ARS')`,
      [seed[v].id],
    ],
    LedgerTransaction: (_t, v) => [
      `INSERT INTO "LedgerTransaction" ("tenantId","kind","occurredOn","sourceType","sourceId","idempotencyKey")
       VALUES ($1,'lease_payment','2026-11-27','lease_payment',gen_random_uuid(),$2)`,
      [seed[v].id, `iso:cross:${randomUUID()}`],
    ],
    LedgerEntry: (_t, v) => [
      `INSERT INTO "LedgerEntry" ("tenantId","transactionId","lineNo","accountId","direction","amount","currency")
       VALUES ($1,$2,9,$3,'debit',1,'ARS')`,
      [seed[v].id, seed[v].ledgerTransactionId, seed[v].ledgerAccountId],
    ],
    ManagementSettings: (_t, v) => [
      `INSERT INTO "ManagementSettings" ("tenantId") VALUES ($1)`,
      [seed[v].id],
    ],
    ManagementSequence: (_t, v) => [
      `INSERT INTO "ManagementSequence" ("tenantId","name") VALUES ($1,'settlement')`,
      [seed[v].id],
    ],
  };

  const updates: Partial<Record<Table, string>> = {
    CashAccount: `UPDATE "CashAccount" SET "isActive" = false WHERE "tenantId" = $1`,
    LedgerAccount: `UPDATE "LedgerAccount" SET "isActive" = false WHERE "tenantId" = $1`,
    ManagementSettings: `UPDATE "ManagementSettings" SET "agentsCanCollect" = true WHERE "tenantId" = $1`,
    ManagementSequence: `UPDATE "ManagementSequence" SET "lastValue" = "lastValue" + 1 WHERE "tenantId" = $1`,
  };

  for (const [mine, theirs] of [
    ["b", "a"],
    ["a", "b"],
  ] as const) {
    describe(`con app.tenant_id de ${mine.toUpperCase()}`, () => {
      it(
        "SELECT: solo ve filas propias (y todas las propias), nunca una de " + theirs.toUpperCase(),
        async () => {
          for (const table of TENANT_TABLES) {
            await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
              const { rows } = await c.query<{ tenantId: string }>(
                `SELECT "tenantId" FROM "${table}"`,
              );
              expect(rows.length, `${table}: filas visibles`).toBe(
                await countRows(migrator, table, `"tenantId" = '${seed[mine].id}'`),
              );
              expect(
                rows.every((row) => row.tenantId === seed[mine].id),
                `${table}: solo del tenant ${mine}`,
              ).toBe(true);
              expect(
                await countRows(c, table, `"tenantId" = '${seed[theirs].id}'`),
                `${table} ajeno`,
              ).toBe(0);
            });
          }
        },
      );

      it("SELECT por ID de una fila ajena: 0 filas (ni existe ni no existe)", async () => {
        await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
          const foreign = seed[theirs];
          expect(
            await countRows(c, "LedgerTransaction", `"id" = '${foreign.ledgerTransactionId}'`),
          ).toBe(0);
          expect(
            await countRows(c, "LedgerEntry", `"transactionId" = '${foreign.ledgerTransactionId}'`),
          ).toBe(0);
          expect(await countRows(c, "LedgerAccount", `"id" = '${foreign.ledgerAccountId}'`)).toBe(
            0,
          );
          expect(await countRows(c, "CashAccount", `"id" = '${foreign.cashAccountId}'`)).toBe(0);
          expect(
            await countRows(c, "LedgerBalance", `"accountId" = '${foreign.ledgerAccountId}'`),
          ).toBe(0);
        });
      });

      it("INSERT con el tenantId del otro: rechazado y sin filas nuevas", async () => {
        const before = await bothSnapshots();
        for (const table of TENANT_TABLES) {
          const [sql, params] = minimalInsert[table](mine, theirs);
          await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
            const code = await sqlCode(c.query(sql, params));
            // 42501: la politica WITH CHECK. 23514: el sellado del movimiento, que no ve el asiento ajeno bajo RLS.
            expect(["42501", "23514"], `${table}: se rechaza (SQLSTATE ${String(code)})`).toContain(
              code,
            );
          });
        }
        await expectUnchanged(before, "INSERT cruzado");
      });

      it("UPDATE de filas ajenas: 0 filas afectadas; DELETE y TRUNCATE de cualquiera: 42501", async () => {
        const before = await bothSnapshots();
        for (const [table, sql] of Object.entries(updates)) {
          await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
            const foreign = await c.query(sql, [seed[theirs].id]);
            expect(foreign.rowCount, `${table}: UPDATE ajeno`).toBe(0);
            // Control de que la sentencia es valida: con el tenant propio SI afecta (y se revierte).
            const own = await c.query(sql, [seed[mine].id]);
            expect(own.rowCount, `${table}: UPDATE propio`).toBeGreaterThan(0);
          });
        }
        for (const table of TENANT_TABLES) {
          await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
            expect(await sqlCode(c.query(`DELETE FROM "${table}"`)), `${table}: DELETE`).toBe(
              "42501",
            );
          });
          await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
            expect(await sqlCode(c.query(`TRUNCATE "${table}"`)), `${table}: TRUNCATE`).toBe(
              "42501",
            );
          });
        }
        await expectUnchanged(before, "UPDATE/DELETE/TRUNCATE");
      });

      it("referencias cruzadas: ni una cuenta ni un asiento ni una caja del otro tenant se pueden referenciar (FK compuestas)", async () => {
        const foreign = seed[theirs];
        await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
          // Cuenta contable de la caja ajena.
          expect(
            await sqlCode(
              c.query(
                `INSERT INTO "LedgerAccount" ("tenantId","code","type","normalBalance","currency","cashAccountId")
                 VALUES ($1,'1.1','asset','debit','ARS',$2)`,
                [seed[mine].id, foreign.cashAccountId],
              ),
            ),
          ).toBe("23503");
        });
        await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
          // Asiento propio con un movimiento sobre una cuenta ajena.
          const tx = await c.query<{ id: string }>(
            `INSERT INTO "LedgerTransaction" ("tenantId","kind","occurredOn","sourceType","sourceId","idempotencyKey")
             VALUES ($1,'lease_payment','2026-11-27','lease_payment',gen_random_uuid(),$2) RETURNING "id"`,
            [seed[mine].id, `iso:fk:${randomUUID()}`],
          );
          expect(
            await sqlCode(
              c.query(
                `INSERT INTO "LedgerEntry" ("tenantId","transactionId","lineNo","accountId","direction","amount","currency")
                 VALUES ($1,$2,1,$3,'debit',100,'ARS')`,
                [seed[mine].id, tx.rows[0]!.id, foreign.ledgerAccountId],
              ),
            ),
          ).toBe("23503");
        });
      });
    });
  }

  it("SEC-10 · sin app.tenant_id (o vacio) el rol app no ve ninguna fila de las seis tablas ni de la vista, ni escribe", async () => {
    for (const relation of [...TENANT_TABLES, "LedgerBalance"]) {
      for (const ctx of [null, { tenantId: "" }]) {
        await inContext(appClient, ctx, async (c) => {
          expect(await countRows(c, relation), `${relation} ${JSON.stringify(ctx)}`).toBe(0);
        });
      }
    }
    for (const table of TENANT_TABLES) {
      const [sql, params] = minimalInsert[table]("a", "a");
      await inContext(appClient, null, async (c) => {
        const code = await sqlCode(c.query(sql, params));
        // 42501: WITH CHECK. 23514: el sellado del movimiento (no ve el asiento sin tenant).
        expect(code, `${table}: INSERT sin tenant`).toBe(
          table === "LedgerEntry" ? "23514" : "42501",
        );
      });
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("LedgerBalance · la vista hereda la RLS del que consulta (INV-04)", () => {
  it("cada tenant ve solo los saldos de SUS cuentas, con el monto sembrado de SU asiento", async () => {
    for (const key of ["a", "b"] as const) {
      await inContext(appClient, { tenantId: seed[key].id }, async (c) => {
        const { rows } = await c.query<{ tenantId: string; accountId: string; balance: string }>(
          `SELECT "tenantId","accountId","balance"::text AS balance FROM "LedgerBalance"`,
        );
        expect(rows).toHaveLength(2);
        expect(rows.every((r) => r.tenantId === seed[key].id)).toBe(true);
        expect(rows.map((r) => r.accountId)).not.toContain(seed[other(key)].ledgerAccountId);
        expect(rows.map((r) => Number(r.balance))).toEqual([
          seed[key].ledgerAmount,
          seed[key].ledgerAmount,
        ]);
      });
    }
  });

  it("el saldo de la vista coincide con la suma de los movimientos crudos del tenant", async () => {
    for (const key of ["a", "b"] as const) {
      const { rows } = await migrator.query<{ ok: boolean }>(
        `SELECT (b."balance" = CASE WHEN a."normalBalance" = 'debit' THEN t.debits - t.credits ELSE t.credits - t.debits END)
                AND b."debitTotal" = t.debits AND b."creditTotal" = t.credits AS ok
           FROM "LedgerBalance" b
           JOIN "LedgerAccount" a ON a."id" = b."accountId" AND a."tenantId" = b."tenantId"
           CROSS JOIN LATERAL (
             SELECT COALESCE(sum(e."amount") FILTER (WHERE e."direction" = 'debit'), 0) AS debits,
                    COALESCE(sum(e."amount") FILTER (WHERE e."direction" = 'credit'), 0) AS credits
               FROM "LedgerEntry" e WHERE e."accountId" = a."id" AND e."tenantId" = a."tenantId") t
          WHERE b."tenantId" = $1`,
        [seed[key].id],
      );
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((r) => r.ok)).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-19 (parcial) / D20 / D47.5 · el superadmin y `system` no leen ni escriben el libro, la caja ni los ajustes", () => {
  const contexts = [
    { name: "superadmin", ctx: { role: "superadmin" as const } },
    { name: "superadmin + tenant_id", ctx: { role: "superadmin" as const, tenantId: seed.a.id } },
    {
      name: "superadmin + audit_tenant_id",
      ctx: { role: "superadmin" as const, auditTenantId: seed.a.id },
    },
    {
      name: "superadmin + audit_tenant_id + user_id",
      ctx: { role: "superadmin" as const, auditTenantId: seed.a.id, userId: seed.superadminId },
    },
    { name: "system", ctx: { role: "system" as const } },
    { name: "system + tenant_id", ctx: { role: "system" as const, tenantId: seed.a.id } },
  ];

  it("0 filas en las seis tablas y en la vista, aunque A y B tengan datos", async () => {
    for (const { name, ctx } of contexts) {
      await inContext(appClient, ctx, async (c) => {
        for (const relation of [...TENANT_TABLES, "LedgerBalance"]) {
          expect(await countRows(c, relation), `${relation} visible para ${name}`).toBe(0);
        }
      });
    }
  });

  it("no pueden insertar (42501), ni actualizar (42501 o 0 filas), ni borrar, ni vaciar", async () => {
    const before = await bothSnapshots();
    const updates = [
      `UPDATE "CashAccount" SET "isActive" = false`,
      `UPDATE "LedgerAccount" SET "isActive" = false`,
      `UPDATE "ManagementSettings" SET "agentsCanCollect" = true`,
      `UPDATE "ManagementSequence" SET "lastValue" = 99`,
      `UPDATE "LedgerTransaction" SET "reasonCode" = NULL`,
      `UPDATE "LedgerEntry" SET "amount" = 1`,
    ];
    const inserts: [string, unknown[]][] = [
      [
        `INSERT INTO "CashAccount" ("tenantId","name","kind","custody","currency") VALUES ($1,'Caja del backoffice','cash','third_party','ARS')`,
        [seed.a.id],
      ],
      [`INSERT INTO "ManagementSettings" ("tenantId") VALUES ($1)`, [randomUUID()]],
      [`INSERT INTO "ManagementSequence" ("tenantId","name") VALUES ($1,'contract')`, [seed.a.id]],
      [
        `INSERT INTO "LedgerAccount" ("tenantId","code","type","normalBalance","currency") VALUES ($1,'3.1','equity','credit','ARS')`,
        [seed.a.id],
      ],
      [
        `INSERT INTO "LedgerTransaction" ("tenantId","kind","occurredOn","sourceType","sourceId","idempotencyKey")
         VALUES ($1,'lease_payment','2026-11-27','lease_payment',gen_random_uuid(),$2)`,
        [seed.a.id, `iso:admin:${randomUUID()}`],
      ],
    ];
    for (const role of ["superadmin", "system"] as const) {
      const ctx = { role, tenantId: seed.a.id };
      for (const [sql, params] of inserts) {
        await inContext(appClient, ctx, async (c) => {
          expect(await sqlCode(c.query(sql, params)), `${role}: ${sql.slice(0, 40)}`).toBe("42501");
        });
      }
      for (const sql of updates) {
        await inContext(appClient, ctx, async (c) => {
          const outcome = await c
            .query(sql)
            .then((r) => `filas:${String(r.rowCount)}`)
            .catch((e: { code?: string }) => e.code);
          expect(
            ["filas:0", "42501"],
            `${role}: ${sql.slice(0, 40)} -> ${String(outcome)}`,
          ).toContain(outcome);
        });
      }
      for (const table of TENANT_TABLES) {
        await inContext(appClient, ctx, async (c) => {
          expect(await sqlCode(c.query(`DELETE FROM "${table}"`)), `${role}: DELETE ${table}`).toBe(
            "42501",
          );
        });
        await inContext(appClient, ctx, async (c) => {
          expect(await sqlCode(c.query(`TRUNCATE "${table}"`)), `${role}: TRUNCATE ${table}`).toBe(
            "42501",
          );
        });
      }
    }
    await expectUnchanged(before, "superadmin y system");
  });

  it("el guard del ORM los frena antes de llegar a la base: ningun modelo del hito se abre con system ni con superadmin", async () => {
    const models = ORM_MODELS.map(([, model]) => model);
    for (const model of models) {
      await expect(
        withSystemContext(world.sequelize, () => model.findAll({ where: { tenantId: seed.a.id } })),
        `system · ${model.tableName}`,
      ).rejects.toBeInstanceOf(TenantGuardError);
      await expect(
        withSuperadminContext(world.sequelize, () =>
          model.findAll({ where: { tenantId: seed.a.id } }),
        ),
        `superadmin · ${model.tableName}`,
      ).rejects.toBeInstanceOf(TenantGuardError);
    }
  });

  it("el servicio del libro y la numeracion se niegan a correr fuera de un tenant", async () => {
    const ledger = createLedgerService({
      repository: createLedgerRepository(world.sequelize),
      clock: world.clock,
    });
    const numbering = createManagementNumbering(world.sequelize);
    for (const run of [withSystemContext, withSuperadminContext]) {
      await expect(run(world.sequelize, (ctx) => ledger.balances(ctx))).rejects.toBeInstanceOf(
        TenancyError,
      );
      await expect(
        run(world.sequelize, (ctx) => ledger.getTransaction(ctx, seed.a.ledgerTransactionId)),
      ).rejects.toBeInstanceOf(TenancyError);
      await expect(
        run(world.sequelize, (ctx) => ledger.trialBalance(ctx, { asOf: FAR_FUTURE })),
      ).rejects.toBeInstanceOf(TenancyError);
      await expect(
        run(world.sequelize, (ctx) => numbering.nextNumber(ctx, "receipt")),
      ).rejects.toThrow();
    }
  });

  it("las rutas de gestion no atienden al superadmin (surface panel): 401/403 y ni un dato del libro", async () => {
    const token = world.superadminToken();
    const routes = listManagementRoutes(world.buildApp().registry);
    expect(routes.length).toBeGreaterThan(0);
    for (const route of routes) {
      const url = urlOf(route, { id: seed.a.ledgerTransactionId });
      const res = await send(world.app, route.method, url, bearer(token));
      expect([401, 403], `${routeKey(route)} -> ${String(res.status)}`).toContain(res.status);
      for (const marker of [...tenantMarkers(world, "a"), ...tenantMarkers(world, "b")]) {
        expect(res.text, routeKey(route)).not.toContain(marker);
      }
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-22 · el libro es append-only (privilegios, RLS y disparadores)", () => {
  it("con el rol app: UPDATE, DELETE y TRUNCATE de LedgerTransaction y LedgerEntry fallan con 42501", async () => {
    const before = await bothSnapshots();
    const statements: Record<(typeof APPEND_ONLY)[number], string[]> = {
      LedgerTransaction: [
        `UPDATE "LedgerTransaction" SET "reasonCode" = NULL WHERE "tenantId" = $1`,
        `UPDATE "LedgerTransaction" SET "occurredOn" = '2000-01-01' WHERE "id" = '${seed.a.ledgerTransactionId}'`,
        `DELETE FROM "LedgerTransaction" WHERE "tenantId" = $1`,
        `TRUNCATE "LedgerTransaction"`,
      ],
      LedgerEntry: [
        `UPDATE "LedgerEntry" SET "amount" = 1 WHERE "tenantId" = $1`,
        `UPDATE "LedgerEntry" SET "direction" = 'credit' WHERE "tenantId" = $1`,
        `DELETE FROM "LedgerEntry" WHERE "tenantId" = $1`,
        `TRUNCATE "LedgerEntry"`,
      ],
    };
    for (const [table, list] of Object.entries(statements)) {
      for (const sql of list) {
        await inContext(appClient, { tenantId: seed.a.id }, async (c) => {
          const params = sql.includes("$1") ? [seed.a.id] : [];
          expect(await sqlCode(c.query(sql, params)), `${table}: ${sql.slice(0, 50)}`).toBe(
            "42501",
          );
        });
      }
    }
    await expectUnchanged(before, "append-only con el rol app");
  });

  it("con migrator (dueño, BYPASSRLS): los disparadores lanzan igual ante UPDATE, DELETE y TRUNCATE", async () => {
    const before = await bothSnapshots();
    for (const table of APPEND_ONLY) {
      for (const sql of [
        `UPDATE "${table}" SET "tenantId" = "tenantId"`,
        `DELETE FROM "${table}"`,
        `TRUNCATE "${table}" CASCADE`,
      ]) {
        const error = await asMigratorRolledBack(sql);
        expect(error?.code, `${table}: ${sql}`).toBe("23001");
        expect(error?.constraint, `${table}: ${sql}`).toBe(`${table}_append_only`);
      }
    }
    await expectUnchanged(before, "append-only con migrator");
  });

  it("LedgerAccount y CashAccount: solo cambian `isActive` y el nombre; el resto lo rechaza el disparador", async () => {
    await inContext(appClient, { tenantId: seed.a.id }, async (c) => {
      expect(
        (
          await c.query(`UPDATE "LedgerAccount" SET "isActive" = false WHERE "id" = $1`, [
            seed.a.ledgerAccountId,
          ])
        ).rowCount,
      ).toBe(1);
      expect(
        (
          await c.query(`UPDATE "CashAccount" SET "name" = 'Otro nombre' WHERE "id" = $1`, [
            seed.a.cashAccountId,
          ])
        ).rowCount,
      ).toBe(1);
    });
    const forbidden: [string, string, unknown[]][] = [
      [
        "LedgerAccount",
        `UPDATE "LedgerAccount" SET "code" = '1.2' WHERE "id" = $1`,
        [seed.a.ledgerAccountId],
      ],
      [
        "LedgerAccount",
        `UPDATE "LedgerAccount" SET "currency" = 'USD' WHERE "id" = $1`,
        [seed.a.ledgerAccountId],
      ],
      [
        "LedgerAccount",
        `UPDATE "LedgerAccount" SET "tenantId" = $2 WHERE "id" = $1`,
        [seed.a.ledgerAccountId, seed.b.id],
      ],
      [
        "CashAccount",
        `UPDATE "CashAccount" SET "currency" = 'USD' WHERE "id" = $1`,
        [seed.a.cashAccountId],
      ],
      [
        "CashAccount",
        `UPDATE "CashAccount" SET "custody" = 'own' WHERE "id" = $1`,
        [seed.a.cashAccountId],
      ],
      [
        "CashAccount",
        `UPDATE "CashAccount" SET "tenantId" = $2 WHERE "id" = $1`,
        [seed.a.cashAccountId, seed.b.id],
      ],
    ];
    for (const [table, sql, params] of forbidden) {
      await inContext(appClient, { tenantId: seed.a.id }, async (c) => {
        const code = await sqlCode(c.query(sql, params));
        // 23514: el disparador de columnas inmutables. 42501: la politica de UPDATE al querer mover la fila a otro tenant.
        expect(["23514", "42501"], `${table}: ${sql.slice(0, 60)} -> ${String(code)}`).toContain(
          code,
        );
      });
    }
  });
});

describe("SEC-23 · la base rechaza un asiento que no balancea (trigger diferido y sellado)", () => {
  async function accountIds(tenant: TenantKey, c: Client) {
    const income = (
      await c.query<{ id: string }>(
        `SELECT "id" FROM "LedgerAccount" WHERE "tenantId" = $1 AND "code" = '4.1'`,
        [seed[tenant].id],
      )
    ).rows[0]!.id;
    return { cash: seed[tenant].ledgerAccountId, income };
  }

  /** Inserta un asiento y sus movimientos (en UNA transaccion) y fuerza la verificacion del balance. */
  async function postRaw(
    c: Client,
    tenant: TenantKey,
    entries: {
      account: string;
      direction: "debit" | "credit";
      amount: number;
      currency?: string;
    }[],
  ): Promise<void> {
    const tx = await c.query<{ id: string }>(
      `INSERT INTO "LedgerTransaction" ("tenantId","kind","occurredOn","sourceType","sourceId","idempotencyKey")
       VALUES ($1,'lease_payment','2026-11-27','lease_payment',gen_random_uuid(),$2) RETURNING "id"`,
      [seed[tenant].id, `iso:raw:${randomUUID()}`],
    );
    let line = 0;
    for (const e of entries) {
      line += 1;
      await c.query(
        `INSERT INTO "LedgerEntry" ("tenantId","transactionId","lineNo","accountId","direction","amount","currency")
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          seed[tenant].id,
          tx.rows[0]!.id,
          line,
          e.account,
          e.direction,
          e.amount,
          e.currency ?? "ARS",
        ],
      );
    }
    await c.query(`SET CONSTRAINTS ALL IMMEDIATE`);
  }

  for (const tenant of ["a", "b"] as const) {
    describe(`tenant ${tenant.toUpperCase()}`, () => {
      const run = (build: (ids: { cash: string; income: string }, c: Client) => Promise<void>) =>
        inContext(appClient, { tenantId: seed[tenant].id }, async (c) => {
          const ids = await accountIds(tenant, c);
          return sqlCode(build(ids, c));
        });

      it("control: un asiento balanceado de dos movimientos SI se acepta", async () => {
        const code = await run((ids, c) =>
          postRaw(c, tenant, [
            { account: ids.cash, direction: "debit", amount: 500 },
            { account: ids.income, direction: "credit", amount: 500 },
          ]),
        );
        expect(code).toBeUndefined();
      });

      it("debitos distintos de creditos, un solo movimiento, un solo lado o un encabezado sin movimientos: 23514", async () => {
        const cases: [
          string,
          (ids: { cash: string; income: string }, c: Client) => Promise<void>,
        ][] = [
          [
            "desbalanceado",
            (ids, c) =>
              postRaw(c, tenant, [
                { account: ids.cash, direction: "debit", amount: 500 },
                { account: ids.income, direction: "credit", amount: 499 },
              ]),
          ],
          [
            "un solo movimiento",
            (ids, c) =>
              postRaw(c, tenant, [{ account: ids.cash, direction: "debit", amount: 500 }]),
          ],
          [
            "solo debitos",
            (ids, c) =>
              postRaw(c, tenant, [
                { account: ids.cash, direction: "debit", amount: 500 },
                { account: ids.income, direction: "debit", amount: 500 },
              ]),
          ],
          ["sin movimientos", (_ids, c) => postRaw(c, tenant, [])],
        ];
        for (const [name, build] of cases) {
          expect(await run(build), name).toBe("23514");
        }
      });

      it("la suma total en pesos y dolares da cero pero NINGUNA moneda balancea: 23514", async () => {
        const code = await run(async (ids, c) => {
          const usd = (
            await c.query<{ id: string }>(
              `INSERT INTO "LedgerAccount" ("tenantId","code","type","normalBalance","currency")
               VALUES ($1,'4.1','income','credit','USD') RETURNING "id"`,
              [seed[tenant].id],
            )
          ).rows[0]!.id;
          await postRaw(c, tenant, [
            { account: ids.cash, direction: "debit", amount: 700, currency: "ARS" },
            { account: usd, direction: "credit", amount: 700, currency: "USD" },
          ]);
        });
        expect(code).toBe("23514");
      });

      it("monto cero o negativo: 23514; moneda del movimiento distinta de la de su cuenta: 23503", async () => {
        for (const amount of [0, -5]) {
          const code = await run((ids, c) =>
            postRaw(c, tenant, [
              { account: ids.cash, direction: "debit", amount },
              { account: ids.income, direction: "credit", amount },
            ]),
          );
          expect(code, `monto ${String(amount)}`).toBe("23514");
        }
        const mismatch = await run((ids, c) =>
          postRaw(c, tenant, [
            { account: ids.cash, direction: "debit", amount: 5, currency: "USD" },
            { account: ids.income, direction: "credit", amount: 5, currency: "USD" },
          ]),
        );
        expect(mismatch).toBe("23503");
      });

      it("no se agregan movimientos a un asiento ya confirmado, aunque queden balanceados (sellado)", async () => {
        await inContext(appClient, { tenantId: seed[tenant].id }, async (c) => {
          const ids = await accountIds(tenant, c);
          const error = await c
            .query(
              `INSERT INTO "LedgerEntry" ("tenantId","transactionId","lineNo","accountId","direction","amount","currency")
               VALUES ($1,$2,50,$3,'debit',10,'ARS'), ($1,$2,51,$4,'credit',10,'ARS')`,
              [seed[tenant].id, seed[tenant].ledgerTransactionId, ids.cash, ids.income],
            )
            .then(() => undefined)
            .catch((e: { code?: string; constraint?: string }) => e);
          expect(error?.code).toBe("23514");
          expect(error?.constraint).toBe("LedgerEntry_sealed_check");
        });
      });
    });
  }
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-20 · el guard del ORM en los modelos del hito", () => {
  const MODELS = ORM_MODELS;

  it("una consulta sin tenantId, o con el de otro tenant, lanza TenantGuardError (lectura, conteo, update y destroy)", async () => {
    await withTenantContext(world.sequelize, seed.a.id, async () => {
      for (const [name, model] of MODELS) {
        await expect(model.findAll({}), `${name}: findAll sin tenantId`).rejects.toBeInstanceOf(
          TenantGuardError,
        );
        await expect(
          model.findAll({ where: { tenantId: seed.b.id } }),
          `${name}: findAll de B`,
        ).rejects.toBeInstanceOf(TenantGuardError);
        await expect(model.count({}), `${name}: count sin tenantId`).rejects.toBeInstanceOf(
          TenantGuardError,
        );
        await expect(
          model.findOne({ where: { tenantId: seed.b.id } }),
          `${name}: findOne de B`,
        ).rejects.toBeInstanceOf(TenantGuardError);
        await expect(
          model.destroy({ where: {} }),
          `${name}: destroy sin tenantId`,
        ).rejects.toBeInstanceOf(TenantGuardError);
      }
      await expect(
        CashAccountModel.update({ isActive: false }, { where: { id: seed.b.cashAccountId } }),
      ).rejects.toBeInstanceOf(TenantGuardError);
      await expect(
        CashAccountModel.create({
          tenantId: seed.b.id,
          name: "Cruzada",
          kind: "cash",
          custody: "third_party",
          currency: "ARS",
        }),
      ).rejects.toBeInstanceOf(TenantGuardError);
    });
  });

  it("con su tenantId, A recupera todas sus filas y solo las suyas", async () => {
    await withTenantContext(world.sequelize, seed.a.id, async () => {
      for (const [name, model] of MODELS) {
        const rows = await model.findAll({ where: { tenantId: seed.a.id } });
        expect(rows.length, name).toBe(
          await countRows(migrator, name, `"tenantId" = '${seed.a.id}'`),
        );
        expect(
          rows.every((r) => r.get("tenantId") === seed.a.id),
          name,
        ).toBe(true);
      }
    });
  });

  it("fuera de un contexto no hay consulta posible", async () => {
    for (const [name, model] of MODELS) {
      await expect(model.findAll({ where: { tenantId: seed.a.id } }), name).rejects.toThrow();
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-20 · el servicio del libro y la numeracion no cruzan tenants (recurso ajeno = 404)", () => {
  const ledger = createLedgerService({
    repository: createLedgerRepository(world.sequelize),
    clock: world.clock,
  });
  const notFoundCode = async (promise: Promise<unknown>): Promise<string> => {
    try {
      await promise;
    } catch (error) {
      return error instanceof CodedError
        ? `${String(error.statusCode)} ${error.code}`
        : `OTRO:${String(error)}`;
    }
    return "SIN ERROR";
  };

  for (const [mine, theirs] of [
    ["b", "a"],
    ["a", "b"],
  ] as const) {
    it(`con el contexto de ${mine.toUpperCase()}: todo lo de ${theirs.toUpperCase()} responde 404 igual que un ID inexistente`, async () => {
      const foreign = seed[theirs];
      const before = await bothSnapshots();
      const fakeId = randomUUID();
      const attempts: [
        string,
        (ctx: TenancyContext) => Promise<unknown>,
        (ctx: TenancyContext) => Promise<unknown>,
      ][] = [
        [
          "getTransaction",
          (ctx) => ledger.getTransaction(ctx, foreign.ledgerTransactionId),
          (ctx) => ledger.getTransaction(ctx, fakeId),
        ],
        [
          "reverseTransaction",
          (ctx) =>
            ledger.reverseTransaction(ctx, {
              transactionId: foreign.ledgerTransactionId,
              reasonCode: "other",
              createdBy: null,
            }),
          (ctx) =>
            ledger.reverseTransaction(ctx, {
              transactionId: fakeId,
              reasonCode: "other",
              createdBy: null,
            }),
        ],
        [
          "accountMovements",
          (ctx) =>
            ledger.accountMovements(
              ctx,
              foreign.ledgerAccountId,
              LedgerMovementsQuerySchema.parse({}),
            ),
          (ctx) => ledger.accountMovements(ctx, fakeId, LedgerMovementsQuerySchema.parse({})),
        ],
        [
          "ensureAccount con la caja ajena",
          (ctx) =>
            ledger.ensureAccount(ctx, {
              code: "1.1",
              currency: "ARS",
              cashAccountId: foreign.cashAccountId,
            }),
          (ctx) =>
            ledger.ensureAccount(ctx, { code: "1.1", currency: "ARS", cashAccountId: fakeId }),
        ],
        [
          "postTransaction sobre cuentas ajenas",
          (ctx) =>
            ledger.postTransaction(ctx, {
              kind: "lease_payment",
              occurredOn: YESTERDAY,
              source: { type: "lease_payment", id: randomUUID() },
              idempotencyKey: `iso:svc:${randomUUID()}`,
              entries: [
                {
                  accountId: foreign.ledgerAccountId,
                  direction: "debit",
                  amount: 100n,
                  currency: "ARS",
                },
                {
                  accountId: foreign.ledgerAccountId,
                  direction: "credit",
                  amount: 100n,
                  currency: "ARS",
                },
              ],
              createdBy: null,
            }),
          (ctx) =>
            ledger.postTransaction(ctx, {
              kind: "lease_payment",
              occurredOn: YESTERDAY,
              source: { type: "lease_payment", id: randomUUID() },
              idempotencyKey: `iso:svc:${randomUUID()}`,
              entries: [
                { accountId: fakeId, direction: "debit", amount: 100n, currency: "ARS" },
                { accountId: fakeId, direction: "credit", amount: 100n, currency: "ARS" },
              ],
              createdBy: null,
            }),
        ],
      ];
      for (const [name, againstForeign, againstFake] of attempts) {
        const foreignOutcome = await peek(mine, (ctx) => notFoundCode(againstForeign(ctx)));
        const fakeOutcome = await peek(mine, (ctx) => notFoundCode(againstFake(ctx)));
        expect(foreignOutcome, name).toBe("404 NOT_FOUND");
        expect(foreignOutcome, `${name}: igual que un ID inexistente`).toBe(fakeOutcome);
      }
      await expectUnchanged(before, "servicio del libro");
    });

    it(`con el contexto de ${mine.toUpperCase()}: el listado, los saldos y el balance de comprobacion traen solo lo propio`, async () => {
      const own = seed[mine];
      const foreign = seed[theirs];
      const listed = await peek(mine, (ctx) =>
        ledger.listTransactions(ctx, LedgerTransactionListQuerySchema.parse({})),
      );
      expect(listed.total).toBe(1);
      expect(listed.items.map((t) => t.id)).toEqual([own.ledgerTransactionId]);
      const balances = await peek(mine, (ctx) => ledger.balances(ctx));
      expect(balances.map((b) => b.accountId)).not.toContain(foreign.ledgerAccountId);
      expect(balances.map((b) => b.balance)).toEqual([own.ledgerAmount, own.ledgerAmount]);
      const trial = await peek(mine, (ctx) => ledger.trialBalance(ctx, { asOf: FAR_FUTURE }));
      expect(trial.currencies).toHaveLength(1);
      expect(trial.currencies[0]).toMatchObject({
        currency: "ARS",
        totalDebitBalance: own.ledgerAmount,
        totalCreditBalance: own.ledgerAmount,
        balanced: true,
      });
    });
  }

  it("ManagementSequence: la numeracion de un tenant no avanza la del otro, y un rollback no consume el numero", async () => {
    const numbering = createManagementNumbering(world.sequelize);
    const lastValue = async (key: TenantKey): Promise<number> =>
      Number(
        (
          await migrator.query<{ v: number }>(
            `SELECT "lastValue" AS v FROM "ManagementSequence" WHERE "tenantId" = $1 AND "name" = 'receipt'`,
            [seed[key].id],
          )
        ).rows[0]!.v,
      );
    const [a0, b0] = [await lastValue("a"), await lastValue("b")];
    const nextA = await peek("a", (ctx) =>
      numbering.nextNumber(ctx, ManagementSequenceNameSchema.parse("receipt")),
    );
    const nextB = await peek("b", (ctx) => numbering.nextNumber(ctx, "receipt"));
    expect(nextA).toBe(a0 + 1);
    expect(nextB).toBe(b0 + 1);
    // `peek` revirtio: nada se consumio en ninguno de los dos.
    expect([await lastValue("a"), await lastValue("b")]).toEqual([a0, b0]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-01 · las rutas del libro y los ajustes, de punta a punta con tokens de dos tenants", () => {
  const TX = `${MGMT}/ledger/transactions`;

  for (const [mine, theirs] of [
    ["a", "b"],
    ["b", "a"],
  ] as const) {
    it(`el asiento de ${theirs.toUpperCase()} pedido por ${mine.toUpperCase()} da el MISMO 404 que un ID inexistente, sin una marca del otro`, async () => {
      const token = world.panelToken(mine, "owner");
      const foreign = await send(
        world.app,
        "get",
        `${TX}/${seed[theirs].ledgerTransactionId}`,
        bearer(token),
      );
      const missing = await send(world.app, "get", `${TX}/${randomUUID()}`, bearer(token));
      expect(foreign.status).toBe(404);
      expect(missing.status).toBe(404);
      expect(foreign.body).toEqual(missing.body);
      for (const marker of tenantMarkers(world, theirs)) expect(foreign.text).not.toContain(marker);
      // Y el propio, 200 (control: la ruta existe y funciona).
      const own = await send(
        world.app,
        "get",
        `${TX}/${seed[mine].ledgerTransactionId}`,
        bearer(token),
      );
      expect(own.status).toBe(200);
    });

    it(`el listado y el balance de ${mine.toUpperCase()} traen solo lo suyo`, async () => {
      const token = world.panelToken(mine, "owner");
      const list = await send(world.app, "get", TX, bearer(token));
      expect(list.status).toBe(200);
      expect(list.text).toContain(seed[mine].ledgerTransactionId);
      expect(list.text).not.toContain(seed[theirs].ledgerTransactionId);
      for (const marker of tenantMarkers(world, theirs)) expect(list.text).not.toContain(marker);
      const trial = await send(
        world.app,
        "get",
        `${MGMT}/ledger/trial-balance?asOf=${FAR_FUTURE}`,
        bearer(token),
      );
      expect(trial.status).toBe(200);
      expect(JSON.stringify(trial.body.data)).toContain(String(seed[mine].ledgerAmount));
      expect(JSON.stringify(trial.body.data)).not.toContain(String(seed[theirs].ledgerAmount));
    });
  }

  it("un token de A con el tid de B no abre el asiento de B ni el de A (y B no cambia)", async () => {
    const before = await bothSnapshots();
    const forged = bearer(world.forgedTenantToken("a", "b"));
    for (const id of [seed.a.ledgerTransactionId, seed.b.ledgerTransactionId]) {
      const res = await send(world.app, "get", `${TX}/${id}`, forged);
      expect([401, 403, 404], `token manipulado -> ${String(res.status)}`).toContain(res.status);
      for (const marker of [...tenantMarkers(world, "a"), ...tenantMarkers(world, "b")]) {
        expect(res.text).not.toContain(marker);
      }
    }
    await expectUnchanged(before, "token manipulado");
  });

  it("sin token, 401 en toda ruta de gestion", async () => {
    for (const route of listManagementRoutes(world.buildApp().registry)) {
      const res = await send(
        world.app,
        route.method,
        urlOf(route, { id: seed.a.ledgerTransactionId }),
        {},
      );
      expect(res.status, routeKey(route)).toBe(401);
    }
  });

  it("SEC-22 · no existe ningun endpoint que cree, edite o borre asientos: el libro solo tiene GET y los demas metodos dan 404 sin tocar nada", async () => {
    const routes = listManagementRoutes(world.buildApp().registry).filter((r) =>
      r.path.startsWith(`${MGMT}/ledger`),
    );
    expect(routes.length).toBeGreaterThan(0);
    expect(
      routes.filter((r) => r.method !== "get").map(routeKey),
      "rutas de escritura del libro",
    ).toEqual([]);

    const before = await bothSnapshots();
    const token = bearer(world.panelToken("a", "owner"));
    const paths = [
      TX,
      `${TX}/${seed.a.ledgerTransactionId}`,
      `${TX}/${seed.a.ledgerTransactionId}/reverse`,
      `${MGMT}/ledger/entries`,
      `${MGMT}/ledger/entries/${randomUUID()}`,
      `${MGMT}/ledger/accounts`,
      `${MGMT}/ledger/accounts/${seed.a.ledgerAccountId}`,
      `${MGMT}/ledger/balances`,
      `${MGMT}/ledger/trial-balance`,
    ];
    for (const path of paths) {
      for (const method of ["post", "put", "patch", "delete"] as const) {
        const res = await send(world.app, method, path, token, { reasonCode: "other", amount: 1 });
        expect(res.status, `${method.toUpperCase()} ${path}`).toBe(404);
      }
    }
    await expectUnchanged(before, "metodos de escritura sobre el libro");
  });

  it("PUT /settings de A cambia solo los ajustes de A y B no cambia", async () => {
    const before = await bothSnapshots();
    const res = await send(
      world.app,
      "put",
      `${MGMT}/settings`,
      bearer(world.panelToken("a", "owner")),
      {
        receiptPointOfSale: 7,
      },
    );
    expect(res.status).toBe(200);
    const after = await bothSnapshots();
    expect(diffSnapshots(before.b, after.b), "B cambio").toEqual([]);
    expect(diffSnapshots(before.a, after.a).some((t) => t.startsWith("ManagementSettings"))).toBe(
      true,
    );
    // Se deja la fila como estaba para las pruebas siguientes.
    await migrator.query(
      `UPDATE "ManagementSettings" SET "receiptPointOfSale" = 1 WHERE "tenantId" = $1`,
      [seed.a.id],
    );
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-35 · toda ruta de gestion exige `requireFeature('management')`", () => {
  const { registry } = world.buildApp();
  const managementRoutes = listManagementRoutes(registry);

  it("el registro REAL de la app no tiene ninguna ruta de gestion sin la feature, sin suscripcion o fuera del prefijo", () => {
    expect(managementRoutes.length, "una suite sin rutas no prueba nada").toBeGreaterThanOrEqual(5);
    expect(findUngatedManagementRoutes(registry)).toEqual([]);
    const keys = managementRoutes.map(routeKey);
    for (const expected of [
      `GET ${MGMT}/settings`,
      `PUT ${MGMT}/settings`,
      `GET ${MGMT}/ledger/transactions`,
      `GET ${MGMT}/ledger/transactions/:id`,
      `GET ${MGMT}/ledger/trial-balance`,
    ]) {
      expect(keys).toContain(expected);
    }
    for (const route of managementRoutes) {
      expect(route.surface, routeKey(route)).toBe("panel");
      expect(route.feature, routeKey(route)).toBe(MANAGEMENT_FEATURE);
      expect(route.subscription, routeKey(route)).toBe("required");
    }
    // Ninguna ruta fuera del prefijo declara la feature (gestion montada por afuera del router raiz).
    const outside = listRoutes(registry).filter(
      (r) => !r.path.startsWith(MGMT) && r.feature === MANAGEMENT_FEATURE,
    );
    expect(outside.map(routeKey)).toEqual([]);
  });

  it("solo admiten al rol agent las rutas de la lista de excepciones (y la lista no tiene rutas que ya no existen); todas declaran sus roles", () => {
    const withAgent = new Set<string>();
    for (const route of managementRoutes) {
      expect(route.roles.length, routeKey(route)).toBeGreaterThan(0);
      if (route.roles.includes("agent")) withAgent.add(routeKey(route));
    }
    expect([...withAgent].sort()).toEqual([...MANAGEMENT_AGENT_ROUTES].sort());
    // El libro, los ajustes y los contratos activos nunca son del agente (SEC-29): ninguna ruta de `/ledger` ni de `/settings`.
    for (const key of withAgent) expect(key).not.toMatch(/\/(ledger|settings)(\/|$)/);
  });

  it("cada ruta de gestion tiene su caso en el motor de aislamiento (ninguna queda fuera de SEC-01)", () => {
    for (const route of managementRoutes) {
      expect(ROUTE_CASES[routeKey(route)], routeKey(route)).toBeDefined();
    }
  });

  it("el detector SI detecta: una ruta de gestion registrada directo, sin feature, y una ruta ajena que declara la feature", () => {
    const rogue = world.buildApp((extra) => {
      extra.defineRoute({
        method: "get",
        path: `${MGMT}/rogue-sin-feature`,
        surface: "panel",
        handler: (_req, res) => {
          res.json({ status: "success", data: null });
        },
      });
      extra.defineRoute({
        method: "get",
        path: `${MGMT}/rogue-con-agente`,
        surface: "panel",
        feature: MANAGEMENT_FEATURE,
        subscription: "required",
        roles: ["owner", "admin", "agent"],
        handler: (_req, res) => {
          res.json({ status: "success", data: null });
        },
      });
      extra.defineRoute({
        method: "get",
        path: "/api/v1/rogue-con-feature",
        surface: "panel",
        feature: MANAGEMENT_FEATURE,
        subscription: "required",
        handler: (_req, res) => {
          res.json({ status: "success", data: null });
        },
      });
    });
    const problems = findUngatedManagementRoutes(rogue.registry);
    expect(
      problems.some((p) => p.includes("rogue-sin-feature") && p.includes("requireFeature")),
    ).toBe(true);
    expect(problems.some((p) => p.includes("rogue-con-feature") && p.includes("fuera de"))).toBe(
      true,
    );
    // El rol agent no entra a la gestion por omision: una ruta que lo incluye sin estar en la lista de excepciones se marca.
    expect(problems.some((p) => p.includes("rogue-con-agente") && p.includes("rol agent"))).toBe(
      true,
    );
    // Y el registro real sigue limpio: la app con la ruta rebelde es otra instancia.
    expect(findUngatedManagementRoutes(registry)).toEqual([]);
  });

  describe("en ejecucion, con la compuerta REAL de features (TenantFeature)", () => {
    const real = world.harness.build();
    const realRoutes = listManagementRoutes(real.registry);

    const setFeature = async (key: TenantKey, enabled: boolean | null): Promise<void> => {
      await migrator.query(
        `DELETE FROM "TenantFeature" WHERE "tenantId" = $1 AND "featureKey" = $2`,
        [seed[key].id, MANAGEMENT_FEATURE],
      );
      if (enabled !== null) {
        await migrator.query(
          `INSERT INTO "TenantFeature" ("tenantId","featureKey","enabled","source") VALUES ($1,$2,$3,'addon')`,
          [seed[key].id, MANAGEMENT_FEATURE, enabled],
        );
      }
    };

    afterAll(async () => {
      await setFeature("a", null);
      await setFeature("b", null);
    });

    it("sin la feature, TODA ruta de gestion responde 403 FEATURE_NOT_AVAILABLE a un owner del tenant (A sin feature, B con feature)", async () => {
      await setFeature("a", null);
      await setFeature("b", true);
      const before = await bothSnapshots();
      for (const route of realRoutes) {
        const res = await send(
          real.app,
          route.method,
          urlOf(route, { id: randomUUID() }),
          bearer(world.panelToken("a", "owner")),
          {},
        );
        expect(res.status, routeKey(route)).toBe(403);
        expect(res.body.code, routeKey(route)).toBe("FEATURE_NOT_AVAILABLE");
      }
      await expectUnchanged(before, "403 por feature");
    });

    it("habilitada solo en B: B pasa (200 en las lecturas), A sigue en 403, y apagarla en B vuelve a cerrarla", async () => {
      await setFeature("a", null);
      await setFeature("b", true);
      // GM2-06: el listado de documentos exige `ownerType` y `ownerId` (sin ellos, 422): cada tenant pide los de SU contrato.
      const readUrl = (path: string, tenant: "a" | "b"): string =>
        path === `${MGMT}/documents`
          ? `${path}?ownerType=lease_contract&ownerId=${seed[tenant].contractId}`
          : // --- GM5-06 --- el libro diario en CSV exige un rango (sin el, 422)
            path === `${MGMT}/reports/ledger.csv`
            ? `${path}?from=2026-01-01&to=2026-12-31`
            : path;
      // --- fin GM5-06 ---
      for (const route of realRoutes.filter((r) => r.method === "get" && !r.path.includes(":"))) {
        const ownerB = await send(
          real.app,
          "get",
          readUrl(route.path, "b"),
          bearer(world.panelToken("b", "owner")),
        );
        expect(ownerB.status, `B ${routeKey(route)}`).toBe(200);
        const ownerA = await send(
          real.app,
          "get",
          readUrl(route.path, "a"),
          bearer(world.panelToken("a", "owner")),
        );
        expect(ownerA.status, `A ${routeKey(route)}`).toBe(403);
        expect(ownerA.body.code).toBe("FEATURE_NOT_AVAILABLE");
      }
      await setFeature("b", false);
      const off = await send(
        real.app,
        "get",
        `${MGMT}/settings`,
        bearer(world.panelToken("b", "owner")),
      );
      expect(off.status).toBe(403);
      expect(off.body.code).toBe("FEATURE_NOT_AVAILABLE");
    });

    it("con la feature, un recurso de otro tenant sigue dando 404 (la feature no abre el aislamiento)", async () => {
      await setFeature("a", true);
      await setFeature("b", true);
      const res = await send(
        real.app,
        "get",
        `${MGMT}/ledger/transactions/${seed.b.ledgerTransactionId}`,
        bearer(world.panelToken("a", "owner")),
      );
      expect(res.status).toBe(404);
      for (const marker of tenantMarkers(world, "b")) expect(res.text).not.toContain(marker);
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
type App = ReturnType<typeof world.buildApp>["app"];

/** Una peticion con el metodo dado (`get`, `post`, ...), cabeceras y cuerpo opcional. */
function send(
  app: App,
  method: string,
  url: string,
  headers: Record<string, string>,
  body?: unknown,
): request.Test {
  const agent = request(app) as unknown as Record<string, (path: string) => request.Test>;
  const call = agent[method.toLowerCase()];
  if (!call) throw new Error(`metodo no soportado: ${method}`);
  let req = call.call(agent, url).set(headers);
  if (body !== undefined) req = req.send(body as object);
  return req;
}

/** Reemplaza los `:parametros` de la ruta por el valor dado. */
function urlOf(route: RouteMeta, params: { id: string }): string {
  return route.path.replace(/:[A-Za-z]+/g, params.id);
}
