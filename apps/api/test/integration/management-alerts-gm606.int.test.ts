import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  runManagementAlerts,
  type ManagementAlertsSummary,
} from "../../src/worker/jobs/management-alerts.js";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import { prepareInventoryWorld, type InventoryWorld } from "../../test-utils/inventory-fixtures.js";
import { diffSnapshots, snapshotTenant } from "../../test-utils/isolation-world.js";
import { outboxRows } from "../../test-utils/outbox.js";
import { enableManagement, type TenantKey } from "./installments-fixtures.js";
import {
  creditOwner,
  fundCash,
  payOwner,
  seedIssuedSettlement,
  seedOwnerPerson,
  seedThirdPartyCash,
} from "./management-alerts-gm606-fixtures.js";

/**
 * Propietarios sin liquidar y cobertura de terceros en el job `management-alerts` (GM6-06; L21-07 y L21-09, L21-01, L21-10, L21-11,
 * L21-14 y L21-15; SEC-30; D48 O-49 y O-66). Postgres real con RLS, dos tenants (A en America/Argentina/Cordoba, UTC-3, y B en
 * America/Bogota, UTC-5) y el reloj de la prueba (`FakeClock`). Los asientos se siembran en USD (la siembra comun solo mueve ARS), asi
 * cada cuenta se calcula a mano. La suite generica de aislamiento (SEC-09, SEC-12) la repite `test/isolation`.
 *
 * Hoy en las pruebas de propietarios: 2026-03-15 12:00 locales de Cordoba. Plazo por defecto: 40 dias.
 */

const ALERTS = "/api/v1/management/alerts";

