import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { Model, ModelStatic } from "sequelize";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AlertModel,
  InstallmentLineModel,
  InstallmentModel,
  RentAdjustmentModel,
} from "../../src/db/models/index.js";
import { TenantGuardError } from "../../src/db/tenant-guard.js";
import { MODEL_REGISTRY } from "../../src/db/tenant-models.js";
import { FakeClock } from "../../src/shared/clock/index.js";
import {
  withSuperadminContext,
  withSystemContext,
  withTenantContext,
} from "../../src/shared/tenancy/index.js";
import { runAdjustmentsPrepare } from "../../src/worker/jobs/adjustments-prepare.js";
import { generateInstallments } from "../../src/worker/jobs/installments-generate.js";
import { runManagementAlerts } from "../../src/worker/jobs/management-alerts.js";
import { countRows, inContext } from "../../test-utils/db-context.js";
import {
  diffSnapshots,
  snapshotTenant,
  startIsolationWorld,
  type TenantKey,
} from "../../test-utils/isolation-world.js";
import {
  bearer,
  bothSnapshots,
  expectUnchanged,
  MGMT,
  send,
  sqlCode,
} from "../../test-utils/management-iso.js";
import { tenantMarkers } from "./engine/routes-engine.js";

/**
 * GESTION · CUOTAS, AJUSTES Y ALERTAS (GM3-11, D47, D48) · SEC-20, SEC-21, SEC-28 y SEC-34 sobre `Installment`, `InstallmentLine`,
 * `RentAdjustment` y `Alert`, y los tres jobs del hito (`installments-generate`, `adjustments-prepare`, `management-alerts`) corridos con
 * DOS tenants en DOS zonas horarias de offset distinto (A: Cordoba, UTC-3; B: Tokyo, UTC+9): el corte de dia de un tenant no
 * afecta al otro.
 *
 * El motor de `routes.iso` ya recorre cada ruta con un recurso ajeno (SEC-01) y `management-people-leases.iso` tiene la matriz de roles
 * (SEC-29). Aca va lo que ese motor no cubre: el catalogo de Postgres, el SQL directo con el `app.tenant_id` del otro tenant, las FK
 * compuestas cruzadas, el guard del ORM, el acceso fuera de un tenant (D47.5, D20), el 404 por API de cada ruta del hito, las
 * referencias cruzadas por cuerpo y los jobs. Todo SQL de las pruebas de aislamiento termina en ROLLBACK (`inContext`).
 */
const world = await startIsolationWorld();
const { seed, appClient, migrator } = world;

afterAll(async () => {
  await world.stop();
});

const TABLES = ["Installment", "InstallmentLine", "RentAdjustment", "Alert"] as const;
type Table = (typeof TABLES)[number];

const ORM_MODELS = [
  ["Installment", InstallmentModel],
  ["InstallmentLine", InstallmentLineModel],
  ["RentAdjustment", RentAdjustmentModel],
  ["Alert", AlertModel],
] as unknown as readonly (readonly [Table, ModelStatic<Model>])[];

/** Zonas horarias de la suite: offsets distintos (UTC-3 y UTC+9, sin horario de verano en ninguna). */
const TZ: Record<TenantKey, string> = { a: "America/Argentina/Cordoba", b: "Asia/Tokyo" };

