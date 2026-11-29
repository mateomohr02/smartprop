import { QueryTypes } from "sequelize";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createErrorLogService } from "../../src/shared/errorlog/index.js";
import { InMemoryAdvisoryLocker } from "../../src/worker/advisory-lock.js";
import { runCron } from "../../src/worker/cron.js";
import { generateInstallments } from "../../src/worker/jobs/installments-generate.js";
import { runManagementStats } from "../../src/worker/jobs/management-stats.js";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import { diffSnapshots, snapshotTenant } from "../../test-utils/isolation-world.js";
import { enableManagement, seedActiveContract, type TenantKey } from "./installments-fixtures.js";

interface StatsRow {
  tenantId: string;
  peopleCount: number;
  managedPropertiesCount: number;
  activeContractsCount: number;
  documentsCount: number;
  ledgerTransactionsCount: number;
  lastLedgerActivityAt: Date | null;
  refreshedAt: Date;
}

/**
 * Job `management-stats` (GM6-05, D47.5, SEC-19, SEC-34). Postgres real con RLS, dos tenants (A y B) y el reloj de la prueba
 * (`FakeClock`). Cubre el calculo de los conteos de cada tenant (y solo los suyos), el tenant sin la feature o suspendido, la
 * idempotencia, el corte de dia en dos zonas horarias, el aislamiento basico (SEC-09/SEC-12/SEC-34 se repiten en `test/isolation`),
 * el fallo de un tenant que no frena al otro y que el contexto `system` no deja `app.tenant_id` pegado a la conexion.
 */
