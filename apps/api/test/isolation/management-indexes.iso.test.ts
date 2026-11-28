import type { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { IndexValueModel } from "../../src/db/models/index.js";
import { MODEL_REGISTRY } from "../../src/db/tenant-models.js";
import { FakeIndexProvider } from "../../src/integrations/index-provider/index.js";
import { FakeClock } from "../../src/shared/clock/index.js";
import { withTenantContext } from "../../src/shared/tenancy/index.js";
import { runIndexSync } from "../../src/worker/jobs/index-sync.js";
import { countRows, inContext } from "../../test-utils/db-context.js";
import {
  diffSnapshots,
  snapshotTenant,
  startIsolationWorld,
} from "../../test-utils/isolation-world.js";
import {
  bearer,
  bothSnapshots,
  expectUnchanged,
  send,
  sqlCode,
} from "../../test-utils/management-iso.js";
import { tenantMarkers } from "./engine/routes-engine.js";

/**
 * GESTION · INDICES GLOBALES (GM3-11, D47.4, D48 O-35) · SEC-33 sobre `IndexValue`, la UNICA tabla global de gestion: sin `tenantId`,
 * RLS `index` (SELECT para todos; INSERT y UPDATE solo `system` y `superadmin`), sin DELETE. Los tenants LEEN y ningun tenant escribe ni
 * borra; escribe `system` (el job `index-sync`, solo `source = 'provider'`, sin pisar un valor `manual`) y el superadmin con 2FA desde el
 * backoffice (solo `manual`, con su `loadedBy` y un `AuditLog` con el valor anterior y el nuevo). Dos tenants: ninguno cambia nunca.
 */
const world = await startIsolationWorld();
const { seed, appClient, migrator } = world;

afterAll(async () => {
  await world.stop();
});

const ADMIN = "/api/v1/admin/indexes";
const START = "2026-11-11T12:00:00.000Z";
/** Mediodia de Buenos Aires: el `index-sync` y el backoffice usan el dia de Buenos Aires como «hoy». */
const TODAY = "2026-11-11";

interface IndexRow {
  series: string;
  valueDate: string;
  valueE6: string;
  source: string;
  loadedBy: string | null;
}
const allValues = async (): Promise<IndexRow[]> =>
  (
    await migrator.query<IndexRow>(
      `SELECT "series", "valueDate"::text AS "valueDate", "valueE6"::text AS "valueE6", "source", "loadedBy"
         FROM "IndexValue" ORDER BY "series", "valueDate"`,
    )
  ).rows;

/** Base conocida: dos valores del proveedor (ICL e IPC) y uno manual del superadmin. Todo como `migrator` (dueño; el disparador lo deja pasar). */
async function resetIndexes(): Promise<void> {
  await migrator.query(`DELETE FROM "IndexValue"`);
  await migrator.query(
    `INSERT INTO "IndexValue" ("series","valueDate","valueE6","source","loadedBy") VALUES
       ('icl','2026-11-05',1000000000,'provider',NULL),
       ('ipc','2026-10-01',5000000000,'provider',NULL),
       ('icl','2026-11-04',900000000,'manual',$1)`,
    [seed.superadminId],
  );
}

beforeAll(resetIndexes);

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-33 · catalogo de Postgres: IndexValue es global y de solo lectura para los tenants", () => {
  it("no tiene tenantId, tiene RLS ENABLE + FORCE y exactamente tres politicas (select, insert, update) sin ninguna de delete", async () => {
    const column = await migrator.query(
      `SELECT 1 FROM information_schema.columns WHERE table_name = 'IndexValue' AND column_name = 'tenantId'`,
    );
    expect(column.rowCount, "IndexValue no lleva tenantId").toBe(0);
    const flags = await migrator.query<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      `SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'IndexValue' AND relkind = 'r'`,
    );
    expect(flags.rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
    const policies = await migrator.query<{
      policyname: string;
      cmd: string;
      qual: string | null;
      with_check: string | null;
    }>(
      `SELECT policyname, cmd, qual, with_check FROM pg_policies WHERE tablename = 'IndexValue' ORDER BY policyname`,
    );
    expect(policies.rows.map((p) => [p.policyname, p.cmd])).toEqual([
      ["index_insert", "INSERT"],
      ["index_select", "SELECT"],
      ["index_update", "UPDATE"],
    ]);
    for (const policy of policies.rows.filter((p) => p.policyname !== "index_select")) {
      const text = `${policy.qual ?? ""} ${policy.with_check ?? ""}`;
      expect(text, policy.policyname).toContain("app.role");
      expect(text, policy.policyname).toMatch(/system/);
      expect(text, policy.policyname).toMatch(/superadmin/);
      expect(text, policy.policyname).not.toContain("app.tenant_id");
      expect(policy.with_check, `${policy.policyname}: WITH CHECK`).not.toBeNull();
    }
  });

  it("el rol app tiene SELECT, INSERT y UPDATE y NO tiene DELETE, TRUNCATE ni REFERENCES; readonly no escribe", async () => {
    const granted = (
      await migrator.query<{ privilege_type: string }>(
        `SELECT privilege_type FROM information_schema.role_table_grants WHERE table_name = 'IndexValue' AND grantee = 'app'`,
      )
    ).rows
      .map((r) => r.privilege_type)
      .sort();
    expect(granted).toEqual(["INSERT", "SELECT", "UPDATE"]);
    expect(MODEL_REGISTRY.IndexValue).toEqual({
      scope: "global",
      globalRls: "index",
      appPrivileges: ["SELECT", "INSERT", "UPDATE"],
    });
    const { rows } = await migrator.query<{ insert: boolean; update: boolean; delete: boolean }>(
      `SELECT has_table_privilege('readonly', '"IndexValue"', 'INSERT') AS "insert",
              has_table_privilege('readonly', '"IndexValue"', 'UPDATE') AS "update",
              has_table_privilege('readonly', '"IndexValue"', 'DELETE') AS "delete"`,
    );
    expect(rows[0]).toEqual({ insert: false, update: false, delete: false });
  });

  it("el disparador `index_value_guard` no es SECURITY DEFINER, tiene search_path fijo y esta en ENABLE ALWAYS; las restricciones de datos existen", async () => {
    const fn = await migrator.query<{ prosecdef: boolean; proconfig: string[] | null }>(
      `SELECT prosecdef, proconfig FROM pg_proc WHERE proname = 'index_value_guard'`,
    );
    expect(fn.rows[0]?.prosecdef).toBe(false);
    expect(fn.rows[0]?.proconfig?.some((c) => c.startsWith("search_path="))).toBe(true);
    const trigger = await migrator.query<{ tgenabled: string }>(
      `SELECT t.tgenabled FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
        WHERE NOT t.tgisinternal AND c.relname = 'IndexValue' AND t.tgname = 'IndexValue_guard'`,
    );
    expect(trigger.rows[0]?.tgenabled).toBe("A");
    const constraints = await migrator.query<{ conname: string }>(
      `SELECT conname FROM pg_constraint WHERE conrelid = '"IndexValue"'::regclass`,
    );
    for (const name of [
      "IndexValue_series_valueDate_key",
      "IndexValue_series_check",
      "IndexValue_ipc_day_check",
      "IndexValue_valueE6_check",
      "IndexValue_source_check",
      "IndexValue_loadedBy_check",
    ]) {
      expect(
        constraints.rows.map((c) => c.conname),
        name,
      ).toContain(name);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-33 · por SQL: los tenants leen y no escriben; solo system (provider) y superadmin (manual, con su usuario) escriben", () => {
  const exec = (c: Client, statement: readonly [string, readonly unknown[]]) =>
    c.query(statement[0], [...statement[1]]);
  const provider = (date: string) =>
    [
      `INSERT INTO "IndexValue" ("series","valueDate","valueE6","source") VALUES ('icl',$1,1100000000,'provider')`,
      [date],
    ] as const;
  const manual = (date: string, loadedBy: string) =>
    [
      `INSERT INTO "IndexValue" ("series","valueDate","valueE6","source","loadedBy") VALUES ('icl',$1,1100000000,'manual',$2)`,
      [date, loadedBy],
    ] as const;

  beforeEach(resetIndexes);

  for (const key of ["a", "b"] as const) {
    it(`con app.tenant_id de ${key.toUpperCase()}: lee todos los valores y NO inserta, actualiza, borra ni vacia (42501), ni siquiera con un valor valido`, async () => {
      const before = await allValues();
      const beforeTenants = await bothSnapshots(world);
      await inContext(appClient, { tenantId: seed[key].id }, async (c) => {
        expect(await countRows(c, "IndexValue"), "los tenants leen el dato publico").toBe(
          before.length,
        );
        for (const [sql, params] of [
          provider("2026-11-06"),
          manual("2026-11-06", seed[key].ownerId),
          manual("2026-11-06", seed.superadminId),
        ]) {
          await c.query("SAVEPOINT s");
          expect(await sqlCode(c.query(sql, [...params])), sql).toBe("42501");
          await c.query("ROLLBACK TO SAVEPOINT s");
        }
      });
      for (const [label, sql] of [
        [
          "UPDATE de un valor del proveedor",
          `UPDATE "IndexValue" SET "valueE6" = 1 WHERE "source" = 'provider'`,
        ],
        [
          "UPDATE de un valor manual",
          `UPDATE "IndexValue" SET "valueE6" = 1 WHERE "source" = 'manual'`,
        ],
        [
          "UPDATE que lo convierte en manual",
          `UPDATE "IndexValue" SET "source" = 'manual', "loadedBy" = '${seed[key].ownerId}'`,
        ],
        ["DELETE", `DELETE FROM "IndexValue"`],
        ["DELETE de uno", `DELETE FROM "IndexValue" WHERE "series" = 'icl'`],
        ["TRUNCATE", `TRUNCATE "IndexValue"`],
      ] as const) {
        await inContext(appClient, { tenantId: seed[key].id }, async (c) => {
          expect(await sqlCode(c.query(sql)), `${label}`).toBe("42501");
        });
      }
      expect(await allValues(), "ninguna fila cambio").toEqual(before);
      await expectUnchanged(world, beforeTenants, "tenant escribiendo indices");
    });
  }

  it("sin ningun contexto (ni tenant ni rol) se puede leer pero no escribir", async () => {
    await inContext(appClient, null, async (c) => {
      expect(await countRows(c, "IndexValue")).toBeGreaterThan(0);
      for (const [sql, params] of [provider("2026-11-06")]) {
        await c.query("SAVEPOINT s");
        expect(await sqlCode(c.query(sql, [...params]))).toBe("42501");
        await c.query("ROLLBACK TO SAVEPOINT s");
      }
      expect(await sqlCode(c.query(`DELETE FROM "IndexValue"`))).toBe("42501");
    });
  });

  it("`system` inserta y corrige valores del PROVEEDOR; no inserta uno manual ni con usuario, no pisa un manual, no cambia serie ni fecha y no borra", async () => {
    await inContext(appClient, { role: "system" }, async (c) => {
      expect(await sqlCode(exec(c, provider("2026-11-06"))), "provider nuevo").toBeUndefined();
      expect(
        (
          await c.query(
            `UPDATE "IndexValue" SET "valueE6" = 1100000000 WHERE "valueDate" = '2026-11-05'`,
          )
        ).rowCount,
        "corregir un provider",
      ).toBe(1);
    });
    const attempts: [string, string, string][] = [
      ["manual nuevo", manual("2026-11-06", seed.superadminId)[0], "23514"],
      [
        "provider con usuario",
        `INSERT INTO "IndexValue" ("series","valueDate","valueE6","source","loadedBy") VALUES ('icl','2026-11-06',1,'provider','${seed.superadminId}')`,
        "23514",
      ],
      [
        "pisar un manual",
        `UPDATE "IndexValue" SET "valueE6" = 1 WHERE "source" = 'manual'`,
        "23514",
      ],
      [
        "convertir un provider en manual",
        `UPDATE "IndexValue" SET "source" = 'manual', "loadedBy" = '${seed.superadminId}' WHERE "source" = 'provider'`,
        "23514",
      ],
      [
        "cambiar la fecha",
        `UPDATE "IndexValue" SET "valueDate" = '2026-11-20' WHERE "source" = 'provider' AND "series" = 'icl'`,
        "23514",
      ],
      [
        "cambiar la serie",
        `UPDATE "IndexValue" SET "series" = 'ipc', "valueDate" = '2026-09-01' WHERE "source" = 'provider' AND "series" = 'icl'`,
        "23514",
      ],
      ["borrar", `DELETE FROM "IndexValue"`, "42501"],
      ["vaciar", `TRUNCATE "IndexValue"`, "42501"],
    ];
    for (const [name, sql, code] of attempts) {
      await inContext(appClient, { role: "system" }, async (c) => {
        const params =
          name === "manual nuevo" ? [...manual("2026-11-06", seed.superadminId)[1]] : [];
        expect(await sqlCode(c.query(sql, params)), name).toBe(code);
      });
    }
  });

  it("`superadmin` (con su usuario) inserta y corrige solo valores MANUAL con su propio loadedBy; no inserta del proveedor, ni a nombre de otro, ni borra", async () => {
    const ctx = { role: "superadmin" as const, userId: seed.superadminId };
    await inContext(appClient, ctx, async (c) => {
      expect(
        await sqlCode(exec(c, manual("2026-11-06", seed.superadminId))),
        "manual nuevo",
      ).toBeUndefined();
      expect(
        (
          await c.query(
            `UPDATE "IndexValue" SET "source" = 'manual', "loadedBy" = $1, "valueE6" = 1234 WHERE "source" = 'provider' AND "series" = 'icl'`,
            [seed.superadminId],
          )
        ).rowCount,
        "un provider corregido a mano pasa a manual",
      ).toBe(1);
    });
    const attempts: [string, string, unknown[], string][] = [
      ["provider nuevo", provider("2026-11-06")[0], [...provider("2026-11-06")[1]], "23514"],
      [
        "a nombre de un usuario de un tenant",
        manual("2026-11-06", seed.a.ownerId)[0],
        [...manual("2026-11-06", seed.a.ownerId)[1]],
        "23514",
      ],
      [
        "manual sin usuario",
        `INSERT INTO "IndexValue" ("series","valueDate","valueE6","source") VALUES ('icl','2026-11-06',1,'manual')`,
        [],
        "23514",
      ],
      ["borrar", `DELETE FROM "IndexValue"`, [], "42501"],
      ["vaciar", `TRUNCATE "IndexValue"`, [], "42501"],
    ];
    for (const [name, sql, params, code] of attempts) {
      await inContext(appClient, ctx, async (c) => {
        expect(await sqlCode(c.query(sql, params)), name).toBe(code);
      });
    }
    // Sin `app.user_id` (un superadmin sin sesion verificada) no hay quien firme la carga.
    await inContext(appClient, { role: "superadmin" }, async (c) => {
      expect(await sqlCode(exec(c, manual("2026-11-06", seed.superadminId))), "sin user_id").toBe(
        "23514",
      );
    });
  });

  it("el guard del ORM no aplica al modelo global: un tenant lee por el ORM y no hay forma de escribir con su contexto", async () => {
    await withTenantContext(world.sequelize, seed.a.id, async () => {
      const rows = await IndexValueModel.findAll();
      expect(rows.length).toBeGreaterThan(0);
      await expect(
        IndexValueModel.findAll({ where: { tenantId: seed.a.id } as never }),
        "la tabla global no tiene tenantId: no hay forma de pedir filas «de un tenant»",
      ).rejects.toThrow();
      await expect(
        IndexValueModel.create({
          series: "icl",
          valueDate: "2026-11-09",
          valueE6: 1,
          source: "provider",
        } as never),
      ).rejects.toThrow();
    });
    expect(await countRows(migrator, "IndexValue", `"valueDate" = '2026-11-09'`)).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-33 / FUN-18 · index-sync (L16-01..03): solo el proveedor, sin pisar lo manual, sin inventar valores y sin tocar tenants", () => {
  const clock = () => new FakeClock(START);
  const run = (providers: Parameters<typeof runIndexSync>[0]["providers"]) =>
    runIndexSync({ sequelize: world.sequelize, providers }, clock());
  const freshProvider = (): FakeIndexProvider =>
    new FakeIndexProvider()
      .set("icl", "2026-11-04", 999_000_000n)
      .set("icl", "2026-11-05", 1_000_000_000n)
      .set("icl", "2026-11-06", 1_010_000_000n)
      .set("ipc", "2026-10-01", 5_000_000_000n)
      .set("ipc", "2026-09-01", 4_900_000_000n);

  beforeEach(resetIndexes);

  it("primera pasada: trae lo nuevo como `provider` (sin usuario), no pisa el manual y no cambia ninguna fila de A ni de B", async () => {
    const before = await bothSnapshots(world);
    const fake = freshProvider();
    const summary = await run({ icl: fake, ipc: fake });
    expect(summary.today).toBe(TODAY);
    expect(summary.series.icl.status).toBe("ok");
    expect(summary.series.icl.skippedManual, "el 11-04 es manual").toBe(1);
    expect(summary.series.icl.inserted).toBe(1);
    expect(summary.series.icl.unchanged).toBe(1);
    expect(summary.series.ipc.inserted).toBe(1);
    const values = await allValues();
    expect(values.find((v) => v.valueDate === "2026-11-04")).toMatchObject({
      source: "manual",
      valueE6: "900000000",
      loadedBy: seed.superadminId,
    });
    for (const row of values.filter((v) => v.source === "provider")) {
      expect(row.loadedBy, `${row.series} ${row.valueDate}`).toBeNull();
    }
    expect(values.map((v) => `${v.series}|${v.valueDate}|${v.source}`)).toEqual([
      "icl|2026-11-04|manual",
      "icl|2026-11-05|provider",
      "icl|2026-11-06|provider",
      "ipc|2026-09-01|provider",
      "ipc|2026-10-01|provider",
    ]);
    await expectUnchanged(world, before, "index-sync");
  });

  it("idempotente: una segunda pasada con la misma fuente no escribe nada (ni siquiera updatedAt)", async () => {
    const fake = freshProvider();
    await run({ icl: fake, ipc: fake });
    const stamp = async () =>
      (
        await migrator.query<{ row: string }>(
          `SELECT to_jsonb(v)::text AS row FROM "IndexValue" v ORDER BY "series", "valueDate"`,
        )
      ).rows;
    const first = await stamp();
    const second = await run({ icl: fake, ipc: fake });
    expect(second.series.icl.inserted + second.series.icl.updated).toBe(0);
    expect(second.series.ipc.inserted + second.series.ipc.updated).toBe(0);
    expect(await stamp()).toEqual(first);
  });

  it("la fuente revisa un valor del proveedor: se actualiza (sigue `provider`); si ya fue corregido a mano, no", async () => {
    const fake = freshProvider().set("icl", "2026-11-05", 1_001_000_000n);
    const summary = await run({ icl: fake, ipc: fake });
    expect(summary.series.icl.updated).toBe(1);
    expect((await allValues()).find((v) => v.valueDate === "2026-11-05")).toMatchObject({
      source: "provider",
      valueE6: "1001000000",
    });
    // El superadmin corrige ese valor a mano; la fuente vuelve a decir otra cosa y NO lo pisa (L16-03).
    await migrator.query(
      `UPDATE "IndexValue" SET "source" = 'manual', "loadedBy" = $1, "valueE6" = 1002000000 WHERE "valueDate" = '2026-11-05'`,
      [seed.superadminId],
    );
    const again = await run({
      icl: freshProvider().set("icl", "2026-11-05", 1_500_000_000n),
      ipc: fake,
    });
    expect(again.series.icl.skippedManual).toBeGreaterThanOrEqual(1);
    expect((await allValues()).find((v) => v.valueDate === "2026-11-05")).toMatchObject({
      source: "manual",
      valueE6: "1002000000",
    });
  });

  it("un proveedor caido no inventa valores y no frena a la otra serie; una respuesta invalida no deja medio lote adentro", async () => {
    const down = freshProvider();
    down.failSeries.set("icl", "unavailable");
    const downRun = await run({ icl: down, ipc: down });
    expect(downRun.series.icl.status).toBe("unavailable");
    expect(downRun.series.ipc.status).toBe("ok");
    expect((await allValues()).filter((v) => v.series === "icl").map((v) => v.valueDate)).toEqual([
      "2026-11-04",
      "2026-11-05",
    ]);

    await resetIndexes();
    const bad = freshProvider();
    bad.returnInvalidValue = true;
    const badRun = await run({ icl: bad, ipc: bad });
    expect(badRun.series.icl.status).toBe("invalid_response");
    expect(badRun.series.ipc.status).toBe("invalid_response");
    expect(await allValues(), "nada del lote invalido se guarda").toHaveLength(3);
  });

  it("una serie sin proveedor configurado no se sincroniza y los valores futuros no se guardan", async () => {
    const none = await run({});
    expect(none.series.icl.status).toBe("not_configured");
    expect(none.series.ipc.status).toBe("not_configured");
    expect(await allValues()).toHaveLength(3);

    // Un proveedor que (mal) devuelve un valor de un dia que todavia no llego: el job lo descarta.
    const future = {
      fetch: () =>
        Promise.resolve([
          { series: "icl" as const, valueDate: "2026-11-12", valueE6: 1_020_000_000n },
        ]),
    };
    const summary = await run({ icl: future });
    expect(summary.series.icl.status).toBe("ok");
    expect(summary.series.icl.skippedFuture).toBe(1);
    expect((await allValues()).some((v) => v.valueDate === "2026-11-12")).toBe(false);
  });

  it("el valor esperado que falta (plazo O-35 vencido) se informa y un valor cargado a mano cuenta como presente", async () => {
    // Hoy es 2026-11-11: el ICL del 2026-11-07 vencio el 11-10 y no esta; el del 11-04 es manual y cuenta.
    const summary = await run({});
    const missing = summary.missing.filter((m) => m.series === "icl").map((m) => m.valueDate);
    expect(missing).toContain("2026-11-07");
    expect(missing).not.toContain("2026-11-04");
    expect(missing).not.toContain("2026-11-05");
    expect(summary.missing.every((m) => m.overdueDays >= 1)).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("SEC-33 / SEC-15 · backoffice de indices: exige superadmin con 2FA; los usuarios de los tenants no entran y nada de un tenant cambia", () => {
  const PAST_ICL = "2020-03-02";
  const PAST_IPC = "2020-03-01";
  let auditBaseline = 0;
  const audits = async () =>
    (
      await migrator.query<{
        tenantId: string | null;
        userId: string | null;
        action: string;
        before: { valueE6?: number; source?: string } | null;
        after: { valueE6?: number; source?: string } | null;
        entityId: string;
      }>(
        `SELECT "tenantId", "userId", "action", "before", "after", "entityId" FROM "AuditLog"
          WHERE "entity" = 'IndexValue' ORDER BY "createdAt", "id"`,
      )
    ).rows.slice(auditBaseline);
  const superadmin = () => bearer(world.superadminToken());

  beforeEach(async () => {
    await resetIndexes();
    // El AuditLog solo crece: cada prueba mira lo que ELLA agrego.
    auditBaseline = 0;
    auditBaseline = (await audits()).length;
  });

  it("sin token, con un token invalido o con el de cualquier usuario de un tenant (owner, admin, agent de A y B): 401/403 y nada cambia", async () => {
    const before = await bothSnapshots(world);
    const values = await allValues();
    const requests: [string, string, unknown?][] = [
      ["get", `${ADMIN}/icl`],
      ["put", `${ADMIN}/icl/${PAST_ICL}`, { valueE6: 1234 }],
    ];
    const headers = [
      {},
      bearer("no-es-un-token"),
      ...(["a", "b"] as const).flatMap((tenant) =>
        (["owner", "admin", "agent"] as const).map((role) => ({
          ...bearer(world.panelToken(tenant, role)),
          "x-tenant-id": seed[tenant].id,
        })),
      ),
    ];
    for (const [method, path, body] of requests) {
      for (const header of headers) {
        const res = await send(world.app, method, path, header, body);
        expect([401, 403], `${method} ${path} -> ${String(res.status)}`).toContain(res.status);
        for (const marker of [...tenantMarkers(world, "a"), ...tenantMarkers(world, "b")]) {
          expect(res.text).not.toContain(marker);
        }
      }
    }
    expect(await allValues()).toEqual(values);
    expect(await audits()).toEqual([]);
    await expectUnchanged(world, before, "tenant en el backoffice de indices");
  });

  it("el superadmin cuya sesion NO paso el 2FA tambien da 401, aunque su JWT diga `mfa` (y con el 2FA vuelve a entrar)", async () => {
    await migrator.query(`UPDATE "RefreshToken" SET "mfaVerifiedAt" = NULL WHERE "userId" = $1`, [
      seed.superadminId,
    ]);
    try {
      for (const [method, path, body] of [
        ["get", `${ADMIN}/icl`, undefined],
        ["put", `${ADMIN}/icl/${PAST_ICL}`, { valueE6: 1234 }],
      ] as const) {
        const res = await send(world.app, method, path, superadmin(), body);
        expect(res.status, `${method} ${path}`).toBe(401);
      }
      expect(await countRows(migrator, "IndexValue", `"valueDate" = '${PAST_ICL}'`)).toBe(0);
    } finally {
      await migrator.query(
        `UPDATE "RefreshToken" SET "mfaVerifiedAt" = now() WHERE "userId" = $1`,
        [seed.superadminId],
      );
    }
    expect((await send(world.app, "get", `${ADMIN}/icl`, superadmin())).status).toBe(200);
  });

  it("alta manual: queda `manual` con el superadmin en loadedBy, el AuditLog (sin tenant) tiene el valor nuevo, y los tenants no cambian", async () => {
    const before = await bothSnapshots(world);
    const created = await send(world.app, "put", `${ADMIN}/icl/${PAST_ICL}`, superadmin(), {
      valueE6: 1_234_567,
    });
    expect(created.status, created.text).toBe(200);
    expect(created.body.data).toMatchObject({
      series: "icl",
      valueDate: PAST_ICL,
      valueE6: 1_234_567,
      source: "manual",
      loadedBy: seed.superadminId,
    });
    expect((await allValues()).find((v) => v.valueDate === PAST_ICL)).toMatchObject({
      source: "manual",
      loadedBy: seed.superadminId,
      valueE6: "1234567",
    });
    const log = await audits();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      tenantId: null,
      userId: seed.superadminId,
      action: "admin.index.value_create",
      before: null,
    });
    expect(log[0]!.after).toMatchObject({ valueE6: 1_234_567, source: "manual" });
    await expectUnchanged(world, before, "alta manual de un indice");
  });

  it("correccion: guarda el valor ANTERIOR y el nuevo en AuditLog; repetir el mismo valor no cambia ni audita; un valor del proveedor pasa a manual", async () => {
    await send(world.app, "put", `${ADMIN}/ipc/${PAST_IPC}`, superadmin(), {
      valueE6: 100_000_000,
    });
    const fixed = await send(world.app, "put", `${ADMIN}/ipc/${PAST_IPC}`, superadmin(), {
      valueE6: 101_500_000,
    });
    expect(fixed.status, fixed.text).toBe(200);
    const same = await send(world.app, "put", `${ADMIN}/ipc/${PAST_IPC}`, superadmin(), {
      valueE6: 101_500_000,
    });
    expect(same.status).toBe(200);
    const log = (await audits()).filter((a) => a.after?.valueE6 !== undefined);
    expect(log.map((a) => a.action)).toEqual([
      "admin.index.value_create",
      "admin.index.value_correct",
    ]);
    expect(log[1]!.before).toMatchObject({ valueE6: 100_000_000, source: "manual" });
    expect(log[1]!.after).toMatchObject({ valueE6: 101_500_000, source: "manual" });

    // Un valor del PROVEEDOR corregido a mano pasa a manual: el job ya no lo pisa.
    const overProvider = await send(world.app, "put", `${ADMIN}/icl/2026-11-05`, superadmin(), {
      valueE6: 1_111_000_000,
    });
    expect(overProvider.status, overProvider.text).toBe(200);
    expect((await allValues()).find((v) => v.valueDate === "2026-11-05")).toMatchObject({
      source: "manual",
      loadedBy: seed.superadminId,
    });
    const fake = new FakeIndexProvider().set("icl", "2026-11-05", 1_000_000_000n);
    const sync = await runIndexSync(
      { sequelize: world.sequelize, providers: { icl: fake } },
      new FakeClock(START),
    );
    expect(sync.series.icl.skippedManual).toBeGreaterThanOrEqual(1);
    expect((await allValues()).find((v) => v.valueDate === "2026-11-05")?.valueE6).toBe(
      "1111000000",
    );
  });

  it("422 INDEX_VALUE_INVALID: fecha futura, IPC fuera del dia 1, valor cero, negativo o desproporcionado; nada se guarda ni se audita", async () => {
    const values = await allValues();
    const cases: [string, string, unknown][] = [
      ["fecha futura", `${ADMIN}/icl/2999-01-01`, { valueE6: 1234 }],
      ["IPC fuera del dia 1", `${ADMIN}/ipc/2020-03-15`, { valueE6: 1234 }],
      ["valor cero", `${ADMIN}/icl/${PAST_ICL}`, { valueE6: 0 }],
      ["valor negativo", `${ADMIN}/icl/${PAST_ICL}`, { valueE6: -5 }],
      ["valor desproporcionado", `${ADMIN}/icl/${PAST_ICL}`, { valueE6: Number.MAX_SAFE_INTEGER }],
    ];
    for (const [name, path, body] of cases) {
      const res = await send(world.app, "put", path, superadmin(), body);
      expect(res.status, `${name}: ${res.text}`).toBe(422);
      expect(res.body.code, name).toBe("INDEX_VALUE_INVALID");
    }
    expect(await allValues()).toEqual(values);
    expect(await audits()).toEqual([]);
  });

  it("listar: devuelve los valores con su origen y quien los cargo; no incluye ningun dato de un tenant", async () => {
    const res = await send(world.app, "get", `${ADMIN}/icl?from=2026-11-01`, superadmin());
    expect(res.status, res.text).toBe(200);
    expect(res.body.data.series).toBe("icl");
    expect(
      res.body.data.values.map((v: { valueDate: string; source: string }) => [
        v.valueDate,
        v.source,
      ]),
    ).toEqual([
      ["2026-11-05", "provider"],
      ["2026-11-04", "manual"],
    ]);
    expect(res.body.data.lastProviderValueDate).toBe("2026-11-05");
    for (const tenant of ["a", "b"] as const) {
      for (const marker of tenantMarkers(world, tenant)) expect(res.text).not.toContain(marker);
    }
  });

  it("el superadmin no puede leer ni escribir filas de tenant a traves de este contexto (el valor cargado no toca ni A ni B)", async () => {
    const before = [
      await snapshotTenant(migrator, seed.a.id),
      await snapshotTenant(migrator, seed.b.id),
    ];
    await send(world.app, "put", `${ADMIN}/icl/${PAST_ICL}`, superadmin(), { valueE6: 4321 });
    expect(diffSnapshots(before[0]!, await snapshotTenant(migrator, seed.a.id))).toEqual([]);
    expect(diffSnapshots(before[1]!, await snapshotTenant(migrator, seed.b.id))).toEqual([]);
  });
});
