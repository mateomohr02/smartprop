import { randomUUID } from "node:crypto";
import { alertsDigestIdempotencyKey, LeasePaymentDtoSchema } from "@smartprop/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createLedgerRepository } from "../../src/db/repositories/management/ledger.repository.js";
import { createLedgerService } from "../../src/modules/ledger/ledger.service.js";
import { withTenantContext } from "../../src/shared/tenancy/index.js";
import { buildAlertsDigestEmail } from "../../src/worker/handlers/management-email/index.js";
import { createManagementEmailRepository } from "../../src/worker/handlers/management-email/management-email.repository.js";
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
  contractWithIssuedInstallments,
  setAgentsCanCollect,
  type CollectionsContract,
} from "./management-collections-fixtures.js";

/**
 * Mora en el job `management-alerts` (GM4-07, D47; L21-02 y L21-03, L21-10, L21-11, L21-12, L21-14 y L21-15; SEC-30). Postgres real
 * con RLS, dos tenants (A en America/Argentina/Cordoba, UTC-3, y B en America/Bogota, UTC-5) y el reloj de la prueba (`FakeClock`).
 * Las cuotas las emite el job real `installments-generate` y los cobros y reversas pasan por la API de cobros. La suite generica de
 * aislamiento (SEC-09, SEC-12) la repite `test/isolation`; aca se verifica ademas que B no cambia al correr el job de A.
 *
 * Contrato de la prueba: alquiler 50.000.000 (ARS), vencimiento el dia 10 de agosto de 2026, sin punitorios (los cobros son de
 * capital puro, asi el saldo de la alerta es facil de leer).
 */

const PAYMENTS = "/api/v1/management/payments";
const ALERTS = "/api/v1/management/alerts";
const LESSEE_NAME = "Zoila Quispe Mora";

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