interface AlertRow {
  id: string;
  type: string;
  severity: string;
  status: string;
  dedupeKey: string;
  contractId: string | null;
  personId: string | null;
  installmentId: string | null;
  data: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

describe("gestion · alertas de propietarios sin liquidar y cobertura (GM6-06)", () => {
  let h: AuthHarness;
  let w: InventoryWorld;
  const logs: unknown[] = [];
  const logger = {
    info: (o: unknown) => logs.push(o),
    warn: (o: unknown) => logs.push(o),
    error: (o: unknown) => logs.push(o),
  };

  beforeAll(async () => {
    h = await startAuthHarness();
  }, 240_000);
  afterAll(async () => {
    await h?.close();
  });
  beforeEach(async () => {
    await h.reset();
    w = await prepareInventoryWorld(h);
    logs.length = 0;
    await enableManagement(h, "a");
    await enableManagement(h, "b");
    // La siembra comun deja contratos, cuotas y alertas de otros tipos: cada prueba parte solo con lo suyo.
    await h.migrator.query(`UPDATE "LeaseContract" SET "status" = 'ended'`);
    await h.migrator.query(
      `UPDATE "Installment" SET "status" = 'void', "voidedAt" = now() WHERE "status" = 'draft'`,
    );
    await h.migrator.query(
      `UPDATE "Installment" SET "periodMonth" = '2099-01-01', "dueDate" = '2099-01-10', "interestFromDate" = '2099-01-10'
        WHERE "status" IN ('issued', 'partial')`,
    );
    await h.migrator.query(`DELETE FROM "IndexValue"`);
    await h.migrator.query(`DELETE FROM "Alert"`);
    await h.migrator.query(`DELETE FROM "OutboxJob"`);
    await updateTenant("b", `"timezone" = 'America/Bogota'`);
    at("2026-03-15T15:00:00Z");
  });

  const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
    (await h.migrator.query(sql, params)).rows as T[];
  const at = (iso: string) => h.clock.set(iso);
  const run = (tenants: readonly TenantKey[] = ["a"]): Promise<ManagementAlertsSummary> =>
    runManagementAlerts({ sequelize: h.sequelize, logger }, h.clock, {
      tenantIds: tenants.map((t) => h.seed[t].id),
    });
  const resetRunDay = (tenant: TenantKey) =>
    h.migrator.query(
      `INSERT INTO "ManagementSettings" ("tenantId") VALUES ($1)
       ON CONFLICT ("tenantId") DO UPDATE SET "alertsLastRunOn" = NULL`,
      [h.seed[tenant].id],
    );
  /** Corre el job en el instante `iso` habiendo borrado la marca del dia (para repetir pasadas el mismo dia local). */
  async function runAt(iso: string, tenants: readonly TenantKey[] = ["a"]) {
    at(iso);
    for (const tenant of tenants) await resetRunDay(tenant);
    return run(tenants);
  }
  /** Pasa al dia siguiente a las 12:00 locales de Cordoba y corre el job (la marca del dia anterior ya no corta). */
  async function runNextDay(iso: string) {
    at(iso);
    return run(["a"]);
  }
  const setSettings = (tenant: TenantKey, set: string) =>
    h.migrator.query(
      `INSERT INTO "ManagementSettings" ("tenantId") VALUES ($1)
       ON CONFLICT ("tenantId") DO UPDATE SET ${set}`,
      [h.seed[tenant].id],
    );

  /** `Tenant` solo lo modifica el superadmin (trigger `tenant_protect_columns`): como el backoffice, con `app.role`. */
  async function updateTenant(tenant: TenantKey, set: string) {
    await h.migrator.query("BEGIN");
    try {
      await h.migrator.query(`SELECT set_config('app.role', 'superadmin', true)`);
      await h.migrator.query(`UPDATE "Tenant" SET ${set} WHERE "id" = $1`, [h.seed[tenant].id]);
      await h.migrator.query("COMMIT");
    } catch (error) {
      await h.migrator.query("ROLLBACK");
      throw error;
    }
  }

  const alertsOf = (tenant: TenantKey, type: string) =>
    rows<AlertRow>(
      `SELECT "id","type","severity","status","dedupeKey","contractId","personId","installmentId","data","createdAt","updatedAt"
         FROM "Alert" WHERE "tenantId" = $1 AND "type" = $2 ORDER BY "dedupeKey"`,
      [h.seed[tenant].id, type],
    );
  const unsettled = (tenant: TenantKey = "a") => alertsOf(tenant, "owner_unsettled");
  const coverage = (tenant: TenantKey = "a") => alertsOf(tenant, "coverage_deficit");
  const dismiss = (id: string) =>
    request(h.app).post(`${ALERTS}/${id}/dismiss`).set(w.as("ownerA"));

  // =====================================================================================================================
  describe("propietarios sin liquidar (L21-07)", () => {
    it("alerta `warning` solo cuando los dias superan el plazo: con 40 dias no, con 41 si", async () => {
      const owner = await seedOwnerPerson(h, "a");
      // 03/02 -> 15/03 son 40 dias (28 de febrero).
      await creditOwner(h, "a", owner, 10_000, "2026-02-03");
      expect(await runAt("2026-03-15T15:00:00Z")).toMatchObject({ processed: 1 });
      expect(await unsettled()).toEqual([]);

      expect(await runNextDay("2026-03-16T15:00:00Z")).toMatchObject({ processed: 1 });
      const [alert] = await unsettled();
      expect(alert).toMatchObject({
        type: "owner_unsettled",
        severity: "warning",
        status: "open",
        dedupeKey: `owner_unsettled:${owner}:USD`,
        personId: owner,
        contractId: null,
        installmentId: null,
        data: { daysUnsettled: 41, amount: 10_000, currency: "USD" },
      });
      expect(Object.keys(alert!.data).sort()).toEqual(["amount", "currency", "daysUnsettled"]);
    });

    it("el plazo sale de unsettledOwnerAlertDays del tenant", async () => {
      const owner = await seedOwnerPerson(h, "a");
      await creditOwner(h, "a", owner, 10_000, "2026-03-01");
      await runAt("2026-03-15T15:00:00Z");
      expect(await unsettled()).toEqual([]);
      await setSettings("a", `"unsettledOwnerAlertDays" = 10`);
      await runAt("2026-03-15T16:00:00Z");
      expect((await unsettled())[0]).toMatchObject({ data: { daysUnsettled: 14 } });
    });

    it("un saldo en cero, o el de otra moneda, no alerta; una alerta por propietario y moneda", async () => {
      const [o1, o2] = [await seedOwnerPerson(h, "a"), await seedOwnerPerson(h, "a")];
      await creditOwner(h, "a", o1, 5_000, "2026-01-01", "USD");
      await creditOwner(h, "a", o1, 7_000, "2026-01-02", "ARS");
      // o2 cobro y se le pago todo: saldo 0.
      const cash = await seedThirdPartyCash(h, "a", 9_000, "2026-01-01");
      await creditOwner(h, "a", o2, 9_000, "2026-01-01");
      await payOwner(h, "a", o2, cash, 9_000, "2026-01-05");
      await runAt("2026-03-15T15:00:00Z");
      const found = (await unsettled()).filter((a) => a.personId === o1 || a.personId === o2);
      expect(found.map((a) => a.dedupeKey)).toEqual([
        `owner_unsettled:${o1}:ARS`,
        `owner_unsettled:${o1}:USD`,
      ]);
    });

    it("cuenta desde el primer credito posterior a la ultima liquidacion; una anulada no cuenta", async () => {
      const owner = await seedOwnerPerson(h, "a");
      await creditOwner(h, "a", owner, 10_000, "2026-01-10");
      // Liquidacion emitida el 20/02 con saldo remanente y sin creditos posteriores: cuenta desde la liquidacion (23 dias).
      await seedIssuedSettlement(h, "a", owner, "2026-02-20");
      await runAt("2026-03-15T15:00:00Z");
      expect(await unsettled()).toEqual([]);

      // Un credito posterior (05/03): desde ahi (10 dias). Plazo bajo para que se vea.
      await creditOwner(h, "a", owner, 2_000, "2026-03-05");
      await setSettings("a", `"unsettledOwnerAlertDays" = 5`);
      await runAt("2026-03-15T16:00:00Z");
      expect((await unsettled())[0]).toMatchObject({
        data: { daysUnsettled: 10, amount: 12_000, currency: "USD" },
      });
    });

    it("una liquidacion anulada se ignora: cuenta desde el primer credito de todos", async () => {
      const owner = await seedOwnerPerson(h, "a");
      await creditOwner(h, "a", owner, 10_000, "2026-01-10");
      await seedIssuedSettlement(h, "a", owner, "2026-03-10", { status: "void" });
      await runAt("2026-03-15T15:00:00Z");
      expect((await unsettled())[0]).toMatchObject({ data: { daysUnsettled: 64 } });
    });

    it("L21-10 · correr el job dos veces el mismo dia local no cambia nada; al otro dia suben los dias en la MISMA alerta", async () => {
      const owner = await seedOwnerPerson(h, "a");
      await seedThirdPartyCash(h, "a", 10_000, "2026-01-01"); // cobertura exacta: sin alerta de cobertura
      await creditOwner(h, "a", owner, 10_000, "2026-01-01");
      expect(await runAt("2026-03-15T15:00:00Z")).toMatchObject({ created: 1 });
      const before = await unsettled();
      expect(before).toHaveLength(1);
      // Sin borrar la marca el job ni lo intenta; borrandola, recalcula y el resultado es el mismo.
      at("2026-03-15T17:00:00Z");
      expect(await run()).toMatchObject({ processed: 0, skippedNotDue: 1 });
      expect(await runAt("2026-03-15T18:00:00Z")).toMatchObject({
        processed: 1,
        created: 0,
        updated: 0,
        reopened: 0,
        resolved: 0,
      });
      expect(await unsettled()).toEqual(before);

      expect(await runNextDay("2026-03-16T15:00:00Z")).toMatchObject({ created: 0, updated: 1 });
      const after = await unsettled();
      expect(after).toHaveLength(1);
      expect(after[0]).toMatchObject({ id: before[0]!.id, data: { daysUnsettled: 74 } });
    });

    it("se resuelve cuando se le paga al propietario y vuelve a abrirse si el saldo reaparece", async () => {
      const owner = await seedOwnerPerson(h, "a");
      const cash = await seedThirdPartyCash(h, "a", 10_000, "2026-01-01");
      await creditOwner(h, "a", owner, 10_000, "2026-01-01");
      await runAt("2026-03-15T15:00:00Z");
      expect((await unsettled())[0]).toMatchObject({ status: "open" });

      await seedIssuedSettlement(h, "a", owner, "2026-03-15");
      await payOwner(h, "a", owner, cash, 10_000, "2026-03-15");
      expect(await runNextDay("2026-03-16T15:00:00Z")).toMatchObject({ resolved: 1 });
      expect((await unsettled())[0]).toMatchObject({ status: "resolved" });

      // Un cobro nuevo a su favor: el saldo vuelve; cuenta desde ese credito. Con plazo corto, reabre.
      await creditOwner(h, "a", owner, 3_000, "2026-03-16");
      await setSettings("a", `"unsettledOwnerAlertDays" = 1`);
      expect(await runNextDay("2026-03-18T15:00:00Z")).toMatchObject({ reopened: 1 });
      expect((await unsettled())[0]).toMatchObject({
        status: "open",
        data: { daysUnsettled: 2, amount: 3_000 },
      });
    });

    it("L21-11 · una descartada no reaparece mientras la severidad no suba", async () => {
      const owner = await seedOwnerPerson(h, "a");
      await creditOwner(h, "a", owner, 10_000, "2026-01-01");
      await runAt("2026-03-15T15:00:00Z");
      const [alert] = await unsettled();
      expect((await dismiss(alert!.id)).status).toBe(200);
      expect(await runNextDay("2026-03-16T15:00:00Z")).toMatchObject({ reopened: 0 });
      expect((await unsettled())[0]).toMatchObject({ id: alert!.id, status: "dismissed" });
    });

    it("L21-14 · cada tenant corre a sus 07:00 locales y cuenta SU dia local (Cordoba UTC-3, Bogota UTC-5)", async () => {
      const [ownerA, ownerB] = [await seedOwnerPerson(h, "a"), await seedOwnerPerson(h, "b")];
      // Mismo credito en los dos: 03/02, que el 15/03 local son 40 dias y el 16/03 local, 41.
      await creditOwner(h, "a", ownerA, 10_000, "2026-02-03");
      await creditOwner(h, "b", ownerB, 10_000, "2026-02-03");
      // 15/03 11:00Z: Cordoba 08:00 (le toca), Bogota 06:00 (todavia no).
      expect(await runAt("2026-03-15T11:00:00Z", ["a", "b"])).toMatchObject({
        processed: 1,
        skippedNotDue: 1,
      });
      // 16/03 03:00Z: en UTC ya es 16/03, pero en Bogota son las 22:00 del 15/03 (dia local 15 = 40 dias: no alerta).
      await resetRunDay("b");
      at("2026-03-16T03:00:00Z");
      expect(await run(["b"])).toMatchObject({ processed: 1 });
      expect(await unsettled("b")).toEqual([]);
      // 16/03 13:00Z: ya es 08:00 del 16/03 en Bogota (41 dias): alerta.
      await runAt("2026-03-16T13:00:00Z", ["b"]);
      expect((await unsettled("b"))[0]).toMatchObject({ data: { daysUnsettled: 41 } });
    });

    it("SEC-30 / L21-15 · ni Alert.data ni el outbox ni los logs llevan el nombre del propietario", async () => {
      const owner = await seedOwnerPerson(h, "a");
      await creditOwner(h, "a", owner, 10_000, "2026-01-01");
      await runAt("2026-03-15T15:00:00Z");
      const [person] = await rows<{ name: string }>(`SELECT "name" FROM "Person" WHERE "id" = $1`, [
        owner,
      ]);
      const [alert] = await unsettled();
      const payloads = await rows<{ payload: unknown }>(
        `SELECT "payload" FROM "OutboxJob" WHERE "tenantId" = $1`,
        [h.seed.a.id],
      );
      const outbox = await outboxRows(h.migrator, `"tenantId" = '${h.seed.a.id}'`);
      expect(JSON.stringify(alert!.data)).not.toContain(person!.name);
      for (const text of [JSON.stringify(payloads), JSON.stringify(outbox), JSON.stringify(logs)]) {
        expect(text).not.toContain(person!.name);
      }
    });
  });

  // =====================================================================================================================
  describe("cobertura de fondos de terceros (L21-09)", () => {
    it("falta plata en una moneda: una alerta `critical` con el faltante y sin persona ni contrato", async () => {
      const owner = await seedOwnerPerson(h, "a");
      await seedThirdPartyCash(h, "a", 6_000, "2026-03-01");
      await creditOwner(h, "a", owner, 10_000, "2026-03-10");
      expect(await runAt("2026-03-15T15:00:00Z")).toMatchObject({ created: 1, digestsEnqueued: 1 });
      expect(await coverage()).toMatchObject([
        {
          type: "coverage_deficit",
          severity: "critical",
          status: "open",
          dedupeKey: "coverage_deficit:USD",
          personId: null,
          contractId: null,
          installmentId: null,
          data: { deficitAmount: 4_000, currency: "USD" },
        },
      ]);
    });

    it("con la cobertura exacta o con excedente no hay alerta (la moneda sana no se toca)", async () => {
      const owner = await seedOwnerPerson(h, "a");
      await seedThirdPartyCash(h, "a", 10_000, "2026-03-01");
      await creditOwner(h, "a", owner, 10_000, "2026-03-10");
      await runAt("2026-03-15T15:00:00Z");
      expect(await coverage()).toEqual([]);
    });

    it("L21-10 · la misma corrida dos veces no cambia nada; un faltante nuevo actualiza la MISMA alerta", async () => {
      const owner = await seedOwnerPerson(h, "a");
      await seedThirdPartyCash(h, "a", 6_000, "2026-03-01");
      await creditOwner(h, "a", owner, 10_000, "2026-03-10");
      await runAt("2026-03-15T15:00:00Z");
      const before = await coverage();
      expect(await runAt("2026-03-15T18:00:00Z")).toMatchObject({
        created: 0,
        updated: 0,
        reopened: 0,
        resolved: 0,
      });
      expect(await coverage()).toEqual(before);

      await creditOwner(h, "a", owner, 1_000, "2026-03-15");
      expect(await runNextDay("2026-03-16T15:00:00Z")).toMatchObject({ created: 0, updated: 1 });
      const after = await coverage();
      expect(after).toHaveLength(1);
      expect(after[0]).toMatchObject({ id: before[0]!.id, data: { deficitAmount: 5_000 } });
    });

    it("se resuelve al volver a ser >= 0 y se reabre si el faltante reaparece", async () => {
      const owner = await seedOwnerPerson(h, "a");
      const cash = await seedThirdPartyCash(h, "a", 6_000, "2026-03-01");
      await creditOwner(h, "a", owner, 10_000, "2026-03-10");
      await runAt("2026-03-15T15:00:00Z");
      expect((await coverage())[0]).toMatchObject({ status: "open" });

      await fundCash(h, "a", cash, 4_000, "2026-03-15");
      expect(await runNextDay("2026-03-16T15:00:00Z")).toMatchObject({ resolved: 1 });
      expect((await coverage())[0]).toMatchObject({ status: "resolved" });

      await creditOwner(h, "a", owner, 500, "2026-03-16");
      expect(await runNextDay("2026-03-17T15:00:00Z")).toMatchObject({ reopened: 1 });
      expect((await coverage())[0]).toMatchObject({
        status: "open",
        data: { deficitAmount: 500, currency: "USD" },
      });
    });

    it("una alerta levantada por un gasto o una reversa (misma clave) la adopta el job: no se duplica", async () => {
      const owner = await seedOwnerPerson(h, "a");
      await seedThirdPartyCash(h, "a", 6_000, "2026-03-01");
      await creditOwner(h, "a", owner, 10_000, "2026-03-10");
      await h.migrator.query(
        `INSERT INTO "Alert" ("tenantId","type","severity","status","dedupeKey","data")
         VALUES ($1,'coverage_deficit','critical','open','coverage_deficit:USD',$2::jsonb)`,
        [h.seed.a.id, JSON.stringify({ deficitAmount: 1, currency: "USD" })],
      );
      expect(await runAt("2026-03-15T15:00:00Z")).toMatchObject({ created: 0, updated: 1 });
      expect(await coverage()).toMatchObject([{ data: { deficitAmount: 4_000, currency: "USD" } }]);
    });

    it("L21-11 · una descartada no se reabre aunque siga el faltante (O-49, O-66)", async () => {
      const owner = await seedOwnerPerson(h, "a");
      await seedThirdPartyCash(h, "a", 6_000, "2026-03-01");
      await creditOwner(h, "a", owner, 10_000, "2026-03-10");
      await runAt("2026-03-15T15:00:00Z");
      const [alert] = await coverage();
      expect((await dismiss(alert!.id)).status).toBe(200);
      expect(await runNextDay("2026-03-16T15:00:00Z")).toMatchObject({
        created: 0,
        updated: 0,
        reopened: 0,
      });
      expect((await coverage())[0]).toMatchObject({
        id: alert!.id,
        status: "dismissed",
        data: { deficitAmount: 4_000 },
      });
    });

    it("una moneda por alerta: ARS sana y USD con faltante", async () => {
      const owner = await seedOwnerPerson(h, "a");
      await seedThirdPartyCash(h, "a", 1_000, "2026-03-01", "ARS");
      await creditOwner(h, "a", owner, 500, "2026-03-10", "ARS");
      await creditOwner(h, "a", owner, 100, "2026-03-10", "USD");
      await runAt("2026-03-15T15:00:00Z");
      const found = await coverage();
      expect(found.map((a) => a.dedupeKey)).toContain("coverage_deficit:USD");
      expect(found.map((a) => a.dedupeKey)).not.toContain("coverage_deficit:ARS");
    });

    it("el resumen por email lleva solo la etiqueta y la alerta critica lo dispara (L21-12)", async () => {
      const owner = await seedOwnerPerson(h, "a");
      await creditOwner(h, "a", owner, 100, "2026-03-10");
      const summary = await runAt("2026-03-15T15:00:00Z");
      expect(summary.digestsEnqueued).toBe(1);
      const payloads = await rows<{ payload: unknown }>(
        `SELECT "payload" FROM "OutboxJob" WHERE "tenantId" = $1`,
        [h.seed.a.id],
      );
      expect(payloads.map((p) => p.payload)).toEqual([{ template: "alerts_digest" }]);
    });
  });

  // =====================================================================================================================
  describe("aislamiento (SEC-09, SEC-12)", () => {
    it("el job de A con saldos y faltantes de B presentes no cambia nada de B", async () => {
      const [ownerA, ownerB] = [await seedOwnerPerson(h, "a"), await seedOwnerPerson(h, "b")];
      await creditOwner(h, "a", ownerA, 10_000, "2026-01-01");
      await creditOwner(h, "b", ownerB, 10_000, "2026-01-01");
      const before = await snapshotTenant(h.migrator, h.seed.b.id);
      await runAt("2026-03-15T15:00:00Z", ["a"]);
      expect(diffSnapshots(before, await snapshotTenant(h.migrator, h.seed.b.id))).toEqual([]);
      expect(await unsettled("b")).toEqual([]);
      expect(await coverage("b")).toEqual([]);
      // Las alertas de A son de A: ninguna lleva el propietario de B.
      for (const alert of [...(await unsettled("a")), ...(await coverage("a"))]) {
        expect(alert.personId).not.toBe(ownerB);
      }
    });

    it("el tenant sin la feature `management` no se toca", async () => {
      const owner = await seedOwnerPerson(h, "b");
      await creditOwner(h, "b", owner, 10_000, "2026-01-01");
      await h.migrator.query(`DELETE FROM "TenantFeature" WHERE "tenantId" = $1`, [h.seed.b.id]);
      const summary = await runAt("2026-03-15T15:00:00Z", ["b"]);
      expect(summary).toMatchObject({ skippedNoFeature: 1, processed: 0 });
      expect(await unsettled("b")).toEqual([]);
      expect(await coverage("b")).toEqual([]);
    });
  });
});