describe("job management-stats (GM6-05)", () => {
  let h: AuthHarness;

  beforeAll(async () => {
    h = await startAuthHarness();
  }, 240_000);
  afterAll(async () => {
    await h?.close();
  });
  beforeEach(async () => {
    await h.reset();
    await enableManagement(h, "a");
    await enableManagement(h, "b");
    // La siembra comun deja un contrato activo por tenant: se cierran para que cada prueba parta solo con los suyos.
    await h.migrator.query(`UPDATE "LeaseContract" SET "status" = 'ended'`);
    await h.migrator.query(`DELETE FROM "ManagementStats"`);
    // La siembra comun deja personas, un inmueble con titular, un documento y un asiento por tenant: se toma como linea base.
    h.clock.set("2026-01-01T00:00:00Z");
    await run();
    base = { a: (await stats("a"))!, b: (await stats("b"))! };
    await h.migrator.query(`DELETE FROM "ManagementStats"`);
  });
  let base: Record<TenantKey, StatsRow>;

  /** Setea el rol superadmin como el backoffice, solo para cambiar columnas protegidas de `Tenant`. */
  async function setTenant(tenant: TenantKey, sql: string, params: unknown[] = []) {
    await h.migrator.query("BEGIN");
    try {
      await h.migrator.query(`SELECT set_config('app.role', 'superadmin', true)`);
      await h.migrator.query(sql, [h.seed[tenant].id, ...params]);
      await h.migrator.query("COMMIT");
    } catch (error) {
      await h.migrator.query("ROLLBACK");
      throw error;
    }
  }

  const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
    (await h.migrator.query(sql, params)).rows as T[];
  const at = (iso: string) => h.clock.set(iso);
  const run = (options: { tenantIds?: readonly string[] } = {}) =>
    runManagementStats({ sequelize: h.sequelize }, h.clock, options);
  const stats = async (tenant: TenantKey): Promise<StatsRow | undefined> =>
    (
      await rows<StatsRow>(`SELECT * FROM "ManagementStats" WHERE "tenantId" = $1`, [
        h.seed[tenant].id,
      ])
    )[0];

  /** Un contrato activo con su inmueble con titular, su inquilino y un documento disponible (y uno pendiente, que no cuenta). */
  async function seedManagement(tenant: TenantKey, extraPeople = 0) {
    const contract = await seedActiveContract(h, {
      tenant,
      startDate: "2026-01-01",
      endDate: "2027-12-31",
      baseRent: 1_000_000,
      first: "2026-01-01",
    });
    await h.migrator.query(
      `INSERT INTO "PropertyOwner" ("tenantId","propertyId","personId","shareBp") VALUES ($1,$2,$3,10000)`,
      [h.seed[tenant].id, contract.propertyId, contract.ownerIds[0]],
    );
    // Un inmueble sin titular no es «gestionado».
    const type = (await rows<{ id: string }>(`SELECT "id" FROM "PropertyType" LIMIT 1`))[0]!.id;
    await h.migrator.query(
      `INSERT INTO "Property" ("tenantId","propertyTypeId","address") VALUES ($1,$2,'Sin titular 1')`,
      [h.seed[tenant].id, type],
    );
    for (let index = 0; index < extraPeople; index += 1) {
      await h.migrator.query(
        `INSERT INTO "Person" ("tenantId","kind","name","roles") VALUES ($1,'natural',$2,ARRAY['supplier'])`,
        [h.seed[tenant].id, `Proveedor ${String(index)}`],
      );
    }
    for (const status of ["available", "pending"] as const) {
      const id = crypto.randomUUID();
      await h.migrator.query(
        `INSERT INTO "Document"
           ("id","tenantId","kind","ownerType","ownerId","fileName","mimeType","sizeBytes","storageKey","sha256","status","uploadedBy")
         VALUES ($1,$2,'contract','lease_contract',$3,'stats.pdf','application/pdf',1024,$4,$5,$6,$7)`,
        [
          id,
          h.seed[tenant].id,
          contract.id,
          `tenants/${h.seed[tenant].id}/documents/${id}`,
          status === "available" ? "b".repeat(64) : null,
          status,
          h.seed[tenant].ownerId,
        ],
      );
    }
    return contract;
  }

  /** Emite la primera cuota de cada contrato de los tenants: deja asientos en el libro. */
  async function issueInstallments() {
    at("2026-01-02T12:00:00Z");
    const summary = await generateInstallments({ sequelize: h.sequelize }, h.clock);
    expect(summary.tenantErrors).toBe(0);
  }

  describe("conteos", () => {
    it("calcula los conteos de cada tenant, solo con sus datos, y la marca del ultimo asiento", async () => {
      await seedManagement("a", 2);
      await seedManagement("b");
      await issueInstallments();
      const ledgerA = await rows<{ n: string; last: Date }>(
        `SELECT count(*)::text AS n, max("createdAt") AS last FROM "LedgerTransaction" WHERE "tenantId" = $1`,
        [h.seed.a.id],
      );
      expect(Number(ledgerA[0]!.n)).toBeGreaterThan(0);

      at("2026-01-02T13:00:00Z");
      const summary = await run();
      expect(summary).toMatchObject({
        tenants: 2,
        refreshed: 2,
        skippedNoFeature: 0,
        skippedFresh: 0,
        tenantErrors: 0,
      });

      const a = await stats("a");
      expect(a).toMatchObject({
        // titular + inquilino del contrato + 2 proveedores sobre la linea base de la siembra.
        peopleCount: base.a.peopleCount + 4,
        managedPropertiesCount: base.a.managedPropertiesCount + 1,
        activeContractsCount: 1,
        documentsCount: base.a.documentsCount + 1,
        ledgerTransactionsCount: Number(ledgerA[0]!.n),
      });
      expect(a!.lastLedgerActivityAt?.toISOString()).toBe(ledgerA[0]!.last.toISOString());
      expect(a!.refreshedAt.toISOString()).toBe("2026-01-02T13:00:00.000Z");
      // B cuenta lo suyo: nada de A se le suma.
      expect(await stats("b")).toMatchObject({
        peopleCount: base.b.peopleCount + 2,
        managedPropertiesCount: base.b.managedPropertiesCount + 1,
        activeContractsCount: 1,
        documentsCount: base.b.documentsCount + 1,
      });
    });

    it("los conteos coinciden con un recuento independiente por SQL (solo la siembra comun)", async () => {
      at("2026-01-02T13:00:00Z");
      await run({ tenantIds: [h.seed.a.id] });
      const [expected] = await rows<Record<string, string>>(
        `SELECT (SELECT count(*) FROM "Person" WHERE "tenantId" = $1)::text AS people,
                (SELECT count(DISTINCT "propertyId") FROM "PropertyOwner" WHERE "tenantId" = $1)::text AS properties,
                (SELECT count(*) FROM "Document" WHERE "tenantId" = $1 AND "status" = 'available')::text AS documents,
                (SELECT count(*) FROM "LedgerTransaction" WHERE "tenantId" = $1)::text AS ledger`,
        [h.seed.a.id],
      );
      expect(await stats("a")).toMatchObject({
        peopleCount: Number(expected!.people),
        managedPropertiesCount: Number(expected!.properties),
        activeContractsCount: 0,
        documentsCount: Number(expected!.documents),
        ledgerTransactionsCount: Number(expected!.ledger),
      });
    });

    it("un contrato terminado no cuenta como activo", async () => {
      const contract = await seedManagement("a");
      await h.migrator.query(
        `UPDATE "LeaseContract" SET "status" = 'terminated', "terminatedOn" = '2026-01-15', "terminationReason" = 'other' WHERE "id" = $1`,
        [contract.id],
      );
      at("2026-01-20T12:00:00Z");
      await run();
      expect((await stats("a"))!.activeContractsCount).toBe(0);
    });
  });

  describe("tenants que se omiten (SEC-34)", () => {
    it("sin la feature `management` no se calcula ni se escribe nada", async () => {
      await h.migrator.query(`DELETE FROM "TenantFeature" WHERE "tenantId" = $1`, [h.seed.b.id]);
      await seedManagement("a");
      await seedManagement("b");
      at("2026-01-02T13:00:00Z");
      const summary = await run();
      expect(summary).toMatchObject({ refreshed: 1, skippedNoFeature: 1 });
      expect(await stats("a")).toBeDefined();
      expect(await stats("b")).toBeUndefined();
    });

    it.each(["blocked", "site_suspended", "canceled"])(
      "un tenant `%s` no se procesa",
      async (status) => {
        await setTenant("b", `UPDATE "Tenant" SET "status" = '${status}' WHERE "id" = $1`);
        at("2026-01-02T13:00:00Z");
        const summary = await run();
        expect(summary).toMatchObject({ tenants: 1, refreshed: 1 });
        expect(await stats("b")).toBeUndefined();
      },
    );
  });

  describe("idempotencia y dia local", () => {
    it("correrlo dos veces el mismo dia local no cambia nada; al dia siguiente recalcula", async () => {
      await seedManagement("a");
      at("2026-01-02T13:00:00Z");
      await run();
      const first = await stats("a");

      // Mismo dia local: aunque cambie el dato, no se recalcula (el job es diario).
      await h.migrator.query(
        `INSERT INTO "Person" ("tenantId","kind","name","roles") VALUES ($1,'natural','Nueva persona',ARRAY['supplier'])`,
        [h.seed.a.id],
      );
      at("2026-01-02T20:00:00Z");
      const again = await run();
      expect(again).toMatchObject({ refreshed: 0, skippedFresh: 2 });
      expect(await stats("a")).toEqual(first);

      // Dia local siguiente (Cordoba, UTC-3): recalcula y toma el dato nuevo.
      at("2026-01-03T12:00:00Z");
      expect(await run()).toMatchObject({ refreshed: 2 });
      const next = await stats("a");
      expect(next!.peopleCount).toBe(first!.peopleCount + 1);
      expect(next!.refreshedAt.toISOString()).toBe("2026-01-03T12:00:00.000Z");
      expect(
        await rows(`SELECT 1 FROM "ManagementStats" WHERE "tenantId" = $1`, [h.seed.a.id]),
      ).toHaveLength(1);
    });

    it("el corte de dia usa la zona horaria de cada tenant", async () => {
      await setTenant("b", `UPDATE "Tenant" SET "timezone" = 'Pacific/Auckland' WHERE "id" = $1`);
      // 12:00Z: 09:00 del 10 en Cordoba (UTC-3) y 01:00 del 11 en Auckland (UTC+13).
      at("2026-02-10T12:00:00Z");
      await run();
      const refreshedB = (await stats("b"))!.refreshedAt.toISOString();
      const refreshedA = (await stats("a"))!.refreshedAt.toISOString();

      // 03:00Z del 11: en Cordoba ya es el 11 (medianoche); en Auckland es las 16:00 del mismo 11.
      at("2026-02-11T03:00:00Z");
      expect(await run()).toMatchObject({ refreshed: 1, skippedFresh: 1 });
      expect((await stats("a"))!.refreshedAt.toISOString()).not.toBe(refreshedA);
      expect((await stats("b"))!.refreshedAt.toISOString()).toBe(refreshedB);

      // 11:00Z del 11: en Auckland ya es el 12.
      at("2026-02-11T11:00:00Z");
      expect(await run()).toMatchObject({ refreshed: 1, skippedFresh: 1 });
      expect((await stats("b"))!.refreshedAt.toISOString()).not.toBe(refreshedB);
    });
  });

  describe("aislamiento", () => {
    it("con A solo se escribe la fila de A y B no cambia (SEC-09 / SEC-12 / SEC-34)", async () => {
      await seedManagement("a");
      await seedManagement("b");
      const before = await snapshotTenant(h.migrator, h.seed.b.id);
      at("2026-01-02T13:00:00Z");
      await run({ tenantIds: [h.seed.a.id] });
      expect(await stats("a")).toBeDefined();
      expect(await stats("b")).toBeUndefined();
      expect(diffSnapshots(before, await snapshotTenant(h.migrator, h.seed.b.id))).toEqual([]);
    });

    it("la transaccion `system` solo lista tenants: no deja `app.tenant_id` ni `app.role` en la conexion", async () => {
      at("2026-01-02T13:00:00Z");
      await run();
      // El pool reutiliza conexiones: ninguna debe conservar el contexto (SET LOCAL se descarta al terminar la transaccion).
      for (let index = 0; index < 5; index += 1) {
        const [row] = (await h.sequelize.query(
          `SELECT current_setting('app.tenant_id', true) AS "tenantId", current_setting('app.role', true) AS "role"`,
          { type: QueryTypes.SELECT },
        )) as { tenantId: string | null; role: string | null }[];
        expect(row!.tenantId ?? "").toBe("");
        expect(row!.role ?? "").toBe("");
      }
    });

    it("el rol `app` sin contexto no ve los conteos de ningun tenant (RLS)", async () => {
      at("2026-01-02T13:00:00Z");
      await run();
      expect(await stats("a")).toBeDefined();
      const visible = await h.sequelize.query(`SELECT "tenantId" FROM "ManagementStats"`, {
        type: QueryTypes.SELECT,
      });
      expect(visible).toEqual([]);
    });
  });

  describe("fallos", () => {
    it("un tenant que falla se registra en ErrorLog (solo su id) y no frena a los demas; se reintenta", async () => {
      const errorLog = createErrorLogService({ sequelize: h.sequelize, clock: h.clock });
      await h.migrator.query(
        `ALTER TABLE "ManagementStats" ADD CONSTRAINT "stats_block_b" CHECK ("tenantId" <> '${h.seed.b.id}')`,
      );
      try {
        at("2026-01-02T13:00:00Z");
        const summary = await runManagementStats({ sequelize: h.sequelize, errorLog }, h.clock);
        expect(summary).toMatchObject({ refreshed: 1, tenantErrors: 1 });
        expect(await stats("a")).toBeDefined();
        expect(await stats("b")).toBeUndefined();
        const errors = await rows<{ tenantId: string; errorType: string; message: string }>(
          `SELECT "tenantId","errorType","message" FROM "ErrorLog" WHERE "errorType" = 'ManagementStatsFailed'`,
        );
        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatchObject({
          tenantId: h.seed.b.id,
          errorType: "ManagementStatsFailed",
        });
        // El texto es fijo: nada de la base ni del tenant.
        expect(errors[0]!.message).not.toMatch(/stats_block_b|violates|constraint/i);
      } finally {
        await h.migrator.query(`ALTER TABLE "ManagementStats" DROP CONSTRAINT "stats_block_b"`);
      }
      // Reintento: B se calcula en la corrida siguiente.
      at("2026-01-02T14:00:00Z");
      expect(await run()).toMatchObject({ refreshed: 1, skippedFresh: 1, tenantErrors: 0 });
      expect(await stats("b")).toBeDefined();
    });
  });

  describe("cron", () => {
    it("con el candado tomado por otro proceso no corre; sin el, corre una vez", async () => {
      at("2026-01-02T13:00:00Z");
      const held = new Set<string>();
      const other = new InMemoryAdvisoryLocker(held);
      const mine = new InMemoryAdvisoryLocker(held);
      const handle = await other.tryAcquire("cron:management-stats");
      expect(handle).not.toBeNull();
      const task = async () => void (await run());
      expect(await runCron("management-stats", h.clock, task, { locker: mine })).toEqual({
        ran: false,
        reason: "locked",
      });
      expect(await stats("a")).toBeUndefined();
      await handle!.release();
      expect(await runCron("management-stats", h.clock, task, { locker: mine })).toEqual({
        ran: true,
      });
      expect(await stats("a")).toBeDefined();
    });
  });
});