describe("gestion · mora en el job de alertas (GM4-07)", () => {
  let h: AuthHarness;
  let w: InventoryWorld;
  let app: ReturnType<AuthHarness["build"]>["app"];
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
    ({ app } = h.build());
    logs.length = 0;
    await enableManagement(h, "a");
    await enableManagement(h, "b");
    // La siembra comun deja un contrato activo, una cuota, un cobro y una alerta de mora por tenant: se cierra y se limpia.
    await h.migrator.query(`UPDATE "LeaseContract" SET "status" = 'ended'`);
    await h.migrator.query(
      `UPDATE "Installment" SET "status" = 'void', "voidedAt" = now() WHERE "status" = 'draft'`,
    );
    // La cuota emitida de la siembra (enero de 2026, sin cobros) tambien esta vencida: se la aleja para que solo cuente lo sembrado aca.
    await h.migrator.query(
      `UPDATE "Installment" SET "periodMonth" = '2099-01-01', "dueDate" = '2099-01-10', "interestFromDate" = '2099-01-10' WHERE "status" IN ('issued', 'partial')`,
    );
    await h.migrator.query(`DELETE FROM "Alert"`);
    await h.migrator.query(`DELETE FROM "OutboxJob"`);
    await setAgentsCanCollect(h, "a", false);
    await updateTenant("b", `"timezone" = 'America/Bogota'`);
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
  /** Corre el job de A en el instante `iso` habiendo borrado la marca del dia (para repetir pasadas el mismo dia local). */
  async function runAt(iso: string, tenants: readonly TenantKey[] = ["a"]) {
    at(iso);
    for (const tenant of tenants) await resetRunDay(tenant);
    return run(tenants);
  }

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

  const overdueAlerts = (tenant: TenantKey, where = "true") =>
    rows<AlertRow>(
      `SELECT "id","type","severity","status","dedupeKey","contractId","personId","installmentId","data","createdAt","updatedAt"
         FROM "Alert" WHERE "tenantId" = $1 AND "type" = 'overdue' AND ${where} ORDER BY "dedupeKey"`,
      [h.seed[tenant].id],
    );

  /** Contrato de agosto con su cuota emitida por el job real (vence el 10/08/2026) y sin punitorios. */
  const contract = (tenant: TenantKey = "a") =>
    contractWithIssuedInstallments(h, {
      tenant,
      startDate: "2026-08-01",
      endDate: "2028-07-31",
      baseRent: 50_000_000,
      first: "2026-08-01",
      generatedAt: "2026-08-02T15:00:00Z",
      lesseeName: LESSEE_NAME,
      terms: { lateFeeDailyBp: 0, adminFeeBp: 600 },
    });

  const pay = (as: "ownerA" | "ownerB", c: CollectionsContract, amount: number, day: string) =>
    request(app).post(PAYMENTS).set(w.as(as)).set("Idempotency-Key", `key-${randomUUID()}`).send({
      contractId: c.contract.id,
      cashAccountId: c.cashId,
      method: "bank_transfer",
      amount,
      receivedOn: day,
    });
  const reverse = (id: string) =>
    request(app)
      .post(`${PAYMENTS}/${id}/reverse`)
      .set(w.as("ownerA"))
      .send({ reasonCode: "wrong_amount" });
  const dismiss = (id: string) => request(app).post(`${ALERTS}/${id}/dismiss`).set(w.as("ownerA"));

  // =====================================================================================================================
  describe("apertura y datos (L21-02, L21-15, SEC-30)", () => {
    it("el dia del vencimiento no hay mora; el dia siguiente abre una alerta `warning` con 1 dia de atraso", async () => {
      const c = await contract();
      const [installmentId] = c.installmentIds;
      // 10/08 12:00 locales: la cuota vence hoy, todavia no esta vencida.
      expect(await runAt("2026-08-10T15:00:00Z")).toMatchObject({ processed: 1, created: 0 });
      expect(await overdueAlerts("a")).toEqual([]);

      expect(await runAt("2026-08-11T15:00:00Z")).toMatchObject({ created: 1, digestsEnqueued: 1 });
      const [alert] = await overdueAlerts("a");
      expect(alert).toMatchObject({
        type: "overdue",
        severity: "warning",
        status: "open",
        dedupeKey: `overdue:${installmentId}`,
        installmentId,
        contractId: c.contract.id,
        personId: c.contract.lesseeId,
        data: { daysOverdue: 1, amount: 50_000_000, currency: "ARS" },
      });
      expect(Object.keys(alert!.data).sort()).toEqual(["amount", "currency", "daysOverdue"]);
    });

    it("el corte de dia usa Tenant.timezone: a las 22:00 locales del 11/08 en Cordoba ya es 12/08 en UTC y la mora sigue en 1 dia", async () => {
      await contract();
      // 12/08 01:00 UTC = 11/08 22:00 en Cordoba (despues de las 07:00 locales, el job actua): dia local 11, un dia de atraso.
      expect(await runAt("2026-08-12T01:00:00Z")).toMatchObject({ created: 1 });
      expect((await overdueAlerts("a"))[0]!.data).toMatchObject({ daysOverdue: 1 });
    });

    it("antes de las 07:00 locales el job no actua aunque la cuota ya haya vencido (L21-01)", async () => {
      await contract();
      // 11/08 09:30 UTC = 06:30 en Cordoba.
      expect(await runAt("2026-08-11T09:30:00Z")).toMatchObject({ processed: 0, skippedNotDue: 1 });
      expect(await overdueAlerts("a")).toEqual([]);
      // Y a las 07:00 en punto si.
      expect(await runAt("2026-08-11T10:00:00Z")).toMatchObject({ processed: 1, created: 1 });
    });

    it("SEC-30 / L21-15 · ni Alert.data ni el outbox ni los logs llevan nombres, direcciones ni montos", async () => {
      const c = await contract();
      await runAt("2026-08-11T15:00:00Z");
      const [alert] = await overdueAlerts("a");
      const property = (
        await rows<{ address: string }>(`SELECT "address" FROM "Property" WHERE "id" = $1`, [
          c.contract.propertyId,
        ])
      )[0]!.address;
      expect(JSON.stringify(alert!.data)).not.toContain(LESSEE_NAME);
      expect(JSON.stringify(alert!.data)).not.toContain(c.contract.lesseeId);
      const outbox = await outboxRows(h.migrator, `"tenantId" = '${h.seed.a.id}'`);
      const payloads = await rows<{ payload: unknown }>(
        `SELECT "payload" FROM "OutboxJob" WHERE "tenantId" = $1`,
        [h.seed.a.id],
      );
      expect(outbox.length).toBeGreaterThan(0);
      for (const text of [JSON.stringify(payloads), JSON.stringify(outbox), JSON.stringify(logs)]) {
        expect(text).not.toContain(LESSEE_NAME);
        expect(text).not.toContain(property);
        expect(text).not.toContain("50000000");
        expect(text).not.toContain(c.contract.lesseeId);
      }
    });

    it("un contrato terminado con deuda sigue en mora (la deuda no se extingue con el contrato)", async () => {
      const c = await contract("a");
      await h.migrator.query(`UPDATE "LeaseContract" SET "status" = 'ended' WHERE "id" = $1`, [
        c.contract.id,
      ]);
      expect(await runAt("2026-08-11T15:00:00Z")).toMatchObject({ created: 1 });
    });
  });

  // =====================================================================================================================
  describe("idempotencia y severidad (L21-02, L21-10)", () => {
    it("la segunda pasada del mismo dia no cambia nada: ni filas, ni marcas de tiempo, ni un segundo resumen", async () => {
      await contract();
      await runAt("2026-08-11T15:00:00Z");
      const before = await overdueAlerts("a");
      expect(before).toHaveLength(1);
      const digestBefore = await outboxRows(h.migrator, `"tenantId" = '${h.seed.a.id}'`);

      // Con la marca del dia borrada, la corrida vuelve a calcular todo: el resultado no puede cambiar.
      const again = await runAt("2026-08-11T16:30:00Z");
      expect(again).toMatchObject({
        processed: 1,
        created: 0,
        updated: 0,
        reopened: 0,
        resolved: 0,
      });
      expect(await overdueAlerts("a")).toEqual(before);
      expect(await outboxRows(h.migrator, `"tenantId" = '${h.seed.a.id}'`)).toEqual(digestBefore);
      // Y sin borrar la marca, el job ni siquiera lo intenta.
      at("2026-08-11T17:00:00Z");
      expect(await run()).toMatchObject({ processed: 0, skippedNotDue: 1 });
    });

    it("cada dia local actualiza la MISMA alerta (los dias suben) y a los 31 dias pasa a `critical`", async () => {
      const c = await contract();
      await runAt("2026-08-11T15:00:00Z");
      const [first] = await overdueAlerts("a");

      expect(await runAt("2026-08-12T15:00:00Z")).toMatchObject({ created: 0, updated: 1 });
      const [second] = await overdueAlerts("a");
      expect(second).toMatchObject({
        id: first!.id,
        severity: "warning",
        data: { daysOverdue: 2, amount: 50_000_000 },
      });

      // 09/09: 30 dias, ultimo dia de `warning`; 10/09: 31 dias, `critical`.
      await runAt("2026-09-09T15:00:00Z");
      expect((await overdueAlerts("a"))[0]).toMatchObject({ severity: "warning" });
      expect(await runAt("2026-09-10T15:00:00Z")).toMatchObject({ updated: 1, created: 0 });
      const [critical] = await overdueAlerts("a");
      expect(critical).toMatchObject({
        id: first!.id,
        severity: "critical",
        status: "open",
        data: { daysOverdue: 31 },
        installmentId: c.installmentIds[0],
      });
      expect(await overdueAlerts("a")).toHaveLength(1);
    });
  });

  // =====================================================================================================================
  describe("cierre y reapertura (L21-03)", () => {
    it("un cobro parcial baja el saldo de la alerta; el cobro total la resuelve sola", async () => {
      const c = await contract();
      await runAt("2026-08-11T15:00:00Z");
      expect((await overdueAlerts("a"))[0]!.data).toMatchObject({ amount: 50_000_000 });

      at("2026-08-12T15:00:00Z");
      await pay("ownerA", c, 20_000_000, "2026-08-12").expect(201);
      expect(await runAt("2026-08-13T15:00:00Z")).toMatchObject({ updated: 1, resolved: 0 });
      expect((await overdueAlerts("a"))[0]).toMatchObject({
        status: "open",
        data: { daysOverdue: 3, amount: 30_000_000 },
      });

      at("2026-08-13T16:00:00Z");
      await pay("ownerA", c, 30_000_000, "2026-08-13").expect(201);
      expect(await runAt("2026-08-14T15:00:00Z")).toMatchObject({ resolved: 1, created: 0 });
      expect((await overdueAlerts("a"))[0]).toMatchObject({ status: "resolved" });
      // Un dia mas: nada cambia (una resuelta no se reabre sola).
      expect(await runAt("2026-08-15T15:00:00Z")).toMatchObject({
        created: 0,
        updated: 0,
        reopened: 0,
        resolved: 0,
      });
    });

    it("la reversa del cobro deja la cuota vencida otra vez y la alerta resuelta se reabre", async () => {
      const c = await contract();
      await runAt("2026-08-11T15:00:00Z");
      at("2026-08-12T15:00:00Z");
      const payment = LeasePaymentDtoSchema.parse(
        (await pay("ownerA", c, 50_000_000, "2026-08-12").expect(201)).body.data,
      );
      await runAt("2026-08-13T15:00:00Z");
      expect((await overdueAlerts("a"))[0]).toMatchObject({ status: "resolved" });

      at("2026-08-13T16:00:00Z");
      await reverse(payment.id).expect(200);
      expect(await runAt("2026-08-14T15:00:00Z")).toMatchObject({ reopened: 1, created: 0 });
      expect((await overdueAlerts("a"))[0]).toMatchObject({
        status: "open",
        data: { daysOverdue: 4, amount: 50_000_000 },
      });
      expect(await overdueAlerts("a")).toHaveLength(1);
    });

    it("anular la cuota emitida (reversa del asiento de emision) cierra la alerta", async () => {
      const c = await contract();
      const [installmentId] = c.installmentIds;
      await runAt("2026-08-11T15:00:00Z");
      expect((await overdueAlerts("a"))[0]).toMatchObject({ status: "open" });

      // La anulacion de cuotas emitidas es de GM4-06: se reproduce lo que deja (reversa del asiento A + `void`).
      at("2026-08-12T15:00:00Z");
      const issueTx = (
        await rows<{ id: string }>(
          `SELECT "issueTransactionId" AS id FROM "Installment" WHERE "id" = $1`,
          [installmentId],
        )
      )[0]!.id;
      const reversal = await withTenantContext(h.sequelize, h.seed.a.id, (ctx) =>
        createLedgerService({
          repository: createLedgerRepository(h.sequelize),
          clock: h.clock,
        }).reverseTransaction(ctx, {
          transactionId: issueTx,
          reasonCode: "entered_in_error",
          createdBy: null,
        }),
      );
      await h.migrator.query(
        `UPDATE "Installment" SET "status" = 'void', "voidedAt" = now(), "voidTransactionId" = $2 WHERE "id" = $1`,
        [installmentId, reversal.transactionId],
      );
      expect(await runAt("2026-08-13T15:00:00Z")).toMatchObject({ resolved: 1, created: 0 });
      expect((await overdueAlerts("a"))[0]).toMatchObject({ status: "resolved" });
    });
  });

  // =====================================================================================================================
  describe("descartar (L21-11)", () => {
    it("una alerta descartada no reaparece con la misma severidad y vuelve cuando pasa a critical", async () => {
      await contract();
      await runAt("2026-08-11T15:00:00Z");
      const [alert] = await overdueAlerts("a");
      await dismiss(alert!.id).expect(200);
      expect((await overdueAlerts("a"))[0]).toMatchObject({
        status: "dismissed",
        severity: "warning",
      });

      // Mas dias de atraso con la misma severidad: sigue descartada.
      expect(await runAt("2026-08-20T15:00:00Z")).toMatchObject({ reopened: 0, created: 0 });
      expect((await overdueAlerts("a"))[0]).toMatchObject({ status: "dismissed" });

      // A los 31 dias sube la severidad: reaparece (abierta, critical).
      expect(await runAt("2026-09-10T15:00:00Z")).toMatchObject({ reopened: 1 });
      expect((await overdueAlerts("a"))[0]).toMatchObject({
        id: alert!.id,
        status: "open",
        severity: "critical",
        data: { daysOverdue: 31 },
      });
    });
  });

  // =====================================================================================================================
  describe("resumen diario por email (L21-12, L21-13)", () => {
    it("la mora cuenta en el resumen con conteos y sin nombres ni montos; la clave es por tenant y dia local", async () => {
      await contract();
      expect(await runAt("2026-08-11T15:00:00Z")).toMatchObject({ digestsEnqueued: 1 });
      const jobs = await outboxRows(
        h.migrator,
        `"tenantId" = '${h.seed.a.id}' AND "idempotencyKey" LIKE '%alerts-digest:%'`,
      );
      expect(jobs).toHaveLength(1);
      expect(jobs[0]!.idempotencyKey).toBe(
        `${h.seed.a.id}:${alertsDigestIdempotencyKey(h.seed.a.id, "2026-08-11")}`,
      );
      const [job] = await rows<{ payload: unknown }>(
        `SELECT "payload" FROM "OutboxJob" WHERE "id" = $1`,
        [jobs[0]!.id],
      );
      expect(job?.payload).toEqual({ template: "alerts_digest" });

      // El contenido que arma el worker: una alerta nueva de mora, solo conteos.
      const data = await withTenantContext(h.sequelize, h.seed.a.id, () =>
        createManagementEmailRepository().loadAlertsDigest(h.seed.a.id, "2026-08-11"),
      );
      expect(data).toMatchObject({ newAlertsCount: 1 });
      expect(data.byType.overdue).toBe(1);
      expect(data.bySeverity).toMatchObject({ warning: 1, critical: 0, info: 0 });
      const mail = buildAlertsDigestEmail({
        localDay: "2026-08-11",
        newAlertsCount: data.newAlertsCount,
        bySeverity: data.bySeverity,
        byType: data.byType,
      });
      for (const body of [mail.text, mail.html]) {
        expect(body).toContain("Cuotas vencidas");
        expect(body).not.toContain(LESSEE_NAME);
        expect(body).not.toContain("50.000.000");
        expect(body).not.toContain("50000000");
      }
      expect(mail.text).toContain("Cuotas vencidas: 1");
    });

    it("una mora ya conocida y solo `warning` no vuelve a disparar el resumen del dia siguiente (no es nueva ni critica)", async () => {
      await contract();
      await runAt("2026-08-11T15:00:00Z");
      const summary = await runAt("2026-08-12T15:00:00Z");
      expect(summary).toMatchObject({ updated: 1, created: 0, digestsEnqueued: 0 });
      // Cuando se vuelve critica, si.
      expect(await runAt("2026-09-10T15:00:00Z")).toMatchObject({ digestsEnqueued: 1 });
    });

    it("alertDigestEnabled = false: la mora sigue en el panel pero no hay email", async () => {
      await contract();
      await h.migrator.query(
        `INSERT INTO "ManagementSettings" ("tenantId","alertDigestEnabled") VALUES ($1,false)
         ON CONFLICT ("tenantId") DO UPDATE SET "alertDigestEnabled" = false`,
        [h.seed.a.id],
      );
      expect(await runAt("2026-08-11T15:00:00Z")).toMatchObject({ created: 1, digestsEnqueued: 0 });
      expect(await overdueAlerts("a")).toHaveLength(1);
    });
  });

  // =====================================================================================================================
  describe("aislamiento entre tenants (SEC-09, SEC-12)", () => {
    it("el job de A no cambia nada de B aunque B tenga una cuota vencida; B calcula la suya a SUS 07:00 locales", async () => {
      await contract("a");
      const b = await contract("b");
      const before = await snapshotTenant(h.migrator, h.seed.b.id);

      expect(await runAt("2026-08-11T15:00:00Z", ["a"])).toMatchObject({
        processed: 1,
        created: 1,
      });
      expect(await overdueAlerts("a")).toHaveLength(1);
      expect(await overdueAlerts("b")).toEqual([]);
      expect(diffSnapshots(before, await snapshotTenant(h.migrator, h.seed.b.id))).toEqual([]);

      // 11/08 11:30 UTC = 06:30 en Bogota (todavia no) y 08:30 en Cordoba: ahora corren los dos tenants, solo A (ya corrio) no.
      at("2026-08-11T11:30:00Z");
      expect(await run(["a", "b"])).toMatchObject({ processed: 0, skippedNotDue: 2 });
      expect(await overdueAlerts("b")).toEqual([]);
      // 12:30 UTC = 07:30 en Bogota: B corre con su dia local (11/08) y su alerta apunta a SU cuota y SU contrato.
      at("2026-08-11T12:30:00Z");
      expect(await run(["a", "b"])).toMatchObject({ processed: 1, created: 1 });
      const [alertB] = await overdueAlerts("b");
      expect(alertB).toMatchObject({
        installmentId: b.installmentIds[0],
        contractId: b.contract.id,
        data: { daysOverdue: 1 },
      });
      const [alertA] = await overdueAlerts("a");
      expect(alertA!.installmentId).not.toBe(alertB!.installmentId);
    });

    it("el cobro de B no resuelve la alerta de A y viceversa", async () => {
      const a = await contract("a");
      const b = await contract("b");
      await runAt("2026-08-11T15:00:00Z", ["a", "b"]);
      expect(await overdueAlerts("a")).toHaveLength(1);
      expect(await overdueAlerts("b")).toHaveLength(1);

      at("2026-08-12T15:00:00Z");
      await pay("ownerB", b, 50_000_000, "2026-08-12").expect(201);
      expect(await runAt("2026-08-13T15:00:00Z", ["a", "b"])).toMatchObject({ resolved: 1 });
      expect((await overdueAlerts("a"))[0]).toMatchObject({
        status: "open",
        installmentId: a.installmentIds[0],
      });
      expect((await overdueAlerts("b"))[0]).toMatchObject({ status: "resolved" });
    });
  });
});
