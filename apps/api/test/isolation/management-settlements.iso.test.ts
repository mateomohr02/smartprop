import { randomUUID } from "node:crypto";
import request from "supertest";
import type { Client } from "pg";
import type { Model, ModelStatic } from "sequelize";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CashTransferModel,
  ExpenseModel,
  ExpenseOwnerShareModel,
  OwnerSettlementModel,
  SettlementLineModel,
} from "../../src/db/models/index.js";
import { TenantGuardError } from "../../src/db/tenant-guard.js";
import { MODEL_REGISTRY } from "../../src/db/tenant-models.js";
import { withTenantContext } from "../../src/shared/tenancy/index.js";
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
  sqlCode,
} from "../../test-utils/management-iso.js";
import { issueSettlementsForPayment } from "../../test-utils/management-settlement-fixtures.js";
import { parseCsv } from "../integration/management-reports-fixtures.js";
import { tenantMarkers } from "./engine/routes-engine.js";

/**
 * GESTION · GASTOS, LIQUIDACIONES Y TRASPASOS (GM5-11, D47, D48) · SEC-10, SEC-20, SEC-21, SEC-29 (parcial), SEC-32 y SEC-40 (parcial)
 * sobre `Expense`, `ExpenseOwnerShare`, `OwnerSettlement`, `SettlementLine` y `CashTransfer`, con DOS tenants (A y B) sembrados.
 *
 * El motor de `routes.iso` ya recorre cada ruta con un recurso ajeno (SEC-01) y los casos propios de `management-cases` cubren el 404 de
 * las cajas, los inmuebles, los proveedores y los contratos ajenos al crear un gasto, pagar o traspasar. Aca va lo que ese motor no
 * cubre: el catalogo de Postgres de las cinco tablas, el SQL directo con el `app.tenant_id` del otro tenant, las FK compuestas cruzadas,
 * el guard del ORM, el acceso fuera de un tenant (D20, D47.5), las referencias cruzadas POR CUERPO (exclusiones de un borrador, partes
 * de otro tenant, traspasos entre una caja propia y una ajena, gastos con varias referencias ajenas a la vez), que un item no entre a dos
 * liquidaciones (INV-12 en la base) y que el CSV del libro de A no lleve nada de B. Todo SQL de las pruebas termina en ROLLBACK.
 */
const world = await startIsolationWorld();
const { seed, appClient, migrator } = world;

afterAll(async () => {
  await world.stop();
});

const TABLES = [
  "Expense",
  "ExpenseOwnerShare",
  "OwnerSettlement",
  "SettlementLine",
  "CashTransfer",
] as const;
type Table = (typeof TABLES)[number];

const ORM_MODELS = [
  ["Expense", ExpenseModel],
  ["ExpenseOwnerShare", ExpenseOwnerShareModel],
  ["OwnerSettlement", OwnerSettlementModel],
  ["SettlementLine", SettlementLineModel],
  ["CashTransfer", CashTransferModel],
] as unknown as readonly (readonly [Table, ModelStatic<Model>])[];

beforeAll(async () => {
  for (const key of ["a", "b"] as const) {
    await migrator.query(
      `INSERT INTO "TenantFeature" ("tenantId","featureKey","enabled","source")
       VALUES ($1,'management',true,'addon') ON CONFLICT DO NOTHING`,
      [seed[key].id],
    );
  }
});

/** La fila sembrada de cada tabla (la liquidacion sembrada esta anulada: para modificarla se crea un borrador propio con `ownDraft`). */
const rowOf = (table: Table, key: TenantKey): string =>
  ({
    Expense: seed[key].expenseId,
    ExpenseOwnerShare: seed[key].expenseOwnerShareId,
    OwnerSettlement: seed[key].ownerSettlementId,
    SettlementLine: seed[key].settlementLineId,
    CashTransfer: seed[key].cashTransferId,
  })[table];

/** Borrador propio NUEVO (el unico por propietario y moneda), creado en el contexto del cliente: admite lineas y cambios. */
async function ownDraft(
  client: Client,
  key: TenantKey,
  currency: "ARS" | "USD" = "ARS",
): Promise<string> {
  return (
    await client.query<{ id: string }>(
      `INSERT INTO "OwnerSettlement" ("tenantId","ownerPersonId","currency","cutoffDate","createdBy")
       VALUES ($1,$2,$3,'2026-12-31',$4) RETURNING "id"`,
      [seed[key].id, seed[key].ownerPersonId, currency, seed[key].ownerId],
    )
  ).rows[0]!.id;
}

/** La base rechaza el INSERT cruzado con 42501; en las lineas, antes puede frenarlo el disparador que no ve la liquidacion ajena (23514). */
const REJECTED_INSERT = (table: Table): readonly string[] =>
  table === "SettlementLine" ? ["42501", "23514"] : ["42501"];

/** Asiento nuevo de un tenant (las tablas de gestion exigen uno propio y UNICO), creado en el contexto del cliente. */
async function freshTransaction(client: Client, tenantId: string): Promise<string> {
  return (
    await client.query<{ id: string }>(
      `INSERT INTO "LedgerTransaction" ("tenantId","kind","occurredOn","sourceType","sourceId","idempotencyKey")
       VALUES ($1,'opening_balance','2026-01-01','import_job',gen_random_uuid(),$2) RETURNING "id"`,
      [tenantId, `iso-gm5-11-${randomUUID()}`],
    )
  ).rows[0]!.id;
}

/**
 * INSERT valido de cada tabla; `victim` es el tenant que el insert DECLARA en `tenantId` (y de quien son los padres). `own` arma antes
 * lo que el INSERT necesita y no es unico en la siembra (un asiento propio, un titular distinto): solo el control con el tenant propio.
 */
const insertFor: Record<
  Table,
  (client: Client, victim: TenantKey, own: boolean) => Promise<unknown>