/** Cambia la zona de un tenant como el backoffice (el trigger de `Tenant` solo lo permite al rol superadmin). */
async function setTimezone(tenantId: string, timezone: string): Promise<void> {
  await migrator.query("BEGIN");
  try {
    await migrator.query(`SELECT set_config('app.role', 'superadmin', true)`);
    await migrator.query(`UPDATE "Tenant" SET "timezone" = $2 WHERE "id" = $1`, [
      tenantId,
      timezone,
    ]);
    await migrator.query("COMMIT");
  } catch (error) {
    await migrator.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

/** Linea de la cuota en borrador sembrada de cada tenant (la tabla de lineas no expone su id en la siembra). */
const draftLineId = {} as Record<TenantKey, string>;

beforeAll(async () => {
  await setTimezone(seed.a.id, TZ.a);
  await setTimezone(seed.b.id, TZ.b);
  for (const key of ["a", "b"] as const) {
    draftLineId[key] = (
      await migrator.query<{ id: string }>(
        `SELECT "id" FROM "InstallmentLine" WHERE "installmentId" = $1`,
        [seed[key].draftInstallmentId],
      )
    ).rows[0]!.id;
    await migrator.query(
      `INSERT INTO "TenantFeature" ("tenantId","featureKey","enabled","source")
       VALUES ($1,'management',true,'addon') ON CONFLICT DO NOTHING`,
      [seed[key].id],
    );
  }
});

/** Fila sembrada de cada tabla, por tenant (la cuota en borrador es la que admite los cambios de control). */
const rowOf = (table: Table, key: TenantKey): string =>
  ({
    Installment: seed[key].draftInstallmentId,
    InstallmentLine: draftLineId[key],
    RentAdjustment: seed[key].adjustmentId,
    Alert: seed[key].alertId,
  })[table];

/** UPDATE por id valido sobre una fila propia (control): no cambia nada de forma permanente (ROLLBACK). */
const UPDATE_BY_ID: Record<Table, string> = {
  Installment: `UPDATE "Installment" SET "updatedAt" = now() WHERE "id" = $1`,
  InstallmentLine: `UPDATE "InstallmentLine" SET "description" = 'Linea control' WHERE "id" = $1`,
  RentAdjustment: `UPDATE "RentAdjustment" SET "updatedAt" = now() WHERE "id" = $1`,
  Alert: `UPDATE "Alert" SET "updatedAt" = now() WHERE "id" = $1`,
};

/** Solo `InstallmentLine` admite DELETE (y solo con la cuota en borrador, lo exige un disparador). */
const NO_DELETE: readonly Table[] = ["Installment", "RentAdjustment", "Alert"];

/** INSERT valido de cada tabla; `victim` es el tenant que el insert DECLARA en `tenantId` (y de quien son los padres). */
const insertFor: Record<Table, (victim: TenantKey) => [string, unknown[]]> = {
  Installment: (v) => [
    `INSERT INTO "Installment" ("tenantId","contractId","periodMonth","dueDate","status")
     VALUES ($1,$2,'2030-01-01','2030-01-10','draft')`,
    [seed[v].id, seed[v].contractId],
  ],
  InstallmentLine: (v) => [
    `INSERT INTO "InstallmentLine" ("tenantId","installmentId","position","kind","description","amount")
     VALUES ($1,$2,9,'expenses','Linea cruzada',NULL)`,
    [seed[v].id, seed[v].draftInstallmentId],
  ],
  RentAdjustment: (v) => [
    `INSERT INTO "RentAdjustment" ("tenantId","contractId","effectivePeriod","status","previousAmount","startIndexDate","endIndexDate")
     VALUES ($1,$2,'2030-01-01','pending_index',100000,'2029-01-01','2029-12-31')`,
    [seed[v].id, seed[v].contractId],
  ],
  Alert: (v) => [
    `INSERT INTO "Alert" ("tenantId","type","severity","contractId","installmentId","dedupeKey","data")
     VALUES ($1,'overdue','warning',$2,$3,'overdue:isoprobe1','{"daysOverdue":3,"amount":1000,"currency":"ARS"}'::jsonb)`,
    [seed[v].id, seed[v].contractId, seed[v].installmentId],
  ],
};

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-20 · catalogo de Postgres: cuotas, lineas, ajustes y alertas", () => {
  it("la siembra les da filas a las cuatro tablas en AMBOS tenants (si no, las pruebas de abajo serian vacuas)", async () => {
    for (const table of TABLES) {
      for (const key of ["a", "b"] as const) {
        const n = await countRows(migrator, table, `"tenantId" = '${seed[key].id}'`);
        expect(n, `${table} de ${key}`).toBeGreaterThan(0);
      }
    }
  });

  it("tenantId NOT NULL, RLS ENABLE + FORCE y UNA sola politica `tenant_isolation`, sin nada para superadmin ni system", async () => {
    for (const table of TABLES) {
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
      }>(`SELECT policyname, cmd, qual, with_check FROM pg_policies WHERE tablename = $1`, [table]);
      expect(
        policies.rows.map((p) => p.policyname),
        `${table}: politicas`,
      ).toEqual(["tenant_isolation"]);
      for (const policy of policies.rows) {
        expect(policy.cmd, `${table}: comando`).toBe("ALL");
        const text = `${policy.qual ?? ""} ${policy.with_check ?? ""}`;
        expect(text, `${table}.${policy.policyname}`).toContain("app.tenant_id");
        expect(text, `${table}.${policy.policyname}`).toContain("app.role");
        expect(text, `${table}.${policy.policyname}`).not.toMatch(/'superadmin'|'system'/);
        expect(policy.with_check, `${table}: WITH CHECK`).not.toBeNull();
      }
    }
  });

  it("estan en el MODEL_REGISTRY como `tenant-column`, sin ningun permiso fuera de un tenant (D20, D47.5)", () => {
    for (const table of TABLES) {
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

  it("los privilegios del rol app son EXACTOS contra el MODEL_REGISTRY (sin DELETE salvo las lineas; ninguna con TRUNCATE, REFERENCES ni TRIGGER)", async () => {
    for (const table of TABLES) {
      const granted = (
        await migrator.query<{ privilege_type: string }>(
          `SELECT privilege_type FROM information_schema.role_table_grants WHERE table_name = $1 AND grantee = 'app'`,
          [table],
        )
      ).rows
        .map((r) => r.privilege_type)
        .sort();
      const expected = (MODEL_REGISTRY[table] as { appPrivileges?: readonly string[] })
        .appPrivileges ?? ["SELECT", "INSERT", "UPDATE", "DELETE"];
      expect(granted, `${table}: privilegios del rol app`).toEqual([...expected].sort());
    }
    expect(MODEL_REGISTRY.InstallmentLine).toEqual({ scope: "tenant-column" });
  });

  it("`readonly` no tiene ningun privilegio sobre las cuatro tablas", async () => {
    for (const relation of TABLES) {
      const { rows } = await migrator.query<{ select: boolean; insert: boolean; update: boolean }>(
        `SELECT has_table_privilege('readonly', format('%I', $1::text), 'SELECT') AS "select",
                has_table_privilege('readonly', format('%I', $1::text), 'INSERT') AS "insert",
                has_table_privilege('readonly', format('%I', $1::text), 'UPDATE') AS "update"`,
        [relation],
      );
      expect(rows[0], relation).toEqual({ select: false, insert: false, update: false });
    }
  });

  it("todo indice propio empieza por tenantId (salvo la clave `(id, tenantId)` de las FK compuestas y las unicas por contrato)", async () => {
    const { rows } = await migrator.query<{ table: string; index: string; first: string }>(
      `SELECT c.relname AS "table", i.relname AS "index", a.attname AS first
         FROM pg_index x
         JOIN pg_class c ON c.oid = x.indrelid
         JOIN pg_class i ON i.oid = x.indexrelid
         JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = x.indkey[0]
        WHERE c.relname = ANY($1) AND NOT x.indisprimary`,
      [[...TABLES]],
    );
    for (const table of TABLES) {
      expect(
        rows.some((r) => r.table === table && r.first === "tenantId"),
        `${table}: al menos un indice por tenantId`,
      ).toBe(true);
    }
    for (const row of rows) {
      if (row.first === "tenantId") continue;
      // Unicidades de negocio por padre (ya contenido en un tenant por la FK compuesta): `(contractId, periodMonth)`,
      // `(contractId, effectivePeriod)`, `(installmentId, position)` y la clave de las FK compuestas `(id, tenantId)`.
      expect(
        [
          "Installment_contract_period_key",
          "InstallmentLine_installment_position_key",
          "RentAdjustment_contract_period_key",
        ].includes(row.index) || /_id_tenantId_key$/.test(row.index),
        `${row.table}: indice que no empieza por tenantId (${row.index})`,
      ).toBe(true);
    }
  });

  it("TODA clave foranea hacia otra tabla de tenant es compuesta y termina en tenantId (ningun padre se nombra solo por id)", async () => {
    const { rows } = await migrator.query<{
      table: string;
      constraint: string;
      target: string;
      columns: string[];
    }>(
      `SELECT c.conrelid::regclass::text AS "table", c.conname AS constraint, c.confrelid::regclass::text AS target,
              ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY k(attnum, ord)
                      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum ORDER BY k.ord) AS columns
         FROM pg_constraint c
        WHERE c.contype = 'f' AND c.conrelid::regclass::text = ANY($1)`,
      [TABLES.map((t) => `"${t}"`).concat([...TABLES])],
    );
    expect(rows.length).toBeGreaterThanOrEqual(10);
    for (const row of rows) {
      if (row.target.replace(/"/g, "") === "Tenant") continue;
      expect(row.columns.at(-1), `${row.table}.${row.constraint}`).toBe("tenantId");
      expect(row.columns.length, `${row.table}.${row.constraint}`).toBe(2);
    }
  });

  it("las funciones de las cuatro tablas NO son SECURITY DEFINER, tienen `search_path` fijo y sus disparadores quedan en ENABLE ALWAYS", async () => {
    const functions = await migrator.query<{
      proname: string;
      prosecdef: boolean;
      proconfig: string[] | null;
    }>(`SELECT proname, prosecdef, proconfig FROM pg_proc WHERE proname = ANY($1)`, [
      [
        "rent_adjustment_guard",
        "installment_guard",
        "installment_complete_check",
        "installment_line_guard",
        "installment_line_amount_check",
        "alert_guard",
      ],
    ]);
    expect(functions.rows.length).toBe(6);
    for (const fn of functions.rows) {
      expect(fn.prosecdef, `${fn.proname}: SECURITY DEFINER`).toBe(false);
      expect(
        fn.proconfig?.some((c) => c.startsWith("search_path=")),
        `${fn.proname}: search_path`,
      ).toBe(true);
    }
    const definers = await migrator.query<{ proname: string }>(
      `SELECT proname FROM pg_proc WHERE prosecdef AND pronamespace = 'public'::regnamespace ORDER BY 1`,
    );
    expect(definers.rows.map((r) => r.proname)).toEqual([
      "auth_lookup_invitation",
      "auth_lookup_password_reset",
      "auth_lookup_refresh_token",
      "auth_lookup_user_by_email",
      "site_lookup_key",
    ]);
    const triggers = await migrator.query<{ tgrelid: string; tgname: string; tgenabled: string }>(
      `SELECT c.relname AS tgrelid, t.tgname, t.tgenabled FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
        WHERE NOT t.tgisinternal AND c.relname = ANY($1)`,
      [[...TABLES]],
    );
    expect(triggers.rows.length).toBeGreaterThanOrEqual(6);
    for (const trigger of triggers.rows) {
      expect(trigger.tgenabled, `${trigger.tgrelid}.${trigger.tgname}`).toBe("A");
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-10 / SEC-20 · el tenant B no lee ni escribe filas de A por SQL con app.tenant_id de B (y viceversa)", () => {
  for (const [mine, theirs] of [
    ["b", "a"],
    ["a", "b"],
  ] as const) {
    describe(`con app.tenant_id de ${mine.toUpperCase()}`, () => {
      it(`SELECT: solo ve filas propias (y todas las propias), nunca una de ${theirs.toUpperCase()}`, async () => {
        for (const table of TABLES) {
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
      });

      it("SELECT por ID de una fila ajena (y por las columnas que la nombran, y por su contenido): 0 filas", async () => {
        const foreign = seed[theirs];
        await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
          for (const table of TABLES) {
            expect(await countRows(c, table, `"id" = '${rowOf(table, theirs)}'`), table).toBe(0);
          }
          expect(await countRows(c, "Installment", `"id" = '${foreign.installmentId}'`)).toBe(0);
          expect(await countRows(c, "Installment", `"contractId" = '${foreign.contractId}'`)).toBe(
            0,
          );
          expect(
            await countRows(c, "InstallmentLine", `"installmentId" = '${foreign.installmentId}'`),
          ).toBe(0);
          expect(
            await countRows(
              c,
              "InstallmentLine",
              `"description" = '${foreign.installmentLineDescription}'`,
            ),
          ).toBe(0);
          expect(
            await countRows(c, "Installment", `"totalAmount" = ${foreign.installmentTotal}`),
          ).toBe(0);
          expect(
            await countRows(c, "RentAdjustment", `"contractId" = '${foreign.contractId}'`),
          ).toBe(0);
          expect(
            await countRows(c, "RentAdjustment", `"newAmount" = ${foreign.adjustmentNewAmount}`),
          ).toBe(0);
          expect(await countRows(c, "Alert", `"dedupeKey" = '${foreign.alertDedupeKey}'`)).toBe(0);
          expect(await countRows(c, "Alert", `"installmentId" = '${foreign.installmentId}'`)).toBe(
            0,
          );
        });
      });

      it("INSERT con el tenantId del otro: 42501 (WITH CHECK) y ninguna fila nueva", async () => {
        const before = await bothSnapshots(world);
        for (const table of TABLES) {
          const [sql, params] = insertFor[table](theirs);
          await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
            expect(await sqlCode(c.query(sql, params)), `${table}: INSERT cruzado`).toBe("42501");
          });
        }
        await expectUnchanged(world, before, "INSERT cruzado");
      });

      it("control: el mismo INSERT con el tenant propio SI funciona (las filas de arriba no se rechazaron por un error de la prueba)", async () => {
        for (const table of TABLES) {
          const [sql, params] = insertFor[table](mine);
          await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
            expect(await sqlCode(c.query(sql, params)), `${table}: INSERT propio`).toBeUndefined();
          });
        }
      });

      it("UPDATE de una fila ajena: 0 filas; con el tenant propio SI cambia (control); mover una fila al otro tenant: rechazado", async () => {
        const before = await bothSnapshots(world);
        for (const table of TABLES) {
          await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
            const foreign = await c.query(UPDATE_BY_ID[table], [rowOf(table, theirs)]);
            expect(foreign.rowCount, `${table}: UPDATE ajeno`).toBe(0);
            const own = await c.query(UPDATE_BY_ID[table], [rowOf(table, mine)]);
            expect(own.rowCount, `${table}: UPDATE propio`).toBe(1);
          });
          await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
            const code = await sqlCode(
              c.query(`UPDATE "${table}" SET "tenantId" = $2 WHERE "id" = $1`, [
                rowOf(table, mine),
                seed[theirs].id,
              ]),
            );
            // 42501: la politica en la fila nueva. 23514: el disparador de columnas inmutables (corre antes).
            expect(["42501", "23514"], `${table}: mover de tenant (${String(code)})`).toContain(
              code,
            );
          });
        }
        await expectUnchanged(world, before, "UPDATE cruzado");
      });

      it("DELETE: solo las lineas se borran (de una cuota en borrador); el resto da 42501; en las lineas una fila ajena da 0 filas; TRUNCATE: 42501", async () => {
        const before = await bothSnapshots(world);
        for (const table of TABLES) {
          if (NO_DELETE.includes(table)) {
            await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
              expect(await sqlCode(c.query(`DELETE FROM "${table}"`)), `${table}: DELETE`).toBe(
                "42501",
              );
            });
          } else {
            await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
              const foreign = await c.query(`DELETE FROM "${table}" WHERE "id" = $1`, [
                rowOf(table, theirs),
              ]);
              expect(foreign.rowCount, `${table}: DELETE ajeno`).toBe(0);
              const own = await c.query(`DELETE FROM "${table}" WHERE "id" = $1`, [
                rowOf(table, mine),
              ]);
              expect(own.rowCount, `${table}: DELETE propio`).toBe(1);
            });
            // Las lineas de una cuota EMITIDA no se borran ni siquiera por el dueño del tenant (disparador).
            await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
              const code = await sqlCode(
                c.query(`DELETE FROM "InstallmentLine" WHERE "id" = $1`, [
                  seed[mine].installmentLineId,
                ]),
              );
              expect(code, "linea de una cuota emitida").toBe("23514");
            });
          }
          await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
            expect(await sqlCode(c.query(`TRUNCATE "${table}"`)), `${table}: TRUNCATE`).toBe(
              "42501",
            );
          });
        }
        await expectUnchanged(world, before, "DELETE/TRUNCATE");
      });
    });
  }

  it("SEC-10 · sin app.tenant_id (o vacio) el rol app no ve ninguna fila de las cuatro tablas ni escribe", async () => {
    for (const table of TABLES) {
      for (const ctx of [null, { tenantId: "" }]) {
        await inContext(appClient, ctx, async (c) => {
          expect(await countRows(c, table), `${table} ${JSON.stringify(ctx)}`).toBe(0);
        });
      }
      const [sql, params] = insertFor[table]("a");
      await inContext(appClient, null, async (c) => {
        expect(await sqlCode(c.query(sql, params)), `${table}: INSERT sin tenant`).toBe("42501");
      });
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-21 · FK compuestas `(id, tenantId)`: ninguna fila de un tenant apunta a una del otro", () => {
  type Cross = [
    name: string,
    constraint: string,
    build: (mine: TenantKey, theirs: TenantKey) => [string, unknown[]],
  ];
  const crosses: Cross[] = [
    [
      "Installment → contrato ajeno",
      "Installment_contract_fkey",
      (m, t) => [
        `INSERT INTO "Installment" ("tenantId","contractId","periodMonth","dueDate","status")
         VALUES ($1,$2,'2030-01-01','2030-01-10','draft')`,
        [seed[m].id, seed[t].contractId],
      ],
    ],
    [
      "InstallmentLine → cuota ajena",
      "InstallmentLine_installment_fkey",
      (m, t) => [
        `INSERT INTO "InstallmentLine" ("tenantId","installmentId","position","kind","description","amount")
         VALUES ($1,$2,9,'expenses','x',NULL)`,
        [seed[m].id, seed[t].draftInstallmentId],
      ],
    ],
    [
      "InstallmentLine → cargo programado ajeno",
      "InstallmentLine_template_fkey",
      (m, t) => [
        `INSERT INTO "InstallmentLine" ("tenantId","installmentId","position","kind","description","amount","templateId")
         VALUES ($1,$2,9,'expenses','x',NULL,$3)`,
        [seed[m].id, seed[m].draftInstallmentId, seed[t].lineTemplateId],
      ],
    ],
    [
      "RentAdjustment → contrato ajeno",
      "RentAdjustment_contract_fkey",
      (m, t) => [
        `INSERT INTO "RentAdjustment" ("tenantId","contractId","effectivePeriod","status","previousAmount","startIndexDate","endIndexDate")
         VALUES ($1,$2,'2030-01-01','pending_index',100000,'2029-01-01','2029-12-31')`,
        [seed[m].id, seed[t].contractId],
      ],
    ],
    [
      "Alert → contrato ajeno",
      "Alert_contract_fkey",
      (m, t) => [
        `INSERT INTO "Alert" ("tenantId","type","severity","contractId","dedupeKey","data")
         VALUES ($1,'overdue','warning',$2,'overdue:isoprobe2','{"daysOverdue":3,"amount":1000,"currency":"ARS"}'::jsonb)`,
        [seed[m].id, seed[t].contractId],
      ],
    ],
    [
      "Alert → persona ajena",
      "Alert_person_fkey",
      (m, t) => [
        `INSERT INTO "Alert" ("tenantId","type","severity","personId","dedupeKey","data")
         VALUES ($1,'overdue','warning',$2,'overdue:isoprobe3','{"daysOverdue":3,"amount":1000,"currency":"ARS"}'::jsonb)`,
        [seed[m].id, seed[t].ownerPersonId],
      ],
    ],
    [
      "Alert → cuota ajena",
      "Alert_installment_fkey",
      (m, t) => [
        `INSERT INTO "Alert" ("tenantId","type","severity","installmentId","dedupeKey","data")
         VALUES ($1,'overdue','warning',$2,'overdue:isoprobe4','{"daysOverdue":3,"amount":1000,"currency":"ARS"}'::jsonb)`,
        [seed[m].id, seed[t].installmentId],
      ],
    ],
  ];

  for (const [mine, theirs] of [
    ["a", "b"],
    ["b", "a"],
  ] as const) {
    it(`con app.tenant_id de ${mine.toUpperCase()}: las ${crosses.length} referencias cruzadas a ${theirs.toUpperCase()} dan 23503 con su constraint y no dejan filas`, async () => {
      const before = await bothSnapshots(world);
      for (const [name, constraint, build] of crosses) {
        const [sql, params] = build(mine, theirs);
        await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
          let caught: { code?: string; constraint?: string } | undefined;
          try {
            await c.query(sql, params);
          } catch (error) {
            caught = error as { code?: string; constraint?: string };
          }
          expect(caught?.code, name).toBe("23503");
          expect(caught?.constraint, name).toBe(constraint);
        });
      }
      await expectUnchanged(world, before, "referencias cruzadas");
    });

    it(`control con ${mine.toUpperCase()}: las mismas referencias hacia filas PROPIAS SI se aceptan`, async () => {
      const own: [string, string, unknown[]][] = [
        [
          "InstallmentLine → cargo programado propio",
          `INSERT INTO "InstallmentLine" ("tenantId","installmentId","position","kind","description","amount","templateId")
           VALUES ($1,$2,9,'expenses','x',NULL,$3)`,
          [seed[mine].id, seed[mine].draftInstallmentId, seed[mine].lineTemplateId],
        ],
        [
          "Alert → contrato, persona y cuota propios",
          `INSERT INTO "Alert" ("tenantId","type","severity","contractId","personId","installmentId","dedupeKey","data")
           VALUES ($1,'overdue','warning',$2,$3,$4,'overdue:isoprobe5','{"daysOverdue":3,"amount":1000,"currency":"ARS"}'::jsonb)`,
          [
            seed[mine].id,
            seed[mine].contractId,
            seed[mine].ownerPersonId,
            seed[mine].installmentId,
          ],
        ],
        ...(["Installment", "RentAdjustment"] as const).map(
          (table): [string, string, unknown[]] => [
            `${table} → contrato propio`,
            insertFor[table](mine)[0],
            insertFor[table](mine)[1],
          ],
        ),
      ];
      for (const [name, sql, params] of own) {
        await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
          expect(await sqlCode(c.query(sql, params)), name).toBeUndefined();
        });
      }
    });
  }

  it("la FK compuesta impide borrar la cuota mientras una linea o una alerta la nombra", async () => {
    // `Installment` no admite DELETE al rol app (42501); como migrator, la FK compuesta es la que frena.
    await migrator.query("BEGIN");
    try {
      const code = await sqlCode(
        migrator.query(`DELETE FROM "Installment" WHERE "id" = $1`, [seed.a.installmentId]),
      );
      expect(code, "la cuota emitida tiene lineas, asiento y alerta").toBe("23503");
    } finally {
      await migrator.query("ROLLBACK");
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-20 · el guard del ORM en los modelos del hito", () => {
  it("una consulta sin tenantId, o con el de otro tenant, lanza TenantGuardError (lectura, conteo, update, create y destroy)", async () => {
    await withTenantContext(world.sequelize, seed.a.id, async () => {
      for (const [name, model] of ORM_MODELS) {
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
        InstallmentModel.update(
          { dueDate: "2026-02-11" },
          { where: { id: seed.b.draftInstallmentId } },
        ),
      ).rejects.toBeInstanceOf(TenantGuardError);
      await expect(
        AlertModel.update({ severity: "critical" }, { where: { id: seed.b.alertId } }),
      ).rejects.toBeInstanceOf(TenantGuardError);
      await expect(
        InstallmentLineModel.create({
          tenantId: seed.b.id,
          installmentId: seed.b.draftInstallmentId,
          position: 9,
          kind: "expenses",
          description: "Cruzada",
          amount: null,
        } as never),
      ).rejects.toBeInstanceOf(TenantGuardError);
    });
  });

  it("con su tenantId, cada tenant recupera todas sus filas y solo las suyas", async () => {
    for (const key of ["a", "b"] as const) {
      await withTenantContext(world.sequelize, seed[key].id, async () => {
        for (const [name, model] of ORM_MODELS) {
          const rows = await model.findAll({ where: { tenantId: seed[key].id } });
          expect(rows.length, `${name} de ${key}`).toBe(
            await countRows(migrator, name, `"tenantId" = '${seed[key].id}'`),
          );
          expect(
            rows.every((r) => r.get("tenantId") === seed[key].id),
            name,
          ).toBe(true);
        }
      });
    }
  });

  it("fuera de un contexto no hay consulta posible", async () => {
    for (const [name, model] of ORM_MODELS) {
      await expect(model.findAll({ where: { tenantId: seed.a.id } }), name).rejects.toThrow();
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-19 (parcial) / D20 / D47.5 · el superadmin y `system` no leen ni escriben cuotas, lineas, ajustes ni alertas", () => {
  const contexts = [
    { name: "superadmin", ctx: { role: "superadmin" as const } },
    { name: "superadmin + tenant_id", ctx: { role: "superadmin" as const, tenantId: seed.a.id } },
    {
      name: "superadmin + audit_tenant_id + user_id",
      ctx: { role: "superadmin" as const, auditTenantId: seed.a.id, userId: seed.superadminId },
    },
    { name: "system", ctx: { role: "system" as const } },
    { name: "system + tenant_id", ctx: { role: "system" as const, tenantId: seed.a.id } },
  ];

  it("0 filas en las cuatro tablas, aunque A y B tengan datos", async () => {
    for (const { name, ctx } of contexts) {
      await inContext(appClient, ctx, async (c) => {
        for (const table of TABLES) {
          expect(await countRows(c, table), `${table} visible para ${name}`).toBe(0);
        }
      });
    }
  });

  it("no pueden insertar (42501), ni actualizar (42501 o 0 filas), ni borrar, ni vaciar; A y B quedan igual", async () => {
    const before = await bothSnapshots(world);
    for (const role of ["superadmin", "system"] as const) {
      const ctx = { role, tenantId: seed.a.id };
      for (const table of TABLES) {
        const [sql, params] = insertFor[table]("a");
        await inContext(appClient, ctx, async (c) => {
          expect(await sqlCode(c.query(sql, params)), `${role}: INSERT ${table}`).toBe("42501");
        });
        for (const [label, statement, args] of [
          ["UPDATE", UPDATE_BY_ID[table], [rowOf(table, "a")]],
          ["DELETE", `DELETE FROM "${table}"`, []],
        ] as const) {
          await inContext(appClient, ctx, async (c) => {
            const outcome = await c
              .query(statement, [...args])
              .then((r) => `filas:${String(r.rowCount)}`)
              .catch((e: { code?: string }) => e.code);
            expect(
              ["filas:0", "42501"],
              `${role}: ${label} ${table} -> ${String(outcome)}`,
            ).toContain(outcome);
          });
        }
        await inContext(appClient, ctx, async (c) => {
          expect(await sqlCode(c.query(`TRUNCATE "${table}"`)), `${role}: TRUNCATE ${table}`).toBe(
            "42501",
          );
        });
      }
    }
    await expectUnchanged(world, before, "superadmin y system");
  });

  it("el guard del ORM los frena antes de llegar a la base: ningun modelo del hito se abre con system ni con superadmin", async () => {
    for (const [name, model] of ORM_MODELS) {
      await expect(
        withSystemContext(world.sequelize, () => model.findAll({ where: { tenantId: seed.a.id } })),
        `system · ${name}`,
      ).rejects.toBeInstanceOf(TenantGuardError);
      await expect(
        withSuperadminContext(world.sequelize, () =>
          model.findAll({ where: { tenantId: seed.a.id } }),
        ),
        `superadmin · ${name}`,
      ).rejects.toBeInstanceOf(TenantGuardError);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-01 / SEC-21 · rutas de cuotas, ajustes y alertas: recurso ajeno = 404 identico a uno inexistente, y B no cambia", () => {
  type Probe = [name: string, method: string, path: (key: TenantKey) => string, body?: unknown];
  /** Rutas con `:id`, con un cuerpo valido por su forma (el registro valida el cuerpo ANTES de resolver el recurso). */
  const probes: Probe[] = [
    ["GET cuota", "get", (k) => `${MGMT}/installments/${seed[k].installmentId}`],
    [
      "PUT lineas de la cuota",
      "put",
      (k) => `${MGMT}/installments/${seed[k].draftInstallmentId}/lines`,
      { lines: [{ kind: "rent", description: "Alquiler cruzado", amount: 100000 }] },
    ],
    ["POST emitir", "post", (k) => `${MGMT}/installments/${seed[k].draftInstallmentId}/issue`],
    [
      "POST descartar",
      "post",
      (k) => `${MGMT}/installments/${seed[k].draftInstallmentId}/void`,
      { reasonCode: "other" },
    ],
    ["GET ajuste", "get", (k) => `${MGMT}/adjustments/${seed[k].adjustmentId}`],
    [
      "POST aplicar ajuste",
      "post",
      (k) => `${MGMT}/adjustments/${seed[k].adjustmentId}/apply`,
      { manualAmount: 150000, note: "Acuerdo cruzado" },
    ],
    [
      "POST omitir ajuste",
      "post",
      (k) => `${MGMT}/adjustments/${seed[k].adjustmentId}/skip`,
      { reason: "other" },
    ],
    ["POST revertir ajuste", "post", (k) => `${MGMT}/adjustments/${seed[k].adjustmentId}/revert`],
    ["POST descartar alerta", "post", (k) => `${MGMT}/alerts/${seed[k].alertId}/dismiss`],
  ];
  const withMissingId = (path: string, id: string): string => path.replace(id, randomUUID());

  for (const [mine, theirs] of [
    ["a", "b"],
    ["b", "a"],
  ] as const) {
    for (const role of ["owner", "admin"] as const) {
      it(`${role} de ${mine.toUpperCase()}: lo de ${theirs.toUpperCase()} da el MISMO 404 que un ID inexistente (con y sin x-tenant-id) y nada cambia`, async () => {
        const before = await bothSnapshots(world);
        for (const [name, method, path, body] of probes) {
          for (const forged of [false, true]) {
            const headers = {
              ...bearer(world.panelToken(mine, role)),
              ...(forged ? { "x-tenant-id": seed[theirs].id } : {}),
            };
            const url = path(theirs);
            const id = url.split("/").find((part) => /^[0-9a-f-]{36}$/.test(part))!;
            const foreign = await send(world.app, method, url, headers, body);
            const missing = await send(world.app, method, withMissingId(url, id), headers, body);
            expect(foreign.status, `${name}: recurso ajeno`).toBe(404);
            expect(missing.status, `${name}: recurso inexistente`).toBe(404);
            expect(foreign.body, `${name}: cuerpo distinguible`).toEqual(missing.body);
            for (const marker of tenantMarkers(world, theirs)) {
              expect(foreign.text, `${name} filtra ${marker}`).not.toContain(marker);
            }
          }
        }
        await expectUnchanged(world, before, "404 de recurso ajeno");
      });
    }

    it(`el agente de ${mine.toUpperCase()} ve y edita lineas del borrador PROPIO pero no el de ${theirs.toUpperCase()} (404); emitir y descartar son 403 antes de mirar el recurso`, async () => {
      const before = await bothSnapshots(world);
      const token = bearer(world.panelToken(mine, "agent"));
      const own = await send(
        world.app,
        "get",
        `${MGMT}/installments/${seed[mine].draftInstallmentId}`,
        token,
      );
      expect(own.status).toBe(200);
      for (const [method, url, body] of [
        ["get", `${MGMT}/installments/${seed[theirs].draftInstallmentId}`, undefined],
        [
          "put",
          `${MGMT}/installments/${seed[theirs].draftInstallmentId}/lines`,
          { lines: [{ kind: "rent", description: "Cruzada", amount: 1 }] },
        ],
      ] as const) {
        const res = await send(world.app, method, url, token, body);
        expect(res.status, `${method} ${url}`).toBe(404);
      }
      for (const url of [
        `${MGMT}/installments/${seed[theirs].draftInstallmentId}/issue`,
        `${MGMT}/installments/${seed[mine].draftInstallmentId}/issue`,
      ]) {
        expect((await send(world.app, "post", url, token)).status, url).toBe(403);
      }
      await expectUnchanged(world, before, "agente");
    });
  }

  it("un token de A con el tid de B no abre la cuota, el ajuste ni la alerta de B, ni los de A (y B no cambia)", async () => {
    const before = await bothSnapshots(world);
    const forged = bearer(world.forgedTenantToken("a", "b"));
    for (const path of [
      `${MGMT}/installments/${seed.b.installmentId}`,
      `${MGMT}/installments/${seed.a.installmentId}`,
      `${MGMT}/adjustments/${seed.b.adjustmentId}`,
      `${MGMT}/adjustments/${seed.a.adjustmentId}`,
    ]) {
      const res = await send(world.app, "get", path, forged);
      expect([401, 403, 404], `token manipulado ${path} -> ${String(res.status)}`).toContain(
        res.status,
      );
      for (const marker of [...tenantMarkers(world, "a"), ...tenantMarkers(world, "b")]) {
        expect(res.text).not.toContain(marker);
      }
    }
    await expectUnchanged(world, before, "token manipulado");
  });

  it("los listados traen solo lo propio y los filtros por un contrato ajeno no devuelven nada", async () => {
    for (const [mine, theirs] of [
      ["a", "b"],
      ["b", "a"],
    ] as const) {
      const headers = bearer(world.panelToken(mine, "owner"));
      for (const path of [
        `${MGMT}/installments`,
        `${MGMT}/installments?contractId=${seed[theirs].contractId}`,
        `${MGMT}/adjustments`,
        `${MGMT}/adjustments?contractId=${seed[theirs].contractId}`,
        `${MGMT}/alerts`,
        `${MGMT}/alerts/summary`,
      ]) {
        const res = await send(world.app, "get", path, headers);
        expect(res.status, path).toBe(200);
        for (const marker of tenantMarkers(world, theirs)) {
          expect(res.text, `${path} filtra ${marker}`).not.toContain(marker);
        }
      }
      const installments = await send(world.app, "get", `${MGMT}/installments`, headers);
      expect(installments.text).toContain(seed[mine].draftInstallmentId);
      expect(installments.text).toContain(seed[mine].installmentId);
      const adjustments = await send(world.app, "get", `${MGMT}/adjustments`, headers);
      expect(adjustments.text).toContain(seed[mine].adjustmentId);
      const alerts = await send(world.app, "get", `${MGMT}/alerts`, headers);
      expect(alerts.text).toContain(seed[mine].alertId);
      for (const path of [
        `${MGMT}/installments?contractId=${seed[theirs].contractId}`,
        `${MGMT}/adjustments?contractId=${seed[theirs].contractId}`,
      ]) {
        const filtered = await send(world.app, "get", path, headers);
        expect(filtered.body.data.total, path).toBe(0);
      }
    }
  });

  it("SEC-21 · un cuerpo que nombra un cargo programado del otro tenant da 422 y nada cambia (control: con uno propio funciona)", async () => {
    for (const [mine, theirs] of [
      ["a", "b"],
      ["b", "a"],
    ] as const) {
      const token = bearer(world.panelToken(mine, "owner"));
      const url = `${MGMT}/installments/${seed[mine].draftInstallmentId}/lines`;
      const before = await bothSnapshots(world);
      const crossed = await send(world.app, "put", url, token, {
        lines: [
          {
            kind: "expenses",
            description: "Expensas cruzadas",
            amount: 5000,
            templateId: seed[theirs].lineTemplateId,
          },
        ],
      });
      expect(crossed.status, crossed.text).toBe(422);
      for (const marker of tenantMarkers(world, theirs)) {
        expect(crossed.text).not.toContain(marker);
      }
      await expectUnchanged(world, before, "cargo programado ajeno");
      // Control: el mismo cuerpo con un cargo PROPIO se acepta (la linea queda en el borrador del tenant).
      const own = await send(world.app, "put", url, token, {
        lines: [
          {
            kind: "expenses",
            description: "Expensas propias",
            amount: 5000,
            templateId: seed[mine].lineTemplateId,
          },
        ],
      });
      expect(own.status, own.text).toBe(200);
      const after = await snapshotTenant(world.migrator, seed[theirs].id);
      expect(diffSnapshots(before[theirs], after)).toEqual([]);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
/** Contrato ACTIVO propio de la suite de jobs, con su inmueble, titular (100 %) e inquilino. Idempotente por `id`. */
async function seedActiveContract(
  client: Client,
  tenantId: string,
  userId: string,
  spec: {
    id: string;
    number: number;
    startDate: string;
    endDate: string;
    firstInstallmentPeriod: string;
    index?: { type: "ipc"; every: number; lagMonths: number } | undefined;
  },
): Promise<void> {
  if ((await client.query(`SELECT 1 FROM "LeaseContract" WHERE "id" = $1`, [spec.id])).rowCount) {
    return;
  }
  const type = (await client.query<{ id: string }>(`SELECT "id" FROM "PropertyType" LIMIT 1`))
    .rows[0]!.id;
  await client.query("BEGIN");
  try {
    const property = (
      await client.query<{ id: string }>(
        `INSERT INTO "Property" ("tenantId","propertyTypeId","address") VALUES ($1,$2,$3) RETURNING "id"`,
        [tenantId, type, `Calle Cuotas Iso ${spec.number}`],
      )
    ).rows[0]!.id;
    const owner = (
      await client.query<{ id: string }>(
        `INSERT INTO "Person" ("tenantId","kind","name","roles") VALUES ($1,'natural',$2,ARRAY['owner']) RETURNING "id"`,
        [tenantId, `Titular Cuotas Iso ${spec.number}`],
      )
    ).rows[0]!.id;
    const lessee = (
      await client.query<{ id: string }>(
        `INSERT INTO "Person" ("tenantId","kind","name","roles") VALUES ($1,'natural',$2,ARRAY['lessee']) RETURNING "id"`,
        [tenantId, `Inquilino Cuotas Iso ${spec.number}`],
      )
    ).rows[0]!.id;
    await client.query(
      `INSERT INTO "LeaseContract"
         ("id","tenantId","number","propertyId","lesseeId","status","regime","startDate","endDate","currency","baseRentAmount",
          "currentRentAmount","indexType","adjustEveryMonths","indexLagMonths","indexLagDays","dueDay","lateFeeDailyBp",
          "lateFeeDestination","adminFeeBp","adminFeeBase","firstInstallmentPeriod","adjustmentAnchor","activatedAt","activatedBy")
       VALUES ($1,$2,$3,$4,$5,'active','dnu70_2023',$6,$7,'ARS',100000,100000,$8,$9,$10,0,10,0,'owner',0,'rent',$11,$6,now(),$12)`,
      [
        spec.id,
        tenantId,
        spec.number,
        property,
        lessee,
        spec.startDate,
        spec.endDate,
        spec.index ? spec.index.type : "none",
        spec.index ? spec.index.every : null,
        spec.index ? spec.index.lagMonths : 0,
        spec.firstInstallmentPeriod,
        userId,
      ],
    );
    await client.query(
      `INSERT INTO "LeaseContractOwner" ("tenantId","contractId","personId","shareBp") VALUES ($1,$2,$3,10000)`,
      [tenantId, spec.id, owner],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

const ids = (prefix: string) => ({
  a: `${prefix}-0000-4000-8000-0000000000a1`,
  b: `${prefix}-0000-4000-8000-0000000000b1`,
});

/** Instantes de la suite: cada uno cae en un dia (y hora) local distinto en Cordoba (UTC-3) y en Tokyo (UTC+9). */
const at = (iso: string): FakeClock => new FakeClock(iso);

describe("SEC-28 / SEC-34 · adjustments-prepare con dos zonas horarias: el corte de dia de un tenant no afecta al otro", () => {
  const contract = ids("5ec28a01");
  const adjustmentsOf = async (key: TenantKey) =>
    (
      await migrator.query<{ period: string; status: string; tenantId: string }>(
        `SELECT to_char("effectivePeriod",'YYYY-MM-DD') AS period, "status", "tenantId" FROM "RentAdjustment" WHERE "contractId" = $1`,
        [contract[key]],
      )
    ).rows;
  const lastRunOf = async (key: TenantKey) =>
    (
      await migrator.query<{ day: string | null }>(
        `SELECT "adjustmentsLastRunOn"::text AS day FROM "ManagementSettings" WHERE "tenantId" = $1`,
        [seed[key].id],
      )
    ).rows[0]?.day ?? null;

  beforeAll(async () => {
    for (const key of ["a", "b"] as const) {
      await migrator.query(
        `INSERT INTO "ManagementSettings" ("tenantId") VALUES ($1) ON CONFLICT DO NOTHING`,
        [seed[key].id],
      );
      // IPC trimestral con ancla 2026-09-01 y 2 meses de rezago: el ajuste de 2026-12-01 se prepara 30 dias antes (2026-11-01 local).
      await seedActiveContract(migrator, seed[key].id, seed[key].ownerId, {
        id: contract[key],
        number: 9101,
        startDate: "2026-09-01",
        endDate: "2028-08-31",
        firstInstallmentPeriod: "2026-09-01",
        index: { type: "ipc", every: 3, lagMonths: 2 },
      });
    }
  });

  it("en el instante en que es 2026-10-31 en Cordoba y 2026-11-01 en Tokyo, solo B crea su ajuste; correrlo solo para A no toca a B", async () => {
    const T = "2026-10-31T20:00:00.000Z";
    const beforeB = await snapshotTenant(migrator, seed.b.id);
    const onlyA = await runAdjustmentsPrepare({ sequelize: world.sequelize }, at(T), {
      tenantIds: [seed.a.id],
    });
    expect(onlyA.tenantErrors + onlyA.contractErrors).toBe(0);
    expect(
      await adjustmentsOf("a"),
      "para A todavia es 10-31: faltan 31 dias (el ajuste se prepara 30 dias antes)",
    ).toEqual([]);
    expect(await lastRunOf("a")).toBe("2026-10-31");
    expect(diffSnapshots(beforeB, await snapshotTenant(migrator, seed.b.id))).toEqual([]);
    expect(await lastRunOf("b"), "B no corrio").toBeNull();

    const beforeA = await snapshotTenant(migrator, seed.a.id);
    const all = await runAdjustmentsPrepare({ sequelize: world.sequelize }, at(T), {
      tenantIds: [seed.a.id, seed.b.id],
    });
    expect(all.tenantErrors + all.contractErrors).toBe(0);
    expect(all.skippedAlreadyRan, "A ya corrio su 10-31").toBe(1);
    expect(await adjustmentsOf("b")).toEqual([
      { period: "2026-12-01", status: "pending_index", tenantId: seed.b.id },
    ]);
    expect(await lastRunOf("b"), "el dia de B es el suyo (Tokyo), no el de A").toBe("2026-11-01");
    expect(diffSnapshots(beforeA, await snapshotTenant(migrator, seed.a.id))).toEqual([]);
    expect(await adjustmentsOf("a")).toEqual([]);
  });

  it("tres horas despues A cruza su medianoche y crea el suyo; B no vuelve a correr ese dia local (y nada se duplica)", async () => {
    const beforeB = await snapshotTenant(migrator, seed.b.id);
    const run = await runAdjustmentsPrepare(
      { sequelize: world.sequelize },
      at("2026-11-01T03:00:00.000Z"),
      {
        tenantIds: [seed.a.id, seed.b.id],
      },
    );
    expect(run.tenantErrors + run.contractErrors).toBe(0);
    expect(run.skippedAlreadyRan, "B ya corrio el 11-01 de Tokyo").toBe(1);
    expect(await adjustmentsOf("a")).toEqual([
      { period: "2026-12-01", status: "pending_index", tenantId: seed.a.id },
    ]);
    expect(await lastRunOf("a")).toBe("2026-11-01");
    expect(diffSnapshots(beforeB, await snapshotTenant(migrator, seed.b.id))).toEqual([]);
  });

  it("idempotente: una nueva pasada el mismo dia local de cada tenant no cambia ninguna fila", async () => {
    const before = {
      a: await snapshotTenant(migrator, seed.a.id),
      b: await snapshotTenant(migrator, seed.b.id),
    };
    const run = await runAdjustmentsPrepare(
      { sequelize: world.sequelize },
      at("2026-11-01T05:00:00.000Z"),
      {
        tenantIds: [seed.a.id, seed.b.id],
      },
    );
    expect(run.created + run.promoted).toBe(0);
    expect(run.skippedAlreadyRan).toBe(2);
    expect(diffSnapshots(before.a, await snapshotTenant(migrator, seed.a.id))).toEqual([]);
    expect(diffSnapshots(before.b, await snapshotTenant(migrator, seed.b.id))).toEqual([]);
  });
});

describe("SEC-28 / SEC-34 · management-alerts con dos zonas horarias: a las 07:00 locales de cada tenant, no antes", () => {
  const contract = ids("5ec28a02");
  const draft = ids("5ec28a03");
  const alertsOf = async (key: TenantKey) =>
    (
      await migrator.query<{ installmentId: string; tenantId: string; severity: string }>(
        `SELECT "installmentId", "tenantId", "severity" FROM "Alert" WHERE "type" = 'installment_draft' AND "installmentId" = $1`,
        [draft[key]],
      )
    ).rows;
  const lastRunOf = async (key: TenantKey) =>
    (
      await migrator.query<{ day: string | null }>(
        `SELECT "alertsLastRunOn"::text AS day FROM "ManagementSettings" WHERE "tenantId" = $1`,
        [seed[key].id],
      )
    ).rows[0]?.day ?? null;

  beforeAll(async () => {
    for (const key of ["a", "b"] as const) {
      await migrator.query(
        `INSERT INTO "ManagementSettings" ("tenantId") VALUES ($1) ON CONFLICT DO NOTHING`,
        [seed[key].id],
      );
      await seedActiveContract(migrator, seed[key].id, seed[key].ownerId, {
        id: contract[key],
        number: 9102,
        startDate: "2026-01-01",
        endDate: "2028-12-31",
        // El primer periodo es lejano: `installments-generate` no toca este contrato ni su borrador.
        firstInstallmentPeriod: "2030-01-01",
      });
      await migrator.query(
        `INSERT INTO "Installment" ("id","tenantId","contractId","periodMonth","dueDate","status","reviewReason")
         VALUES ($1,$2,$3,'2026-11-01','2026-11-10','draft','variable_amount') ON CONFLICT DO NOTHING`,
        [draft[key], seed[key].id, contract[key]],
      );
    }
  });

  it("a las 09:00Z son las 06:00 en Cordoba y las 18:00 en Tokyo: solo B calcula sus alertas; A espera", async () => {
    const run = await runManagementAlerts(
      { sequelize: world.sequelize },
      at("2026-11-10T09:00:00.000Z"),
      {
        tenantIds: [seed.a.id, seed.b.id],
      },
    );
    expect(run.tenantErrors + run.invalidAlerts).toBe(0);
    expect(run.processed).toBe(1);
    expect(run.skippedNotDue).toBe(1);
    expect(await alertsOf("b")).toEqual([
      { installmentId: draft.b, tenantId: seed.b.id, severity: "warning" },
    ]);
    expect(await alertsOf("a"), "A todavia no cumplio las 07:00 locales").toEqual([]);
    expect(await lastRunOf("a")).toBeNull();
    expect(await lastRunOf("b")).toBe("2026-11-10");
  });

  it("a las 10:00Z son las 07:00 en Cordoba: A calcula las suyas; B ya corrio su dia y no cambia", async () => {
    const beforeB = await snapshotTenant(migrator, seed.b.id);
    const run = await runManagementAlerts(
      { sequelize: world.sequelize },
      at("2026-11-10T10:00:00.000Z"),
      {
        tenantIds: [seed.a.id, seed.b.id],
      },
    );
    expect(run.tenantErrors + run.invalidAlerts).toBe(0);
    expect(run.processed).toBe(1);
    expect(await alertsOf("a")).toEqual([
      { installmentId: draft.a, tenantId: seed.a.id, severity: "warning" },
    ]);
    expect(await lastRunOf("a")).toBe("2026-11-10");
    expect(diffSnapshots(beforeB, await snapshotTenant(migrator, seed.b.id))).toEqual([]);
  });

  it("idempotente: una tercera pasada ese dia no crea, cambia ni resuelve nada", async () => {
    const before = {
      a: await snapshotTenant(migrator, seed.a.id),
      b: await snapshotTenant(migrator, seed.b.id),
    };
    const run = await runManagementAlerts(
      { sequelize: world.sequelize },
      at("2026-11-10T10:30:00.000Z"),
      {
        tenantIds: [seed.a.id, seed.b.id],
      },
    );
    expect(run.processed).toBe(0);
    expect(run.created + run.updated + run.reopened + run.resolved).toBe(0);
    expect(diffSnapshots(before.a, await snapshotTenant(migrator, seed.a.id))).toEqual([]);
    expect(diffSnapshots(before.b, await snapshotTenant(migrator, seed.b.id))).toEqual([]);
  });
});

describe("SEC-28 / SEC-34 · installments-generate con dos zonas horarias: la cuota del mes se genera al empezar ese mes LOCAL", () => {
  const contract = ids("5ec28a04");
  const periodsOf = async (key: TenantKey) =>
    (
      await migrator.query<{
        period: string;
        status: string;
        total: string;
        tenantId: string;
        tx: string | null;
      }>(
        `SELECT to_char("periodMonth",'YYYY-MM-DD') AS period, "status", "totalAmount"::text AS total, "tenantId",
                "issueTransactionId" AS tx
           FROM "Installment" WHERE "contractId" = $1 ORDER BY "periodMonth"`,
        [contract[key]],
      )
    ).rows;
  const txCount = async (key: TenantKey) =>
    Number(
      (
        await migrator.query<{ n: string }>(
          `SELECT count(*) AS n FROM "LedgerTransaction" WHERE "tenantId" = $1`,
          [seed[key].id],
        )
      ).rows[0]!.n,
    );
  const run = async (iso: string, tenantIds: string[]) => {
    const summary = await generateInstallments({ sequelize: world.sequelize }, at(iso), {
      tenantIds,
    });
    expect(summary.tenantErrors + summary.contractErrors, JSON.stringify(summary)).toBe(0);
    return summary;
  };

  beforeAll(async () => {
    for (const key of ["a", "b"] as const) {
      await seedActiveContract(migrator, seed[key].id, seed[key].ownerId, {
        id: contract[key],
        number: 9100,
        startDate: "2026-12-01",
        endDate: "2028-11-30",
        firstInstallmentPeriod: "2026-12-01",
      });
    }
  });

  it("a las 20:00Z del 31-12 es 17:00 en Cordoba y 05:00 del 1-1 en Tokyo: A emite diciembre y B, diciembre y enero (cada uno con su asiento)", async () => {
    const T = "2026-12-31T20:00:00.000Z";
    // Solo para A: B no se toca.
    const beforeB = await snapshotTenant(migrator, seed.b.id);
    await run(T, [seed.a.id]);
    expect(diffSnapshots(beforeB, await snapshotTenant(migrator, seed.b.id))).toEqual([]);
    expect(await periodsOf("b")).toEqual([]);
    expect((await periodsOf("a")).map((p) => p.period)).toEqual(["2026-12-01"]);

    const beforeA = await snapshotTenant(migrator, seed.a.id);
    await run(T, [seed.a.id, seed.b.id]);
    expect(
      diffSnapshots(beforeA, await snapshotTenant(migrator, seed.a.id)),
      "A no cambia",
    ).toEqual([]);
    expect((await periodsOf("a")).map((p) => p.period)).toEqual(["2026-12-01"]);
    const b = await periodsOf("b");
    expect(b.map((p) => p.period)).toEqual(["2026-12-01", "2027-01-01"]);
    for (const row of [...(await periodsOf("a")), ...b]) {
      expect(row.status).toBe("issued");
      expect(row.total).toBe("100000");
      expect(row.tx, "cada cuota emitida tiene su asiento A").not.toBeNull();
    }
    // Ninguna cuota referencia un asiento ni un contrato de otro tenant.
    for (const key of ["a", "b"] as const) {
      const { rows } = await migrator.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM "Installment" i JOIN "LedgerTransaction" t ON t."id" = i."issueTransactionId"
          WHERE i."tenantId" = $1 AND t."tenantId" <> $1`,
        [seed[key].id],
      );
      expect(rows[0]!.n).toBe(0);
    }
  });

  it("un segundo antes de la medianoche de Cordoba (02:59:59Z) A todavia no genera enero; a las 03:00:00Z si", async () => {
    await run("2027-01-01T02:59:59.000Z", [seed.a.id, seed.b.id]);
    expect((await periodsOf("a")).map((p) => p.period)).toEqual(["2026-12-01"]);
    await run("2027-01-01T03:00:00.000Z", [seed.a.id, seed.b.id]);
    expect((await periodsOf("a")).map((p) => p.period)).toEqual(["2026-12-01", "2027-01-01"]);
    expect(
      (await periodsOf("b")).map((p) => p.period),
      "B no genera dos veces",
    ).toEqual(["2026-12-01", "2027-01-01"]);
  });

  it("idempotente: otra pasada (y una segunda replica) no agrega cuotas ni asientos", async () => {
    const before = {
      a: await snapshotTenant(migrator, seed.a.id),
      b: await snapshotTenant(migrator, seed.b.id),
      txA: await txCount("a"),
      txB: await txCount("b"),
    };
    await run("2027-01-01T03:00:00.000Z", [seed.a.id, seed.b.id]);
    await Promise.all([
      run("2027-01-01T03:00:00.000Z", [seed.a.id, seed.b.id]),
      run("2027-01-01T03:00:00.000Z", [seed.a.id, seed.b.id]),
    ]);
    expect(diffSnapshots(before.a, await snapshotTenant(migrator, seed.a.id))).toEqual([]);
    expect(diffSnapshots(before.b, await snapshotTenant(migrator, seed.b.id))).toEqual([]);
    expect(await txCount("a")).toBe(before.txA);
    expect(await txCount("b")).toBe(before.txB);
  });
});

describe("SEC-34 · los jobs del hito no hacen nada con un tenant bloqueado, cancelado, sin la feature `management`, y el fallo de uno no frena al otro", () => {
  const contract = ids("5ec28a05");
  const noOwners = ids("5ec28a06");

  /** Estado y motivo de un tenant, como el backoffice (el trigger de `Tenant` solo lo permite al rol superadmin). */
  async function setStatus(key: TenantKey, status: string, reason: string | null): Promise<void> {
    await migrator.query("BEGIN");
    try {
      await migrator.query(`SELECT set_config('app.role', 'superadmin', true)`);
      await migrator.query(
        `UPDATE "Tenant" SET "status" = $2, "statusReason" = $3 WHERE "id" = $1`,
        [seed[key].id, status, reason],
      );
      await migrator.query("COMMIT");
    } catch (error) {
      await migrator.query("ROLLBACK").catch(() => undefined);
      throw error;
    }
  }
  const periodsOf = async (key: TenantKey) =>
    (
      await migrator.query<{ period: string }>(
        `SELECT to_char("periodMonth",'YYYY-MM-DD') AS period FROM "Installment" WHERE "contractId" = $1 ORDER BY 1`,
        [contract[key]],
      )
    ).rows.map((r) => r.period);

  beforeAll(async () => {
    for (const key of ["a", "b"] as const) {
      await seedActiveContract(migrator, seed[key].id, seed[key].ownerId, {
        id: contract[key],
        number: 9103,
        startDate: "2027-02-01",
        endDate: "2029-01-31",
        firstInstallmentPeriod: "2027-02-01",
      });
    }
  });

  const T = "2027-02-10T15:00:00.000Z";
  const allThree = async (tenantIds: string[]) => {
    const generated = await generateInstallments({ sequelize: world.sequelize }, at(T), {
      tenantIds,
    });
    const adjustments = await runAdjustmentsPrepare({ sequelize: world.sequelize }, at(T), {
      tenantIds,
    });
    const alerts = await runManagementAlerts({ sequelize: world.sequelize }, at(T), { tenantIds });
    for (const summary of [generated, adjustments, alerts]) {
      expect(summary.tenantErrors, JSON.stringify(summary)).toBe(0);
    }
    return { generated, adjustments, alerts };
  };

  for (const [status, reason] of [
    ["blocked", "admin_action"],
    ["site_suspended", null],
    ["canceled", "subscription_canceled"],
  ] as const) {
    it(`un tenant ${status} no genera cuotas, ajustes ni alertas aunque haya trabajo pendiente; A, activo, si`, async () => {
      await setStatus("b", status, reason);
      try {
        const beforeB = await snapshotTenant(migrator, seed.b.id);
        await allThree([seed.a.id, seed.b.id]);
        expect(
          diffSnapshots(beforeB, await snapshotTenant(migrator, seed.b.id)),
          `B (${status}) no cambia`,
        ).toEqual([]);
        expect(await periodsOf("b")).toEqual([]);
        expect(await periodsOf("a"), "A, activo, si genera").toContain("2027-02-01");
      } finally {
        await setStatus("b", "active", null);
      }
    });
  }

  it("el tenant sin la feature `management` no genera cuotas, ajustes ni alertas (y con ella, si: la prueba no es vacua)", async () => {
    await migrator.query(
      `UPDATE "TenantFeature" SET "enabled" = false WHERE "tenantId" = $1 AND "featureKey" = 'management'`,
      [seed.b.id],
    );
    try {
      const beforeB = await snapshotTenant(migrator, seed.b.id);
      const { generated, adjustments, alerts } = await allThree([seed.b.id]);
      expect(diffSnapshots(beforeB, await snapshotTenant(migrator, seed.b.id))).toEqual([]);
      expect(generated.tenants).toBe(0);
      expect(adjustments.skippedNoFeature).toBe(1);
      expect(alerts.skippedNoFeature).toBe(1);
      expect(await periodsOf("b")).toEqual([]);
    } finally {
      await migrator.query(
        `UPDATE "TenantFeature" SET "enabled" = true WHERE "tenantId" = $1 AND "featureKey" = 'management'`,
        [seed.b.id],
      );
    }
    await allThree([seed.b.id]);
    expect(await periodsOf("b"), "con la feature, B genera su cuota").toContain("2027-02-01");
  });

  it("un contrato de B que falla (sin propietarios) se anota y se reintenta, y no frena ni cambia nada de A", async () => {
    // Un contrato activo sin titulares no se puede emitir (`ownersRequired`): la cuota de su primer periodo falla en B.
    for (const key of ["a", "b"] as const) {
      await seedActiveContract(migrator, seed[key].id, seed[key].ownerId, {
        id: noOwners[key],
        number: 9104,
        startDate: "2027-03-01",
        endDate: "2029-02-28",
        firstInstallmentPeriod: "2027-03-01",
      });
    }
    await migrator.query(`DELETE FROM "LeaseContractOwner" WHERE "contractId" = $1`, [noOwners.b]);
    const run = await generateInstallments(
      { sequelize: world.sequelize },
      at("2027-03-10T15:00:00.000Z"),
      { tenantIds: [seed.b.id, seed.a.id] },
    );
    expect(run.contractErrors, JSON.stringify(run)).toBe(1);
    expect(run.tenantErrors).toBe(0);
    const rows = await migrator.query<{ contractId: string }>(
      `SELECT "contractId" FROM "Installment" WHERE "contractId" = ANY($1::uuid[]) AND "periodMonth" = '2027-03-01'`,
      [[noOwners.a, noOwners.b]],
    );
    expect(
      rows.rows.map((r) => r.contractId),
      "solo A genero su cuota de marzo",
    ).toEqual([noOwners.a]);
  });
});