> = {
  Expense: async (c, v, own) =>
    c.query(
      `INSERT INTO "Expense" ("tenantId","chargedTo","propertyId","contractId","supplierId","category","description","amount","currency",
                              "incurredOn","registerTransactionId","idempotencyKey","requestHash","createdBy")
       VALUES ($1,'owner',$2,$3,$4,'repair','Sonda de aislamiento',100,'ARS','2026-03-01',$5,$6,$7,$8)`,
      [
        seed[v].id,
        seed[v].propertyId,
        seed[v].contractId,
        seed[v].supplierPersonId,
        own ? await freshTransaction(c, seed[v].id) : seed[v].ledgerTransactionId,
        `iso-gm5-11-${randomUUID()}`,
        "e".repeat(64),
        seed[v].ownerId,
      ],
    ),
  ExpenseOwnerShare: async (c, v, own) => {
    // El control necesita un gasto propio NUEVO (la parte sembrada ya ocupa el par gasto-titular); el cruzado usa el sembrado.
    const expenseId = own
      ? (
          await c.query<{ id: string }>(
            `INSERT INTO "Expense" ("tenantId","chargedTo","propertyId","contractId","supplierId","category","description","amount","currency",
                                    "incurredOn","registerTransactionId","idempotencyKey","requestHash","createdBy")
             VALUES ($1,'owner',$2,$3,$4,'repair','Gasto de control',1,'ARS','2026-03-01',$5,$6,$7,$8) RETURNING "id"`,
            [
              seed[v].id,
              seed[v].propertyId,
              seed[v].contractId,
              seed[v].supplierPersonId,
              await freshTransaction(c, seed[v].id),
              `iso-gm5-11-${randomUUID()}`,
              "e".repeat(64),
              seed[v].ownerId,
            ],
          )
        ).rows[0]!.id
      : seed[v].expenseId;
    return c.query(
      `INSERT INTO "ExpenseOwnerShare" ("tenantId","expenseId","ownerPersonId","amount") VALUES ($1,$2,$3,1)`,
      [seed[v].id, expenseId, seed[v].ownerPersonId],
    );
  },
  OwnerSettlement: async (c, v) =>
    c.query(
      `INSERT INTO "OwnerSettlement" ("tenantId","ownerPersonId","currency","cutoffDate","createdBy")
       VALUES ($1,$2,'USD','2026-12-31',$3)`,
      [seed[v].id, seed[v].ownerPersonId, seed[v].ownerId],
    ),
  SettlementLine: async (c, v, own) =>
    c.query(
      `INSERT INTO "SettlementLine" ("tenantId","settlementId","position","kind","referenceType","referenceId","contractId","propertyId","amount")
       VALUES ($1,$2,1,'collection','payment_owner_share',$3,$4,$5,$6)`,
      [
        seed[v].id,
        own ? await ownDraft(c, v) : seed[v].ownerSettlementId,
        seed[v].paymentOwnerShareId,
        seed[v].contractId,
        seed[v].propertyId,
        seed[v].leasePaymentAmount,
      ],
    ),
  CashTransfer: async (c, v, own) =>
    c.query(
      `INSERT INTO "CashTransfer" ("tenantId","kind","fromCashAccountId","toCashAccountId","amount","occurredOn","idempotencyKey",
                                   "requestHash","transactionId","createdBy")
       VALUES ($1,'between_accounts',$2,$3,1,CURRENT_DATE,$4,$5,$6,$7)`,
      [
        seed[v].id,
        seed[v].cashAccountId,
        seed[v].bankCashAccountId,
        `iso-gm5-11-${randomUUID()}`,
        "f".repeat(64),
        own ? await freshTransaction(c, seed[v].id) : seed[v].ledgerTransactionId,
        seed[v].ownerId,
      ],
    ),
};

/** UPDATE por id valido sobre una fila propia (control): no cambia nada de forma permanente (ROLLBACK). */
const UPDATE_BY_ID: Record<Table, string> = {
  Expense: `UPDATE "Expense" SET "updatedAt" = now() WHERE "id" = $1`,
  ExpenseOwnerShare: `UPDATE "ExpenseOwnerShare" SET "updatedAt" = now() WHERE "id" = $1`,
  OwnerSettlement: `UPDATE "OwnerSettlement" SET "updatedAt" = now() WHERE "id" = $1`,
  SettlementLine: `SELECT 1`,
  CashTransfer: `UPDATE "CashTransfer" SET "updatedAt" = now() WHERE "id" = $1`,
};

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-20 · catalogo de Postgres: gastos, partes, liquidaciones, lineas y traspasos", () => {
  it("la siembra les da filas a las cinco tablas en AMBOS tenants (si no, las pruebas de abajo serian vacuas)", async () => {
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
      expect(policies.rows.map((p) => p.policyname).sort(), `${table}: politicas`).toEqual(
        table === "SettlementLine"
          ? // Append-only (SEC-22): una politica por comando y ninguna de UPDATE.
            ["tenant_isolation_delete", "tenant_isolation_insert", "tenant_isolation_select"]
          : ["tenant_isolation"],
      );
      for (const policy of policies.rows) {
        expect(policy.cmd, `${table}: comando`).toBe(
          table === "SettlementLine"
            ? policy.policyname.replace("tenant_isolation_", "").toUpperCase()
            : "ALL",
        );
        const text = `${policy.qual ?? ""} ${policy.with_check ?? ""}`;
        expect(text, `${table}`).toContain("app.tenant_id");
        expect(text, `${table}`).toContain("app.role");
        expect(text, `${table}`).not.toMatch(/'superadmin'|'system'/);
        if (policy.cmd !== "SELECT" && policy.cmd !== "DELETE") {
          expect(policy.with_check, `${table}: WITH CHECK`).not.toBeNull();
        }
      }
    }
  });

  it("estan en el MODEL_REGISTRY como `tenant-column`, sin ningun permiso fuera de un tenant, y el rol app tiene EXACTAMENTE sus privilegios", async () => {
    for (const table of TABLES) {
      const entry = MODEL_REGISTRY[table];
      expect(entry.scope, table).toBe("tenant-column");
      for (const flag of [
        "superadminRead",
        "nullInsert",
        "superadminAuditInsert",
        "superadminWrite",
        "superadminRowUpdate",
        "superadminSelf",
        "globalRls",
      ] as const) {
        expect(entry[flag as keyof typeof entry], `${table}.${flag}`).toBeUndefined();
      }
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
      const readonly = await migrator.query<{ select: boolean; insert: boolean }>(
        `SELECT has_table_privilege('readonly', format('%I', $1::text), 'SELECT') AS "select",
                has_table_privilege('readonly', format('%I', $1::text), 'INSERT') AS "insert"`,
        [table],
      );
      expect(readonly.rows[0], `${table}: readonly`).toEqual({ select: false, insert: false });
    }
    // Lineas append-only y liquidaciones y traspasos que no se borran (SEC-22).
    expect(MODEL_REGISTRY.SettlementLine).toMatchObject({
      appPrivileges: ["SELECT", "INSERT", "DELETE"],
    });
    for (const table of [
      "Expense",
      "ExpenseOwnerShare",
      "OwnerSettlement",
      "CashTransfer",
    ] as const) {
      expect(MODEL_REGISTRY[table], table).toMatchObject({
        appPrivileges: ["SELECT", "INSERT", "UPDATE"],
      });
    }
  });

  it("toda clave foranea hacia otra tabla de tenant es compuesta y termina en tenantId (ningun padre se nombra solo por id)", async () => {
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
    expect(rows.length).toBeGreaterThanOrEqual(15);
    for (const row of rows) {
      if (row.target.replace(/"/g, "") === "Tenant") continue;
      expect(row.columns.at(-1), `${row.table}.${row.constraint}`).toBe("tenantId");
      expect(row.columns.length, `${row.table}.${row.constraint}`).toBe(2);
    }
  });

  it("`PaymentOwnerShare.settlementId` tambien es una FK compuesta hacia `OwnerSettlement` (INV-12 no cruza tenants)", async () => {
    const { rows } = await migrator.query<{ target: string; columns: string[] }>(
      `SELECT c.confrelid::regclass::text AS target,
              ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY k(attnum, ord)
                      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum ORDER BY k.ord) AS columns
         FROM pg_constraint c WHERE c.contype = 'f' AND c.conrelid = '"PaymentOwnerShare"'::regclass
          AND c.confrelid = '"OwnerSettlement"'::regclass`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.columns).toEqual(["settlementId", "tenantId"]);
  });

  it("las funciones de estas tablas NO son SECURITY DEFINER y sus disparadores quedan en ENABLE ALWAYS", async () => {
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
    expect(triggers.rows.length).toBeGreaterThanOrEqual(8);
    for (const trigger of triggers.rows) {
      expect(trigger.tgenabled, `${trigger.tgrelid}.${trigger.tgname}`).toBe("A");
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-10 / SEC-20 · un tenant no lee ni escribe filas del otro por SQL con su app.tenant_id", () => {
  for (const [mine, theirs] of [
    ["b", "a"],
    ["a", "b"],
  ] as const) {
    describe(`con app.tenant_id de ${mine.toUpperCase()}`, () => {
      it(`SELECT: solo ve filas propias (todas las propias) y por id o por contenido ninguna de ${theirs.toUpperCase()}`, async () => {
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
              table,
            ).toBe(true);
            expect(
              await countRows(c, table, `"id" = '${rowOf(table, theirs)}'`),
              `${table} por id`,
            ).toBe(0);
          });
        }
        await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
          const foreign = seed[theirs];
          expect(
            await countRows(c, "Expense", `"description" = '${foreign.expenseDescription}'`),
          ).toBe(0);
          expect(
            await countRows(c, "Expense", `"supplierId" = '${foreign.supplierPersonId}'`),
          ).toBe(0);
          expect(
            await countRows(c, "ExpenseOwnerShare", `"expenseId" = '${foreign.expenseId}'`),
          ).toBe(0);
          expect(
            await countRows(c, "OwnerSettlement", `"ownerPersonId" = '${foreign.ownerPersonId}'`),
          ).toBe(0);
          expect(
            await countRows(
              c,
              "SettlementLine",
              `"referenceId" = '${foreign.paymentOwnerShareId}'`,
            ),
          ).toBe(0);
          expect(
            await countRows(c, "CashTransfer", `"fromCashAccountId" = '${foreign.cashAccountId}'`),
          ).toBe(0);
          expect(
            await countRows(
              c,
              "CashTransfer",
              `"toCashAccountId" = '${foreign.bankCashAccountId}'`,
            ),
          ).toBe(0);
          expect(
            await countRows(c, "CashTransfer", `"amount" = ${foreign.cashTransferAmount}`),
          ).toBe(0);
        });
      });

      it("INSERT con el tenantId del otro: 42501 (WITH CHECK) y ninguna fila nueva; el mismo INSERT con el tenant propio SI funciona (control)", async () => {
        const before = await bothSnapshots(world);
        for (const table of TABLES) {
          await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
            expect(REJECTED_INSERT(table), `${table}: INSERT cruzado`).toContain(
              await sqlCode(insertFor[table](c, theirs, false)),
            );
          });
          await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
            expect(
              await sqlCode(insertFor[table](c, mine, true)),
              `${table}: INSERT propio (control)`,
            ).toBeUndefined();
          });
        }
        await expectUnchanged(world, before, "INSERT cruzado");
      });

      it("UPDATE de una fila ajena: 0 filas (con la propia SI cambia); mover una fila al otro tenant: rechazado", async () => {
        const before = await bothSnapshots(world);
        for (const table of TABLES) {
          if (table === "SettlementLine") continue; // append-only: sin UPDATE para app.
          await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
            const foreign = await c.query(UPDATE_BY_ID[table], [rowOf(table, theirs)]);
            expect(foreign.rowCount, `${table}: UPDATE ajeno`).toBe(0);
            const mineId =
              table === "OwnerSettlement" ? await ownDraft(c, mine) : rowOf(table, mine);
            if (table === "CashTransfer") {
              // Un traspaso solo pasa de posted a reversed: el UPDATE propio llega al disparador (23514), o sea que la fila es visible.
              expect(
                await sqlCode(c.query(UPDATE_BY_ID[table], [mineId])),
                `${table}: UPDATE propio`,
              ).toBe("23514");
            } else {
              const own = await c.query(UPDATE_BY_ID[table], [mineId]);
              expect(own.rowCount, `${table}: UPDATE propio`).toBe(1);
            }
          });
          await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
            const code = await sqlCode(
              c.query(`UPDATE "${table}" SET "tenantId" = $2 WHERE "id" = $1`, [
                table === "OwnerSettlement" ? await ownDraft(c, mine) : rowOf(table, mine),
                seed[theirs].id,
              ]),
            );
            expect(["42501", "23514"], `${table}: mover de tenant (${String(code)})`).toContain(
              code,
            );
          });
        }
        await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
          expect(
            await sqlCode(
              c.query(`UPDATE "SettlementLine" SET "amount" = 1 WHERE "id" = $1`, [
                seed[mine].settlementLineId,
              ]),
            ),
            "SettlementLine: UPDATE",
          ).toBe("42501");
        });
        await expectUnchanged(world, before, "UPDATE cruzado");
      });

      it("DELETE: solo las lineas se borran (y una ajena da 0 filas); el resto da 42501; TRUNCATE da 42501", async () => {
        const before = await bothSnapshots(world);
        for (const table of TABLES) {
          await inContext(appClient, { tenantId: seed[mine].id }, async (c) => {
            if (table === "SettlementLine") {
              const foreign = await c.query(`DELETE FROM "SettlementLine" WHERE "id" = $1`, [
                rowOf(table, theirs),
              ]);
              expect(foreign.rowCount, "SettlementLine: DELETE ajeno").toBe(0);
            } else {
              expect(await sqlCode(c.query(`DELETE FROM "${table}"`)), `${table}: DELETE`).toBe(
                "42501",
              );
            }
          });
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

  it("SEC-10 · sin app.tenant_id (o vacio) el rol app no ve ninguna fila de las cinco tablas ni escribe", async () => {
    for (const table of TABLES) {
      for (const ctx of [null, { tenantId: "" }]) {
        await inContext(appClient, ctx, async (c) => {
          expect(await countRows(c, table), `${table} ${JSON.stringify(ctx)}`).toBe(0);
        });
      }
      await inContext(appClient, null, async (c) => {
        expect(REJECTED_INSERT(table), `${table}: INSERT sin tenant`).toContain(
          await sqlCode(insertFor[table](c, "a", false)),
        );
      });
    }
  });

  it("SEC-11 / SEC-12 / SEC-20 · con app.role = system o superadmin (aun con app.tenant_id de A) ninguna fila de las cinco tablas es visible", async () => {
    for (const role of ["system", "superadmin"] as const) {
      for (const table of TABLES) {
        await inContext(appClient, { role }, async (c) => {
          expect(await countRows(c, table), `${table} con rol ${role}`).toBe(0);
        });
        await inContext(appClient, { role, tenantId: seed.a.id }, async (c) => {
          expect(await countRows(c, table), `${table} con rol ${role} y tenant A`).toBe(0);
        });
      }
      await inContext(appClient, { role }, async (c) => {
        expect(
          await sqlCode(insertFor.CashTransfer(c, "a", false)),
          `CashTransfer: INSERT con rol ${role}`,
        ).toBe("42501");
      });
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-21 · FK compuestas `(id, tenantId)`: ninguna fila de gastos, liquidaciones o traspasos apunta a una del otro tenant", () => {
  /** Corre `body` en una transaccion de `migrator` (BYPASSRLS: solo la FK puede frenar) y devuelve el SQLSTATE del ultimo paso. */
  async function crossed(body: (db: Client) => Promise<unknown>): Promise<string | undefined> {
    await migrator.query("BEGIN");
    try {
      return await sqlCode(body(migrator));
    } finally {
      await migrator.query("ROLLBACK");
    }
  }
  const m: TenantKey = "a";
  const t: TenantKey = "b";

  const expenseWith =
    (over: { property?: string; contract?: string; supplier?: string; paidCash?: string }) =>
    async (db: Client) =>
      db.query(
        `INSERT INTO "Expense" ("tenantId","chargedTo","propertyId","contractId","supplierId","category","description","amount","currency",
                              "incurredOn","registerTransactionId","idempotencyKey","requestHash","paidCashAccountId")
       VALUES ($1,'owner',$2,$3,$4,'repair','Cruzado',100,'ARS','2026-03-01',$5,$6,$7,$8)`,
        [
          seed[m].id,
          over.property ?? seed[m].propertyId,
          over.contract ?? seed[m].contractId,
          over.supplier ?? seed[m].supplierPersonId,
          await freshTransaction(db, seed[m].id),
          `iso-fk-${randomUUID()}`,
          "e".repeat(64),
          over.paidCash ?? null,
        ],
      );

  it("Expense → inmueble, contrato, proveedor y caja de pago ajenos: 23503 (o 23514 si antes lo frena el disparador de coherencia)", async () => {
    expect(["23503", "23514"], "inmueble").toContain(
      await crossed(expenseWith({ property: seed[t].propertyId })),
    );
    expect(await crossed(expenseWith({ contract: seed[t].contractId })), "contrato").toBe("23503");
    expect(await crossed(expenseWith({ supplier: seed[t].supplierPersonId })), "proveedor").toBe(
      "23503",
    );
    // El inmueble y el contrato de A, solos, con un proveedor y una caja de A: el control del insert de arriba.
    expect(await crossed(expenseWith({})), "control: todo propio").toBeUndefined();
    expect(["23503", "23514"], "caja de pago").toContain(
      await crossed(expenseWith({ paidCash: seed[t].bankCashAccountId })),
    );
  });

  it("Expense → asiento de reconocimiento ajeno: 23503 (o 23505 si ya lo usa el gasto del otro tenant)", async () => {
    const code = await crossed((db) =>
      db.query(
        `INSERT INTO "Expense" ("tenantId","chargedTo","category","description","amount","currency","incurredOn","registerTransactionId",
                                "idempotencyKey","requestHash")
         VALUES ($1,'agency','repair','Cruzado',100,'ARS','2026-03-01',$2,$3,$4)`,
        [seed[m].id, seed[t].ledgerTransactionId, `iso-fk-${randomUUID()}`, "e".repeat(64)],
      ),
    );
    expect(["23503", "23505"]).toContain(code);
  });

  it("ExpenseOwnerShare → gasto ajeno y titular ajeno: 23503 (o 23514 si antes lo frena el disparador del titular)", async () => {
    expect(
      await crossed((db) =>
        db.query(
          `INSERT INTO "ExpenseOwnerShare" ("tenantId","expenseId","ownerPersonId","amount") VALUES ($1,$2,$3,1)`,
          [seed[m].id, seed[t].expenseId, seed[m].ownerPersonId],
        ),
      ),
      "gasto ajeno",
    ).toBe("23503");
    expect(
      await crossed((db) =>
        db.query(
          `INSERT INTO "ExpenseOwnerShare" ("tenantId","expenseId","ownerPersonId","amount") VALUES ($1,$2,$3,1)`,
          [seed[m].id, seed[m].expenseId, seed[t].ownerPersonId],
        ),
      ),
      "titular ajeno",
    ).toMatch(/^2351[4]$|^23503$/);
  });

  it("marcar una parte (de cobro o de gasto) con una liquidacion de OTRO tenant: rechazado (23503 de la FK o 23514 del disparador)", async () => {
    for (const [name, sql, id] of [
      [
        "PaymentOwnerShare",
        `UPDATE "PaymentOwnerShare" SET "settlementId" = $2 WHERE "id" = $1`,
        seed[m].paymentOwnerShareId,
      ],
      [
        "ExpenseOwnerShare",
        `UPDATE "ExpenseOwnerShare" SET "settlementId" = $2 WHERE "id" = $1`,
        seed[m].expenseOwnerShareId,
      ],
    ] as const) {
      const code = await crossed((db) => db.query(sql, [id, seed[t].ownerSettlementId]));
      expect(["23503", "23514"], `${name} (${String(code)})`).toContain(code);
    }
  });

  it("OwnerSettlement → propietario, caja de pago y asiento de pago ajenos: rechazado", async () => {
    const insert = (over: { owner?: string; cash?: string; tx?: string }) => (db: Client) =>
      db.query(
        `INSERT INTO "OwnerSettlement" ("tenantId","ownerPersonId","currency","cutoffDate","paidCashAccountId","payTransactionId")
         VALUES ($1,$2,'USD','2026-12-31',$3,$4)`,
        [seed[m].id, over.owner ?? seed[m].ownerPersonId, over.cash ?? null, over.tx ?? null],
      );
    expect(await crossed(insert({ owner: seed[t].ownerPersonId })), "propietario").toBe("23503");
    expect(["23503", "23514"], "caja de pago").toContain(
      await crossed(insert({ cash: seed[t].bankCashAccountId })),
    );
    expect(["23503", "23514"], "asiento de pago").toContain(
      await crossed(insert({ tx: seed[t].ledgerTransactionId })),
    );
  });

  it("SettlementLine → liquidacion, contrato e inmueble ajenos: 23503", async () => {
    const insert =
      (over: { settlement?: string; contract?: string; property?: string }) => async (db: Client) =>
        db.query(
          `INSERT INTO "SettlementLine" ("tenantId","settlementId","position","kind","referenceType","referenceId","contractId","propertyId","amount")
         VALUES ($1,$2,7,'collection','payment_owner_share',$3,$4,$5,$6)`,
          [
            seed[m].id,
            over.settlement ?? (await ownDraft(db, m)),
            seed[m].paymentOwnerShareId,
            over.contract ?? seed[m].contractId,
            over.property ?? seed[m].propertyId,
            seed[m].leasePaymentAmount,
          ],
        );
    expect(["23503", "23514"], "liquidacion").toContain(
      await crossed(insert({ settlement: seed[t].ownerSettlementId })),
    );
    expect(await crossed(insert({})), "control: todo propio").toBeUndefined();
    expect(["23503", "23514"], "contrato").toContain(
      await crossed(insert({ contract: seed[t].contractId })),
    );
    expect(["23503", "23514"], "inmueble").toContain(
      await crossed(insert({ property: seed[t].propertyId })),
    );
  });

  it("CashTransfer → caja de origen, caja de destino y asiento ajenos: 23503", async () => {
    const insert = (over: { from?: string; to?: string; tx?: string }) => async (db: Client) =>
      db.query(
        `INSERT INTO "CashTransfer" ("tenantId","kind","fromCashAccountId","toCashAccountId","amount","occurredOn","idempotencyKey","requestHash","transactionId")
         VALUES ($1,'between_accounts',$2,$3,1,CURRENT_DATE,$4,$5,$6)`,
        [
          seed[m].id,
          over.from ?? seed[m].cashAccountId,
          over.to ?? seed[m].bankCashAccountId,
          `iso-fk-${randomUUID()}`,
          "f".repeat(64),
          over.tx ?? (await freshTransaction(db, seed[m].id)),
        ],
      );
    expect(await crossed(insert({ from: seed[t].cashAccountId })), "origen").toBe("23503");
    expect(await crossed(insert({ to: seed[t].bankCashAccountId })), "destino").toBe("23503");
    expect(["23503", "23505"], "asiento").toContain(
      await crossed(insert({ tx: seed[t].ledgerTransactionId })),
    );
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("guard del ORM · los cinco modelos fallan cerrado", () => {
  it("sin tenantId, o con el de B bajo el contexto de A, el guard lanza (find, count, destroy)", async () => {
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
        OwnerSettlementModel.update({ status: "void" } as never, {
          where: { id: seed.b.ownerSettlementId },
        }),
      ).rejects.toBeInstanceOf(TenantGuardError);
      await expect(
        ExpenseOwnerShareModel.update({ voidedAt: new Date() } as never, {
          where: { id: seed.b.expenseOwnerShareId },
        }),
      ).rejects.toBeInstanceOf(TenantGuardError);
      await expect(
        CashTransferModel.update({ status: "reversed" } as never, {
          where: { id: seed.b.cashTransferId },
        }),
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
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("referencias cruzadas por CUERPO y por URL desde A hacia datos de B (la API responde como si no existieran)", () => {
  const owner = () => bearer(world.panelToken("a", "owner"));
  const admin = () => bearer(world.panelToken("a", "admin"));
  const key = () => `iso-gm5-11-${randomUUID().slice(0, 14)}`;
  const shapeOf = (res: request.Response): string =>
    JSON.stringify({
      status: res.status,
      code: (res.body as { code?: string }).code,
      message: (res.body as { message?: string }).message,
    });
  const leaksOfB = (res: request.Response): string[] => {
    const markers = [
      ...tenantMarkers(world, "b"),
      seed.b.expenseDescription,
      seed.b.ownerPersonName,
      `Proveedor Aislamiento B`,
      "Banco b",
    ];
    return markers.filter((marker) => res.text.includes(marker));
  };
  const post = (token: Record<string, string>, url: string, body: object = {}, idem?: string) => {
    const req = request(world.app).post(url).set(token);
    if (idem) req.set("Idempotency-Key", idem);
    return req.send(body);
  };

  it("crear una liquidacion o pedir lo pendiente de un propietario de B: el MISMO 404 que de un inexistente, y B no cambia", async () => {
    const beforeB = await snapshotTenant(migrator, seed.b.id);
    for (const [who, token] of [
      ["owner", owner()],
      ["admin", admin()],
    ] as const) {
      const foreign = await post(token, `${MGMT}/settlements`, {
        ownerPersonId: seed.b.ownerPersonId,
        currency: "ARS",
        cutoffDate: "2099-12-31",
      });
      const missing = await post(token, `${MGMT}/settlements`, {
        ownerPersonId: randomUUID(),
        currency: "ARS",
        cutoffDate: "2099-12-31",
      });
      expect(foreign.status, `${who}: crear con propietario de B`).toBe(404);
      expect(shapeOf(foreign), `${who}: crear`).toBe(shapeOf(missing));
      expect(leaksOfB(foreign)).toEqual([]);
      const pendingForeign = await request(world.app)
        .get(`${MGMT}/owners/${seed.b.ownerPersonId}/pending?currency=ARS&cutoffDate=2099-12-31`)
        .set(token);
      const pendingMissing = await request(world.app)
        .get(`${MGMT}/owners/${randomUUID()}/pending?currency=ARS&cutoffDate=2099-12-31`)
        .set(token);
      expect(pendingForeign.status, `${who}: pendiente`).toBe(404);
      expect(shapeOf(pendingForeign)).toBe(shapeOf(pendingMissing));
      expect(leaksOfB(pendingForeign)).toEqual([]);
    }
    expect(diffSnapshots(beforeB, await snapshotTenant(migrator, seed.b.id))).toEqual([]);
  });

  it("lo pendiente de un propietario de A (y su borrador) no incluye ninguna parte, gasto ni dato de B", async () => {
    const pending = await request(world.app)
      .get(`${MGMT}/owners/${seed.a.ownerPersonId}/pending?currency=ARS&cutoffDate=2099-12-31`)
      .set(owner());
    expect(pending.status, pending.text).toBe(200);
    expect(leaksOfB(pending)).toEqual([]);
    const ids = JSON.stringify(pending.body.data);
    expect(ids).toContain(seed.a.paymentOwnerShareId);
    expect(ids).toContain(seed.a.expenseOwnerShareId);
    expect(ids).not.toContain(seed.b.paymentOwnerShareId);
    expect(ids).not.toContain(seed.b.expenseOwnerShareId);
  });

  it("exclusiones: una parte de cobro o de gasto de B (o inexistente) en el borrador de A responde igual, no se guarda y B no cambia", async () => {
    const draft = await post(owner(), `${MGMT}/settlements`, {
      ownerPersonId: seed.a.ownerPersonId,
      currency: "ARS",
      cutoffDate: "2099-12-31",
    });
    expect(draft.status, draft.text).toBe(201);
    const settlementId = (draft.body.data as { id: string }).id;
    const beforeB = await snapshotTenant(migrator, seed.b.id);
    const put = (items: object[], token = owner()) =>
      request(world.app)
        .put(`${MGMT}/settlements/${settlementId}/exclusions`)
        .set(token)
        .send({ excluded: items });
    const missing = await put([
      { referenceType: "payment_owner_share", referenceId: randomUUID() },
    ]);
    const foreignPayment = await put([
      { referenceType: "payment_owner_share", referenceId: seed.b.paymentOwnerShareId },
    ]);
    const foreignExpense = await put([
      { referenceType: "expense_owner_share", referenceId: seed.b.expenseOwnerShareId },
    ]);
    const mixed = await put([
      { referenceType: "payment_owner_share", referenceId: seed.a.paymentOwnerShareId },
      { referenceType: "expense_owner_share", referenceId: seed.b.expenseOwnerShareId },
    ]);
    // Una parte de B no se distingue de una inexistente (422 sobre `excluded`: «no esta pendiente de liquidar»), con o sin una propia al lado.
    for (const [what, res] of [
      ["cobro de B", foreignPayment],
      ["gasto de B", foreignExpense],
      ["propia + gasto de B", mixed],
    ] as const) {
      expect(res.status, `${what}: ${res.text}`).toBe(422);
      expect((res.body as { code?: string }).code, what).toBe("VALIDATION_ERROR");
      expect(shapeOf(res), `${what} vs inexistente`).toBe(shapeOf(missing));
    }
    for (const [what, res] of [
      ["cobro", foreignPayment],
      ["gasto", foreignExpense],
      ["mezcla", mixed],
    ] as const) {
      expect(leaksOfB(res), `${what}: datos de B en la respuesta`).toEqual([]);
      expect(res.status, `${what}: ${res.text}`).not.toBe(500);
    }
    // Lo que quede guardado en el borrador nunca nombra una parte de B.
    const stored = await migrator.query<{ excludedItems: unknown }>(
      `SELECT "excludedItems" FROM "OwnerSettlement" WHERE "id" = $1`,
      [settlementId],
    );
    const text = JSON.stringify(stored.rows[0]!.excludedItems);
    expect(text).not.toContain(seed.b.paymentOwnerShareId);
    expect(text).not.toContain(seed.b.expenseOwnerShareId);
    expect(diffSnapshots(beforeB, await snapshotTenant(migrator, seed.b.id))).toEqual([]);
    await post(owner(), `${MGMT}/settlements/${settlementId}/void`);
  });

  it("pagar una liquidacion de A con una caja de B (o inexistente): el mismo 404 que una inexistente; la liquidacion sigue emitida y B no cambia", async () => {
    const created = await post(owner(), `${MGMT}/settlements`, {
      ownerPersonId: seed.a.ownerPersonId,
      currency: "ARS",
      cutoffDate: "2099-12-31",
    });
    expect(created.status, created.text).toBe(201);
    const id = (created.body.data as { id: string }).id;
    expect((await post(owner(), `${MGMT}/settlements/${id}/issue`)).status).toBe(200);
    const beforeB = await snapshotTenant(migrator, seed.b.id);
    const paidOn = new Date(world.clock.now()).toISOString().slice(0, 10);
    const foreign = await post(
      owner(),
      `${MGMT}/settlements/${id}/pay`,
      { cashAccountId: seed.b.bankCashAccountId, paidOn },
      key(),
    );
    const foreignOperating = await post(
      owner(),
      `${MGMT}/settlements/${id}/pay`,
      { cashAccountId: seed.b.cashAccountId, paidOn },
      key(),
    );
    const missing = await post(
      owner(),
      `${MGMT}/settlements/${id}/pay`,
      { cashAccountId: randomUUID(), paidOn },
      key(),
    );
    expect(foreign.status).toBe(404);
    expect(shapeOf(foreign)).toBe(shapeOf(missing));
    expect(shapeOf(foreignOperating)).toBe(shapeOf(missing));
    expect(leaksOfB(foreign)).toEqual([]);
    const status = await migrator.query<{ status: string }>(
      `SELECT "status" FROM "OwnerSettlement" WHERE "id" = $1`,
      [id],
    );
    expect(status.rows[0]!.status).toBe("issued");
    // Emitir la liquidacion de A no marco ninguna parte de B.
    const marked = await migrator.query(
      `SELECT 1 FROM "PaymentOwnerShare" WHERE "tenantId" = $1 AND "settlementId" IS NOT NULL`,
      [seed.b.id],
    );
    expect(marked.rowCount).toBe(0);
    expect(diffSnapshots(beforeB, await snapshotTenant(migrator, seed.b.id))).toEqual([]);
    await post(owner(), `${MGMT}/settlements/${id}/void`);
  });

  it("gasto de A con varias referencias de B a la vez (inmueble, contrato, proveedor y caja de pago): 404 igual que con inexistentes y no se crea nada", async () => {
    const beforeB = await snapshotTenant(migrator, seed.b.id);
    const countA = async (): Promise<number> =>
      countRows(migrator, "Expense", `"tenantId" = '${seed.a.id}'`);
    const base = {
      chargedTo: "owner",
      propertyId: seed.a.propertyId,
      contractId: seed.a.contractId,
      supplierId: seed.a.supplierPersonId,
      category: "repair",
      description: "Gasto con referencias cruzadas",
      amount: 1_000,
      currency: "ARS",
      incurredOn: "2026-11-10",
    };
    const before = await countA();
    for (const [who, token] of [
      ["owner", owner()],
      ["admin", admin()],
    ] as const) {
      const foreign = await post(
        token,
        `${MGMT}/expenses`,
        {
          ...base,
          propertyId: seed.b.propertyId,
          contractId: seed.b.contractId,
          supplierId: seed.b.supplierPersonId,
          payNow: { cashAccountId: seed.b.bankCashAccountId, paidOn: "2026-11-11" },
        },
        key(),
      );
      const missing = await post(
        token,
        `${MGMT}/expenses`,
        {
          ...base,
          propertyId: randomUUID(),
          contractId: randomUUID(),
          supplierId: randomUUID(),
          payNow: { cashAccountId: randomUUID(), paidOn: "2026-11-11" },
        },
        key(),
      );
      expect(foreign.status, `${who}: ${foreign.text}`).toBe(404);
      expect(shapeOf(foreign), who).toBe(shapeOf(missing));
      expect(leaksOfB(foreign)).toEqual([]);
    }
    // Un proveedor de B con inmueble y contrato propios, y un contrato de B con inmueble y proveedor propios: tambien 404.
    for (const over of [
      { supplierId: seed.b.supplierPersonId },
      { contractId: seed.b.contractId },
    ]) {
      const res = await post(owner(), `${MGMT}/expenses`, { ...base, ...over }, key());
      expect(res.status, JSON.stringify(over)).toBe(404);
    }
    expect(await countA(), "no se creo ningun gasto").toBe(before);
    expect(diffSnapshots(beforeB, await snapshotTenant(migrator, seed.b.id))).toEqual([]);
  });

  it("un gasto valido de A reparte SOLO entre titulares de A (ninguna parte nombra a una persona de B)", async () => {
    const res = await post(
      owner(),
      `${MGMT}/expenses`,
      {
        chargedTo: "owner",
        propertyId: seed.a.propertyId,
        contractId: seed.a.contractId,
        supplierId: seed.a.supplierPersonId,
        category: "repair",
        description: "Gasto propio de A",
        amount: 1_000,
        currency: "ARS",
        incurredOn: "2026-11-10",
      },
      key(),
    );
    expect(res.status, res.text).toBe(201);
    const shares = await migrator.query<{ tenantId: string; personTenant: string }>(
      `SELECT s."tenantId", p."tenantId" AS "personTenant" FROM "ExpenseOwnerShare" s JOIN "Person" p ON p."id" = s."ownerPersonId"
        WHERE s."expenseId" = $1`,
      [(res.body.data as { id: string }).id],
    );
    expect(shares.rows.length).toBeGreaterThan(0);
    expect(shares.rows.every((r) => r.tenantId === seed.a.id && r.personTenant === seed.a.id)).toBe(
      true,
    );
  });

  it("traspasos entre una caja propia y una ajena (los tres tipos, en los dos sentidos) y retiro desde una caja ajena: el MISMO 404 y no se escribe nada", async () => {
    const beforeB = await snapshotTenant(migrator, seed.b.id);
    const footprint = async () => ({
      transfers: await countRows(migrator, "CashTransfer"),
      transactions: await countRows(migrator, "LedgerTransaction"),
      entries: await countRows(migrator, "LedgerEntry"),
    });
    const before = await footprint();
    const body = (kind: string, from: string, to: string) => ({
      kind,
      fromCashAccountId: from,
      toCashAccountId: to,
      amount: 100,
      feesRecognizedAmount: 0,
      occurredOn: "2026-11-11",
    });
    for (const kind of ["deposit", "between_accounts", "own_funds_withdrawal"]) {
      const pairs: [string, string][] = [
        [seed.a.cashAccountId, seed.b.bankCashAccountId],
        [seed.b.bankCashAccountId, seed.a.cashAccountId],
        [seed.b.cashAccountId, seed.b.bankCashAccountId],
      ];
      for (const [from, to] of pairs) {
        const foreign = await post(owner(), `${MGMT}/cash/transfers`, body(kind, from, to), key());
        const missingDest = from === seed.a.cashAccountId || to === seed.a.cashAccountId;
        const missing = await post(
          owner(),
          `${MGMT}/cash/transfers`,
          body(
            kind,
            from.startsWith("") && from !== seed.a.cashAccountId ? randomUUID() : from,
            from === seed.a.cashAccountId ? randomUUID() : to,
          ),
          key(),
        );
        expect(
          foreign.status,
          `${kind} ${from.slice(0, 6)} -> ${to.slice(0, 6)}: ${foreign.text}`,
        ).toBe(404);
        expect(missing.status, `${kind} con inexistente`).toBe(404);
        expect(shapeOf(foreign)).toBe(shapeOf(missing));
        expect(leaksOfB(foreign)).toEqual([]);
        void missingDest;
      }
    }
    expect(await footprint(), "no se escribio nada").toEqual(before);
    // Revertir un traspaso de B: 404 (nunca 403) para el owner de A.
    const reverse = await post(owner(), `${MGMT}/cash/transfers/${seed.b.cashTransferId}/reverse`, {
      reasonCode: "entered_in_error",
    });
    expect(reverse.status).toBe(404);
    expect(diffSnapshots(beforeB, await snapshotTenant(migrator, seed.b.id))).toEqual([]);
  });

  it("los listados y la cobertura de A no incluyen traspasos, gastos, liquidaciones ni cajas de B (ni por filtros que nombran ids de B)", async () => {
    const urls = [
      `${MGMT}/cash/transfers`,
      `${MGMT}/cash/coverage`,
      `${MGMT}/cash-accounts`,
      `${MGMT}/expenses`,
      `${MGMT}/expenses?propertyId=${seed.b.propertyId}`,
      `${MGMT}/expenses?contractId=${seed.b.contractId}`,
      `${MGMT}/expenses?supplierId=${seed.b.supplierPersonId}`,
      `${MGMT}/settlements`,
      `${MGMT}/settlements?ownerPersonId=${seed.b.ownerPersonId}`,
    ];
    for (const url of urls) {
      for (const [who, token] of [
        ["owner", owner()],
        ["admin", admin()],
      ] as const) {
        const res = await request(world.app).get(url).set(token);
        expect(res.status, `${who} ${url}: ${res.text}`).toBe(200);
        expect(leaksOfB(res), `${who} ${url}`).toEqual([]);
        for (const id of [
          seed.b.cashTransferId,
          seed.b.expenseId,
          seed.b.ownerSettlementId,
          seed.b.bankCashAccountId,
          seed.b.cashAccountId,
        ]) {
          expect(res.text, `${who} ${url}: ${id}`).not.toContain(id);
        }
      }
    }
    const filtered = await request(world.app)
      .get(`${MGMT}/expenses?supplierId=${seed.b.supplierPersonId}`)
      .set(owner());
    expect((filtered.body.data as { items: unknown[] }).items).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-32 · el CSV del libro diario de A no lleva nada de B (con gastos, liquidaciones y traspasos reales en los dos tenants)", () => {
  it("las filas del CSV son todas de A: ningun id, nombre, caja ni descripcion de B; y los CSV de morosidad y contratos vigentes tampoco", async () => {
    const owner = bearer(world.panelToken("a", "owner"));
    const { rows: range } = await migrator.query<{ from: string; to: string }>(
      `SELECT to_char(CURRENT_DATE - 30, 'YYYY-MM-DD') AS "from", to_char(CURRENT_DATE, 'YYYY-MM-DD') AS "to"`,
    );
    const res = await request(world.app)
      .get(`${MGMT}/reports/ledger.csv?from=${range[0]!.from}&to=${range[0]!.to}`)
      .set(owner);
    expect(res.status, res.text).toBe(200);
    const rows = parseCsv(res.text);
    expect(rows.length, "el CSV tiene encabezado y filas de A").toBeGreaterThan(1);
    const idsA = (
      await migrator.query<{ id: string }>(
        `SELECT "id" FROM "LedgerTransaction" WHERE "tenantId" = $1 AND "occurredOn" BETWEEN CURRENT_DATE - 30 AND CURRENT_DATE`,
        [seed.a.id],
      )
    ).rows.map((r) => r.id);
    const idsB = (
      await migrator.query<{ id: string }>(
        `SELECT "id" FROM "LedgerTransaction" WHERE "tenantId" = $1`,
        [seed.b.id],
      )
    ).rows.map((r) => r.id);
    expect(idsA.length).toBeGreaterThan(0);
    for (const id of idsA) expect(res.text, `asiento propio ${id}`).toContain(id);
    const forbidden = [
      ...tenantMarkers(world, "b"),
      ...idsB,
      seed.b.expenseDescription,
      seed.b.ownerPersonName,
      "Proveedor Aislamiento B",
      "Banco b",
    ];
    for (const marker of forbidden)
      expect(res.text, `el CSV de A contiene «${marker}»`).not.toContain(marker);

    for (const path of ["delinquency", "active-contracts"]) {
      const other = await request(world.app).get(`${MGMT}/reports/${path}?format=csv`).set(owner);
      expect(other.status, `${path}: ${other.text}`).toBe(200);
      for (const marker of forbidden)
        expect(other.text, `${path} contiene «${marker}»`).not.toContain(marker);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("INV-12 · un item no entra a dos liquidaciones (la base lo impide aunque la API fallara)", () => {
  it("con la parte ya en una liquidacion emitida, una segunda liquidacion no puede tomarla: la base la rechaza (23514) y la parte sigue en la primera", async () => {
    const share = (
      await migrator.query<{
        id: string;
        ownerPersonId: string;
        gross: string;
        fee: string;
        settlementId: string | null;
      }>(
        `SELECT "id","ownerPersonId","grossAmount"::text AS gross,"feeAmount"::text AS fee,"settlementId"
           FROM "PaymentOwnerShare" WHERE "tenantId" = $1 AND "paymentId" = $2`,
        [seed.a.id, seed.a.leasePaymentId],
      )
    ).rows[0]!;
    expect(share.settlementId, "la parte sembrada esta libre").toBeNull();

    // Primera liquidacion (emitida y confirmada): la parte queda marcada con ella.
    const [first] = await issueSettlementsForPayment(migrator, {
      tenantId: seed.a.id,
      paymentId: seed.a.leasePaymentId,
      userId: seed.a.ownerId,
    });
    const marked = async (): Promise<string | null> =>
      (
        await migrator.query<{ settlementId: string | null }>(
          `SELECT "settlementId" FROM "PaymentOwnerShare" WHERE "id" = $1`,
          [share.id],
        )
      ).rows[0]!.settlementId;
    expect(await marked(), "control: la parte esta en la primera").toBe(first!.settlementId);

    // Segunda liquidacion con las mismas lineas, emitida, y un intento de marcar la parte con ella.
    const gross = Number(share.gross);
    const fee = Number(share.fee);
    await migrator.query("BEGIN");
    let message = "";
    let code: string | undefined;
    try {
      const second = (
        await migrator.query<{ id: string }>(
          `INSERT INTO "OwnerSettlement" ("tenantId","ownerPersonId","currency","cutoffDate","grossAmount","feeAmount","netAmount","createdBy")
           VALUES ($1,$2,'ARS','2099-12-31',$3,$4,$5,$6) RETURNING "id"`,
          [seed.a.id, share.ownerPersonId, gross, fee, gross - fee, seed.a.ownerId],
        )
      ).rows[0]!.id;
      for (const [position, kind, amount] of [
        [1, "collection", gross],
        [2, "fee", -fee],
      ] as const) {
        await migrator.query(
          `INSERT INTO "SettlementLine" ("tenantId","settlementId","position","kind","referenceType","referenceId","contractId","propertyId","amount")
           VALUES ($1,$2,$3,$4,'payment_owner_share',$5,$6,$7,$8)`,
          [
            seed.a.id,
            second,
            position,
            kind,
            share.id,
            seed.a.contractId,
            seed.a.propertyId,
            amount,
          ],
        );
      }
      // El numero sale de la secuencia `settlement` (sin saltos), como lo hace el servicio.
      const number = (
        await migrator.query<{ lastValue: number }>(
          `INSERT INTO "ManagementSequence" ("tenantId","name","lastValue") VALUES ($1,'settlement',1)
           ON CONFLICT ("tenantId","name") DO UPDATE SET "lastValue" = "ManagementSequence"."lastValue" + 1
           RETURNING "lastValue"`,
          [seed.a.id],
        )
      ).rows[0]!.lastValue;
      await migrator.query(
        `UPDATE "OwnerSettlement" SET "status" = 'issued', "number" = $2, "issuedOn" = CURRENT_DATE, "issuedBy" = $3 WHERE "id" = $1`,
        [second, number, seed.a.ownerId],
      );
      await migrator.query(`UPDATE "PaymentOwnerShare" SET "settlementId" = $2 WHERE "id" = $1`, [
        share.id,
        second,
      ]);
      await migrator.query("COMMIT");
    } catch (error) {
      code = (error as { code?: string }).code ?? "SIN_CODIGO";
      message = (error as { message?: string }).message ?? "";
      await migrator.query("ROLLBACK").catch(() => undefined);
    }
    expect(code, `la segunda liquidacion con la misma parte debe rechazarse (${message})`).toBe(
      "23514",
    );
    expect(message, "el rechazo es el de la regla de INV-12, no otro").toMatch(
      /ya esta en otra liquidacion|deben coincidir/,
    );
    expect(await marked(), "la parte sigue en la primera liquidacion").toBe(first!.settlementId);
  });
});
