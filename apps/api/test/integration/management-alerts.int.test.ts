import { randomUUID } from "node:crypto";
import {
  AlertDtoSchema,
  AlertListDtoSchema,
  AlertSummaryDtoSchema,
  alertsDigestIdempotencyKey,
  type AlertDto,
} from "@smartprop/shared";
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
// --- GM6-06 ---
import { creditOwner, seedOwnerPerson } from "./management-alerts-gm606-fixtures.js";
// --- fin GM6-06 ---
import {
  enableManagement,
  seedActiveContract,
  seedAdjustment,
  type TenantKey,
} from "./installments-fixtures.js";

/**
 * Modulo `management-alerts` y job `management-alerts` (GM3-06, D47, D48 O-35, O-37). Postgres real con RLS, dos tenants (A y B) y
 * el reloj de la prueba (`FakeClock`). Cubre L21-01, 04, 05, 06, 08, 10, 11, 12, 13, 14, 15 y 16 (la mora esta en
 * `management-alerts-overdue.int.test.ts`; propietarios y cobertura, en `management-alerts-gm606.int.test.ts`), FUN-28 (parcial), SEC-30 y el aislamiento basico. La suite generica de
 * aislamiento (SEC-01, SEC-09, SEC-12) la repite `test/isolation`.
 *
 * Zonas horarias: A en America/Argentina/Cordoba (UTC-3) y B en America/Bogota (UTC-5). Cordoba y Sao Paulo comparten hoy el mismo
 * desfase y no distinguirian el corte de dia, asi que B usa una zona de otro desfase.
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

describe("gestion · alertas (GM3-06)", () => {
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
    // La siembra comun deja un contrato activo por tenant: se cierran para que cada prueba parta solo con los suyos.
    await h.migrator.query(`UPDATE "LeaseContract" SET "status" = 'ended'`);
    // La siembra comun deja una cuota en borrador de febrero con motivo de revision: desde O-39 alertaria (critical); se anula.
    await h.migrator.query(
      `UPDATE "Installment" SET "status" = 'void', "voidedAt" = now() WHERE "status" = 'draft'`,
    );
    await h.migrator.query(`DELETE FROM "IndexValue"`);
    // --- GM4-07 --- Desde la mora, la cuota emitida de la siembra comun (enero de 2026, sin cobros) tambien alertaria: se la aleja
    // (la mora tiene su propia prueba, `management-alerts-overdue.int.test.ts`).
    await h.migrator.query(
      `UPDATE "Installment" SET "periodMonth" = '2099-01-01', "dueDate" = '2099-01-10', "interestFromDate" = '2099-01-10'
        WHERE "status" IN ('issued', 'partial')`,
    );
    // --- fin GM4-07 ---
    // La siembra comun deja una alerta `overdue` por tenant (de GM4): estas pruebas parten sin alertas.
    await h.migrator.query(`DELETE FROM "Alert"`);
    await updateTenant("b", `"timezone" = 'America/Bogota'`);
    // 12:00 locales de Cordoba (UTC-3) del 15 de marzo: despues de las 07:00 en ambas zonas.
    at("2026-03-15T15:00:00Z");
  });

  const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
    (await h.migrator.query(sql, params)).rows as T[];
  const at = (iso: string) => h.clock.set(iso);
  const run = (options: { tenantIds?: readonly string[] } = {}) =>
    runManagementAlerts({ sequelize: h.sequelize, logger }, h.clock, options);
  const get = (as: Parameters<InventoryWorld["as"]>[0], url: string) =>
    request(h.app).get(url).set(w.as(as));
  const post = (as: Parameters<InventoryWorld["as"]>[0], url: string, body: object = {}) =>
    request(h.app).post(url).set(w.as(as)).send(body);

  /** `Tenant` solo lo modifica el superadmin (trigger `tenant_protect_columns`): como el backoffice, con `app.role`. */
  async function updateTenant(tenant: TenantKey, set: string, params: unknown[] = []) {
    await h.migrator.query("BEGIN");
    try {
      await h.migrator.query(`SELECT set_config('app.role', 'superadmin', true)`);
      await h.migrator.query(`UPDATE "Tenant" SET ${set} WHERE "id" = $1`, [
        h.seed[tenant].id,
        ...params,
      ]);
      await h.migrator.query("COMMIT");
    } catch (error) {
      await h.migrator.query("ROLLBACK");
      throw error;
    }
  }

  const alerts = (tenant: TenantKey, where = "true") =>
    rows<AlertRow>(
      `SELECT "id","type","severity","status","dedupeKey","contractId","personId","installmentId","data","createdAt","updatedAt"
         FROM "Alert" WHERE "tenantId" = $1 AND ${where} ORDER BY "type","dedupeKey"`,
      [h.seed[tenant].id],
    );
  const lastRunOn = async (tenant: TenantKey) =>
    (
      await rows<{ day: string | null }>(
        `SELECT to_char("alertsLastRunOn",'YYYY-MM-DD') AS day FROM "ManagementSettings" WHERE "tenantId" = $1`,
        [h.seed[tenant].id],
      )
    )[0]?.day ?? null;
  const setSettings = (tenant: TenantKey, set: string) =>
    h.migrator.query(
      `INSERT INTO "ManagementSettings" ("tenantId") VALUES ($1) ON CONFLICT ("tenantId") DO UPDATE SET ${set}`,
      [h.seed[tenant].id],
    );
  const resetRunDay = (tenant: TenantKey) => setSettings(tenant, `"alertsLastRunOn" = NULL`);
  const digestJobs = (tenant: TenantKey) =>
    outboxRows(
      h.migrator,
      `"tenantId" = '${h.seed[tenant].id}' AND "idempotencyKey" LIKE '%alerts-digest:%'`,
    );

  /** Contrato activo con indice (para los ajustes), con la fecha de fin que se pida. */
  const contract = (tenant: TenantKey, over: { endDate?: string; lesseeName?: string } = {}) =>
    seedActiveContract(h, {
      tenant,
      startDate: "2026-01-01",
      endDate: over.endDate ?? "2027-12-31",
      baseRent: 40_000_000,
      first: "2026-01-01",
      indexType: "icl",
      adjustEveryMonths: 3,
      ...(over.lesseeName !== undefined ? { lesseeName: over.lesseeName } : {}),
    });
  /** Cuota en borrador con un motivo de revision (el ciclo de las cuotas es de GM3-04). */
  async function draft(
    tenant: TenantKey,
    contractId: string,
    periodMonth: string,
    reason: "partial_period" | "variable_amount" | "negative_total" | null = "variable_amount",
  ): Promise<string> {
    const [row] = await rows<{ id: string }>(
      `INSERT INTO "Installment" ("tenantId","contractId","periodMonth","dueDate","status","reviewReason")
       VALUES ($1,$2,$3::date,$3::date + 9,'draft',$4) RETURNING "id"`,
      [h.seed[tenant].id, contractId, periodMonth, reason],
    );
    return row!.id;
  }

  // =====================================================================================================================
  describe("corrida diaria y zonas horarias (L21-01, L21-14)", () => {
    it("L21-01 · antes de las 07:00 locales no hace nada; a las 07:00 corre y marca el dia", async () => {
      const c = await contract("a");
      await seedAdjustment(h, "a", c.id, {
        effectivePeriod: "2026-04-01",
        status: "pending_index",
        previousAmount: 40_000_000,
      });
      at("2026-03-15T09:59:00Z"); // 06:59 en Cordoba
      expect(await run({ tenantIds: [h.seed.a.id] })).toMatchObject({
        tenants: 1,
        skippedNotDue: 1,
        processed: 0,
        created: 0,
      });
      expect(await alerts("a")).toEqual([]);
      expect(await lastRunOn("a")).toBeNull();

      at("2026-03-15T10:00:00Z"); // 07:00 en Cordoba
      expect(await run({ tenantIds: [h.seed.a.id] })).toMatchObject({ processed: 1, created: 1 });
      expect(await lastRunOn("a")).toBe("2026-03-15");
      expect(await alerts("a")).toHaveLength(1);
    });

    it("L21-01 · ya corrio ese dia local: una segunda pasada no hace nada (aunque pase por el cron otra vez)", async () => {
      const c = await contract("a");
      await seedAdjustment(h, "a", c.id, {
        effectivePeriod: "2026-04-01",
        status: "pending_index",
        previousAmount: 40_000_000,
      });
      await run();
      const before = await alerts("a");
      at("2026-03-15T20:00:00Z");
      expect(await run()).toMatchObject({ skippedNotDue: 2, processed: 0 });
      expect(await alerts("a")).toEqual(before);
    });

    it("L21-14 · cada tenant corre a SUS 07:00 locales (Cordoba UTC-3 y Bogota UTC-5)", async () => {
      for (const tenant of ["a", "b"] as const) {
        const c = await contract(tenant);
        await seedAdjustment(h, tenant, c.id, {
          effectivePeriod: "2026-04-01",
          status: "pending_index",
          previousAmount: 40_000_000,
        });
      }
      // 10:00Z: A son las 07:00 (corre); B son las 05:00 (no).
      at("2026-03-15T10:00:00Z");
      expect(await run()).toMatchObject({ tenants: 2, processed: 1, skippedNotDue: 1 });
      expect(await alerts("a")).toHaveLength(1);
      expect(await alerts("b")).toHaveLength(0);
      expect(await lastRunOn("b")).toBeNull();

      // 12:00Z: A ya corrio hoy; B son las 07:00 y corre.
      at("2026-03-15T12:00:00Z");
      expect(await run()).toMatchObject({ processed: 1, skippedNotDue: 1 });
      expect(await alerts("b")).toHaveLength(1);
      expect(await lastRunOn("a")).toBe("2026-03-15");
      expect(await lastRunOn("b")).toBe("2026-03-15");
    });

    it("L21-14 · el corte es el dia LOCAL, no el UTC: pasada la medianoche UTC sigue siendo el mismo dia en Cordoba", async () => {
      const c = await contract("a");
      await seedAdjustment(h, "a", c.id, {
        effectivePeriod: "2026-04-01",
        status: "pending_index",
        previousAmount: 40_000_000,
      });
      at("2026-03-15T10:00:00Z");
      await run({ tenantIds: [h.seed.a.id] });
      // 02:00Z del 16 = 23:00 del 15 en Cordoba: todavia es el mismo dia local.
      at("2026-03-16T02:00:00Z");
      expect(await run({ tenantIds: [h.seed.a.id] })).toMatchObject({ skippedNotDue: 1 });
      // 10:00Z del 16 = 07:00 del 16 en Cordoba: nuevo dia local.
      at("2026-03-16T10:00:00Z");
      expect(await run({ tenantIds: [h.seed.a.id] })).toMatchObject({ processed: 1, updated: 1 });
      expect(await lastRunOn("a")).toBe("2026-03-16");
    });

    it("un tenant sin la feature, bloqueado o cancelado no se toca", async () => {
      const c = await contract("a");
      await seedAdjustment(h, "a", c.id, {
        effectivePeriod: "2026-04-01",
        status: "pending_index",
        previousAmount: 40_000_000,
      });
      await h.migrator.query(`DELETE FROM "TenantFeature" WHERE "tenantId" = $1`, [h.seed.a.id]);
      expect(await run({ tenantIds: [h.seed.a.id] })).toMatchObject({
        skippedNoFeature: 1,
        processed: 0,
      });
      expect(await alerts("a")).toEqual([]);

      await enableManagement(h, "a");
      for (const status of ["blocked", "canceled"]) {
        await updateTenant("a", `"status" = '${status}'`);
        expect(await run({ tenantIds: [h.seed.a.id] })).toMatchObject({ tenants: 0 });
        expect(await alerts("a")).toEqual([]);
      }
    });
  });

  // =====================================================================================================================
  describe("ajustes (L21-04, L21-05) e indice faltante (O-35)", () => {
    it("L21-04 · pending_index dentro de la ventana: warning; con el periodo ya empezado: critical (la cuota esta bloqueada)", async () => {
      const c = await contract("a");
      const adjustmentId = await seedAdjustment(h, "a", c.id, {
        effectivePeriod: "2026-04-01",
        status: "pending_index",
        previousAmount: 40_000_000,
      });
      await run({ tenantIds: [h.seed.a.id] });
      expect(await alerts("a")).toMatchObject([
        {
          type: "adjustment_pending_index",
          severity: "warning",
          status: "open",
          dedupeKey: `adjustment_pending_index:${adjustmentId}`,
          contractId: c.id,
          personId: c.lesseeId,
          installmentId: null,
          data: { effectivePeriod: "2026-04-01", daysToPeriod: 17 },
        },
      ]);

      // El periodo empieza y el indice sigue sin cargarse: la misma alerta sube a critical (no se duplica).
      at("2026-04-02T15:00:00Z");
      expect(await run({ tenantIds: [h.seed.a.id] })).toMatchObject({ updated: 1, created: 0 });
      expect(await alerts("a")).toMatchObject([
        { severity: "critical", data: { effectivePeriod: "2026-04-01", daysToPeriod: -1 } },
      ]);
    });

    it("un ajuste fuera de la anticipacion (adjustmentLeadDays) todavia no avisa", async () => {
      const c = await contract("a");
      await seedAdjustment(h, "a", c.id, {
        effectivePeriod: "2026-05-01",
        status: "pending_index",
        previousAmount: 40_000_000,
      });
      await run({ tenantIds: [h.seed.a.id] });
      expect(await alerts("a")).toEqual([]);
      await setSettings("a", `"adjustmentLeadDays" = 60, "alertsLastRunOn" = NULL`);
      await run({ tenantIds: [h.seed.a.id] });
      expect(await alerts("a")).toHaveLength(1);
    });

    it("L21-05 · proposed sin confirmar: info, warning a los 7 dias, critical si bloquea la cuota", async () => {
      const c = await contract("a");
      await seedAdjustment(h, "a", c.id, {
        effectivePeriod: "2026-05-01",
        status: "proposed",
        previousAmount: 40_000_000,
        newAmount: 42_000_000,
      });
      await setSettings("a", `"adjustmentLeadDays" = 60`);
      await run({ tenantIds: [h.seed.a.id] });
      expect(await alerts("a")).toMatchObject([
        {
          type: "adjustment_proposed",
          severity: "info",
          data: { effectivePeriod: "2026-05-01", daysToPeriod: 47, daysProposed: 0 },
        },
      ]);

      at("2026-03-21T15:00:00Z"); // 6 dias
      await run({ tenantIds: [h.seed.a.id] });
      expect(await alerts("a")).toMatchObject([{ severity: "info", data: { daysProposed: 6 } }]);
      at("2026-03-22T15:00:00Z"); // 7 dias
      await run({ tenantIds: [h.seed.a.id] });
      expect(await alerts("a")).toMatchObject([{ severity: "warning", data: { daysProposed: 7 } }]);
      at("2026-05-01T15:00:00Z"); // el periodo empezo
      await run({ tenantIds: [h.seed.a.id] });
      expect(await alerts("a")).toMatchObject([
        { severity: "critical", status: "open", data: { daysToPeriod: 0 } },
      ]);
      expect(await alerts("a")).toHaveLength(1);
    });

    it("O-35 · al aparecer el indice el ajuste pasa a proposed: la alerta de indice faltante se resuelve y nace la de confirmar", async () => {
      const c = await contract("a");
      const id = await seedAdjustment(h, "a", c.id, {
        effectivePeriod: "2026-04-01",
        status: "pending_index",
        previousAmount: 40_000_000,
      });
      await run({ tenantIds: [h.seed.a.id] });
      // `adjustments-prepare` lo promueve cuando el indice esta (GM3-05); aca se simula con el cambio de estado.
      await h.migrator.query(
        `UPDATE "RentAdjustment" SET "status" = 'proposed', "newAmount" = 42000000, "startIndexE6" = 100000000,
                "endIndexE6" = 105000000 WHERE "id" = $1`,
        [id],
      );
      at("2026-03-16T15:00:00Z");
      expect(await run({ tenantIds: [h.seed.a.id] })).toMatchObject({ created: 1, resolved: 1 });
      expect(await alerts("a")).toMatchObject([
        { type: "adjustment_pending_index", status: "resolved" },
        { type: "adjustment_proposed", status: "open", severity: "info" },
      ]);
    });

    it("al aplicar, omitir o revertir el ajuste (o rescindir el contrato) la alerta se resuelve", async () => {
      const c = await contract("a");
      const id = await seedAdjustment(h, "a", c.id, {
        effectivePeriod: "2026-04-01",
        status: "proposed",
        previousAmount: 40_000_000,
        newAmount: 42_000_000,
      });
      await run({ tenantIds: [h.seed.a.id] });
      expect(await alerts("a", `"status" = 'open'`)).toHaveLength(1);
      await h.migrator.query(`UPDATE "RentAdjustment" SET "status" = 'applied' WHERE "id" = $1`, [
        id,
      ]);
      at("2026-03-16T15:00:00Z");
      expect(await run({ tenantIds: [h.seed.a.id] })).toMatchObject({ resolved: 1 });
      expect(await alerts("a")).toMatchObject([{ status: "resolved" }]);
    });

    it("el ajuste de un contrato rescindido no genera alerta", async () => {
      const c = await contract("a");
      await seedAdjustment(h, "a", c.id, {
        effectivePeriod: "2026-04-01",
        status: "pending_index",
        previousAmount: 40_000_000,
      });
      await h.migrator.query(
        `UPDATE "LeaseContract" SET "status" = 'terminated', "terminatedOn" = '2026-03-01', "terminationReason" = 'other' WHERE "id" = $1`,
        [c.id],
      );
      await run({ tenantIds: [h.seed.a.id] });
      expect(await alerts("a")).toEqual([]);
    });

    it("el job calcula tambien los valores de indice esperados que faltan (O-35), sin escribir en `Alert`", async () => {
      const c = await contract("a");
      await seedAdjustment(h, "a", c.id, {
        effectivePeriod: "2026-04-01",
        status: "pending_index",
        previousAmount: 40_000_000,
      });
      const summary = await run({ tenantIds: [h.seed.a.id] });
      // Sin ningun valor cargado todos los esperados faltan.
      expect(summary.missingIndexValues).toBeGreaterThan(0);
      expect(await alerts("a")).toHaveLength(1);
    });

    it("H5 · O-38: sin proveedores configurados (index-sync no corre) el job avisa al superadmin, una vez por serie y dia", async () => {
      await contract("a");
      const missingJobs = () => outboxRows(h.migrator, `"idempotencyKey" LIKE '%index-missing:%'`);
      const summary = await run({ tenantIds: [h.seed.a.id] });
      expect(summary.missingIndexValues).toBeGreaterThan(0);
      const first = await missingJobs();
      expect(first.map((job) => job.idempotencyKey).sort()).toEqual([
        "global:index-missing:icl:2026-03-15:notify-admin",
        "global:index-missing:ipc:2026-03-15:notify-admin",
      ]);
      for (const job of first) {
        expect(job.tenantId).toBeNull();
        expect(job.type).toBe("admin_alert");
      }
      // Misma clave idempotente por serie y dia: otra pasada el mismo dia no duplica.
      await resetRunDay("a");
      await run({ tenantIds: [h.seed.a.id] });
      expect(await missingJobs()).toHaveLength(2);
      // Al dia siguiente, si siguen faltando, vuelve a avisar (una vez por serie).
      at("2026-03-16T15:00:00Z");
      await run({ tenantIds: [h.seed.a.id] });
      expect(await missingJobs()).toHaveLength(4);
    });
  });

  // =====================================================================================================================
  describe("contratos por vencer (L21-06)", () => {
    it("info dentro de contractEndAlertDays, warning a 30 dias o menos, y fuera de la ventana nada", async () => {
      const far = await contract("a", { endDate: "2026-07-20" }); // 127 dias: fuera
      const mid = await contract("a", { endDate: "2026-05-20" }); // 66 dias
      const near = await contract("a", { endDate: "2026-04-10" }); // 26 dias
      await run({ tenantIds: [h.seed.a.id] });
      const list = await alerts("a");
      expect(list).toHaveLength(2);
      expect(list.find((a) => a.contractId === mid.id)).toMatchObject({
        type: "contract_ending",
        severity: "info",
        personId: mid.lesseeId,
        dedupeKey: `contract_ending:${mid.id}`,
        data: { endDate: "2026-05-20", daysToEnd: 66 },
      });
      expect(list.find((a) => a.contractId === near.id)).toMatchObject({
        severity: "warning",
        data: { endDate: "2026-04-10", daysToEnd: 26 },
      });
      expect(list.find((a) => a.contractId === far.id)).toBeUndefined();

      // Pasan los dias: el de 66 dias cruza los 30 y sube a warning; el de 127 entra a la ventana (86 dias).
      at("2026-04-25T15:00:00Z");
      await run({ tenantIds: [h.seed.a.id] });
      const later = await alerts("a");
      expect(later.find((a) => a.contractId === mid.id)).toMatchObject({
        severity: "warning",
        data: { daysToEnd: 25 },
      });
      expect(later.find((a) => a.contractId === far.id)).toMatchObject({ severity: "info" });
    });

    it("contractEndAlertDays configurable; un contrato rescindido o ya vencido se resuelve", async () => {
      const c = await contract("a", { endDate: "2026-05-20" });
      await setSettings("a", `"contractEndAlertDays" = 30`);
      await run({ tenantIds: [h.seed.a.id] });
      expect(await alerts("a")).toEqual([]);
      await setSettings("a", `"contractEndAlertDays" = 90, "alertsLastRunOn" = NULL`);
      await run({ tenantIds: [h.seed.a.id] });
      expect(await alerts("a")).toMatchObject([{ status: "open" }]);
      await h.migrator.query(
        `UPDATE "LeaseContract" SET "status" = 'terminated', "terminatedOn" = '2026-03-20', "terminationReason" = 'other' WHERE "id" = $1`,
        [c.id],
      );
      at("2026-03-16T15:00:00Z");
      expect(await run({ tenantIds: [h.seed.a.id] })).toMatchObject({ resolved: 1 });
      expect(await alerts("a")).toMatchObject([{ status: "resolved" }]);
    });
  });

  // =====================================================================================================================
  describe("cuotas en borrador (L21-08, O-37)", () => {
    it("borrador del mes en curso: warning con su motivo (incluido negative_total); uno de un mes futuro no", async () => {
      const c = await contract("a");
      const partial = await draft("a", c.id, "2026-03-01", "partial_period");
      const negative = await draft("a", (await contract("a")).id, "2026-03-01", "negative_total");
      await draft("a", c.id, "2026-04-01", "variable_amount");
      await run({ tenantIds: [h.seed.a.id] });
      const list = await alerts("a", `"type" = 'installment_draft'`);
      expect(list).toHaveLength(2);
      expect(list.find((a) => a.installmentId === partial)).toMatchObject({
        severity: "warning",
        contractId: c.id,
        personId: c.lesseeId,
        dedupeKey: `installment_draft:${partial}`,
        data: { periodMonth: "2026-03-01", reviewReason: "partial_period" },
      });
      expect(list.find((a) => a.installmentId === negative)).toMatchObject({
        data: { reviewReason: "negative_total" },
      });
    });

    it("O-39 · un borrador de un mes anterior sigue alertando en critical, y pasa a resolved al anularse", async () => {
      const c = await contract("a");
      const old = await draft("a", c.id, "2026-02-01", "variable_amount");
      const current = await draft("a", (await contract("a")).id, "2026-03-01", "partial_period");
      await run({ tenantIds: [h.seed.a.id] });
      const list = await alerts("a", `"type" = 'installment_draft'`);
      expect(list).toHaveLength(2);
      expect(list.find((a) => a.installmentId === old)).toMatchObject({
        severity: "critical",
        status: "open",
        data: { periodMonth: "2026-02-01", reviewReason: "variable_amount" },
      });
      expect(list.find((a) => a.installmentId === current)).toMatchObject({ severity: "warning" });
      await h.migrator.query(
        `UPDATE "Installment" SET "status" = 'void', "voidedAt" = now() WHERE "id" = $1`,
        [old],
      );
      at("2026-03-16T15:00:00Z");
      expect(await run({ tenantIds: [h.seed.a.id] })).toMatchObject({ resolved: 1 });
      const after = await alerts("a", `"type" = 'installment_draft'`);
      expect(after.find((a) => a.installmentId === old)).toMatchObject({ status: "resolved" });
      expect(after.find((a) => a.installmentId === current)).toMatchObject({ status: "open" });
    });

    it("O-39 · al cambiar de mes, la alerta del borrador que sigue sin emitir sube de warning a critical", async () => {
      const c = await contract("a");
      const id = await draft("a", c.id, "2026-03-01", "variable_amount");
      await run({ tenantIds: [h.seed.a.id] });
      expect(await alerts("a", `"type" = 'installment_draft'`)).toMatchObject([
        { installmentId: id, severity: "warning" },
      ]);
      at("2026-04-02T15:00:00Z");
      expect(await run({ tenantIds: [h.seed.a.id] })).toMatchObject({ updated: 1, created: 0 });
      expect(await alerts("a", `"type" = 'installment_draft'`)).toMatchObject([
        { installmentId: id, severity: "critical", status: "open" },
      ]);
    });

    it("al emitirse, anularse o completarse el borrador, la alerta se resuelve", async () => {
      const c = await contract("a");
      const id = await draft("a", c.id, "2026-03-01");
      await run({ tenantIds: [h.seed.a.id] });
      expect(await alerts("a", `"status" = 'open'`)).toHaveLength(1);
      await h.migrator.query(
        `UPDATE "Installment" SET "status" = 'void', "voidedAt" = now() WHERE "id" = $1`,
        [id],
      );
      at("2026-03-16T15:00:00Z");
      expect(await run({ tenantIds: [h.seed.a.id] })).toMatchObject({ resolved: 1 });
      expect(await alerts("a")).toMatchObject([{ status: "resolved" }]);
    });

    it("un borrador sin motivo de revision no genera alerta", async () => {
      const c = await contract("a");
      await draft("a", c.id, "2026-03-01", null);
      await run({ tenantIds: [h.seed.a.id] });
      expect(await alerts("a")).toEqual([]);
    });
  });

  // =====================================================================================================================
  describe("deduplicacion, reapertura y resolucion (L21-10, L21-11)", () => {
    it("L21-10 · correrlo dos veces el mismo dia deja las mismas alertas, sin escribir de mas", async () => {
      const c = await contract("a", { endDate: "2026-05-20" });
      await seedAdjustment(h, "a", c.id, {
        effectivePeriod: "2026-04-01",
        status: "pending_index",
        previousAmount: 40_000_000,
      });
      await draft("a", c.id, "2026-03-01");
      expect(await run({ tenantIds: [h.seed.a.id] })).toMatchObject({ created: 3 });
      const first = await alerts("a");
      await resetRunDay("a");
      expect(await run({ tenantIds: [h.seed.a.id] })).toMatchObject({
        processed: 1,
        created: 0,
        updated: 0,
        reopened: 0,
        resolved: 0,
      });
      // Ni una fila nueva ni una marca de tiempo tocada.
      expect(await alerts("a")).toEqual(first);
    });

    it("dos corridas en paralelo no duplican (UNIQUE tenantId + dedupeKey)", async () => {
      const c = await contract("a", { endDate: "2026-05-20" });
      await draft("a", c.id, "2026-03-01");
      await Promise.all([run({ tenantIds: [h.seed.a.id] }), run({ tenantIds: [h.seed.a.id] })]);
      const list = await alerts("a");
      expect(list).toHaveLength(2);
      expect(new Set(list.map((a) => a.dedupeKey)).size).toBe(2);
    });

    it("L21-11 · una alerta descartada NO reaparece con la misma severidad y reaparece solo si sube", async () => {
      const c = await contract("a");
      await seedAdjustment(h, "a", c.id, {
        effectivePeriod: "2026-04-01",
        status: "pending_index",
        previousAmount: 40_000_000,
      });
      await run({ tenantIds: [h.seed.a.id] });
      const [alert] = await alerts("a");
      const dismissed = await post("ownerA", `${ALERTS}/${alert!.id}/dismiss`);
      expect(dismissed.status).toBe(200);
      expect(dismissed.body.data).toMatchObject({ id: alert!.id, status: "dismissed" });

      // Mismos dias de anticipacion (cambia el dato, no la severidad): sigue descartada.
      at("2026-03-20T15:00:00Z");
      await run({ tenantIds: [h.seed.a.id] });
      expect(await alerts("a")).toMatchObject([{ status: "dismissed", severity: "warning" }]);

      // El periodo empieza: warning -> critical, y reaparece.
      at("2026-04-01T15:00:00Z");
      expect(await run({ tenantIds: [h.seed.a.id] })).toMatchObject({ reopened: 1 });
      expect(await alerts("a")).toMatchObject([{ status: "open", severity: "critical" }]);
    });

    it("una alerta resuelta cuya condicion vuelve se reabre (sin duplicarse)", async () => {
      const c = await contract("a");
      const id = await draft("a", c.id, "2026-03-01");
      await run({ tenantIds: [h.seed.a.id] });
      await h.migrator.query(
        `UPDATE "Installment" SET "status" = 'void', "voidedAt" = now() WHERE "id" = $1`,
        [id],
      );
      at("2026-03-16T15:00:00Z");
      await run({ tenantIds: [h.seed.a.id] });
      expect(await alerts("a")).toMatchObject([{ status: "resolved" }]);
      await h.migrator.query(
        `UPDATE "Installment" SET "status" = 'draft', "voidedAt" = NULL WHERE "id" = $1`,
        [id],
      );
      at("2026-03-17T15:00:00Z");
      expect(await run({ tenantIds: [h.seed.a.id] })).toMatchObject({ reopened: 1 });
      expect(await alerts("a")).toMatchObject([{ status: "open" }]);
    });

    it("el job ya calcula propietarios sin liquidar y cobertura (GM6-06): sin la condicion, las abiertas pasan a `resolved`", async () => {
      const c = await contract("a");
      // --- GM6-06 --- la mora (GM4-07), los propietarios y la cobertura los calcula el job (ver `management-alerts-gm606.int.test.ts`).
      const [unsettled] = await rows<{ id: string }>(
        `INSERT INTO "Alert" ("tenantId","type","severity","contractId","dedupeKey","data")
         VALUES ($1,'owner_unsettled','warning',$2,$3,$4::jsonb) RETURNING "id"`,
        [
          h.seed.a.id,
          c.id,
          `owner_unsettled:${randomUUID()}:ARS`,
          JSON.stringify({ daysUnsettled: 40, amount: 100, currency: "ARS" }),
        ],
      );
      const [coverage] = await rows<{ id: string }>(
        `INSERT INTO "Alert" ("tenantId","type","severity","dedupeKey","data")
         VALUES ($1,'coverage_deficit','critical','coverage_deficit:ARS',$2::jsonb) RETURNING "id"`,
        [h.seed.a.id, JSON.stringify({ deficitAmount: 5, currency: "ARS" })],
      );
      // --- fin GM6-06 ---
      expect(await run({ tenantIds: [h.seed.a.id] })).toMatchObject({ resolved: 2, created: 0 });
      for (const alert of [unsettled!, coverage!]) {
        expect((await alerts("a", `"id" = '${alert.id}'`))[0]).toMatchObject({
          status: "resolved",
        });
      }
    });
  });

  // =====================================================================================================================
  describe("resumen por email (L21-12, L21-13)", () => {
    it("L21-12 · con alertas nuevas encola UN resumen por tenant y dia local, con solo la etiqueta", async () => {
      const c = await contract("a", { endDate: "2026-05-20" });
      await draft("a", c.id, "2026-03-01");
      const summary = await run({ tenantIds: [h.seed.a.id] });
      expect(summary.digestsEnqueued).toBe(1);
      const jobs = await digestJobs("a");
      expect(jobs).toHaveLength(1);
      expect(jobs[0]).toMatchObject({
        type: "email",
        status: "pending",
        idempotencyKey: `${h.seed.a.id}:${alertsDigestIdempotencyKey(h.seed.a.id, "2026-03-15")}`,
      });
      const payloadRows = await rows<{ payload: unknown }>(
        `SELECT "payload" FROM "OutboxJob" WHERE "id" = $1`,
        [jobs[0]!.id],
      );
      expect(payloadRows[0]?.payload).toEqual({ template: "alerts_digest" });

      // El mismo dia local, otra corrida (con la marca borrada): la clave unica evita un segundo email.
      await resetRunDay("a");
      await run({ tenantIds: [h.seed.a.id] });
      expect(await digestJobs("a")).toHaveLength(1);

      // Otro dia local con alertas criticas abiertas: otro resumen. --- GM6-06 --- el faltante es REAL (un saldo a pagar sin fondos).
      await creditOwner(h, "a", await seedOwnerPerson(h, "a"), 100, "2026-03-10");
      at("2026-03-16T15:00:00Z");
      await run({ tenantIds: [h.seed.a.id] });
      expect(await digestJobs("a")).toHaveLength(2);
    });

    it("sin alertas nuevas ni criticas abiertas no hay email", async () => {
      const c = await contract("a", { endDate: "2026-05-20" }); // info
      await run({ tenantIds: [h.seed.a.id] });
      await h.migrator.query(`DELETE FROM "OutboxJob"`);
      at("2026-03-16T15:00:00Z"); // sin cambios: la alerta no es nueva ni critica
      expect(await run({ tenantIds: [h.seed.a.id] })).toMatchObject({
        created: 0,
        digestsEnqueued: 0,
      });
      expect(await digestJobs("a")).toHaveLength(0);
      expect(c.id).toBeTruthy();
    });

    it("una alerta critica abierta de otro tipo (cobertura, GM6-06) dispara el resumen aunque ya no sea nueva", async () => {
      await creditOwner(h, "a", await seedOwnerPerson(h, "a"), 100, "2026-03-10");
      expect(await run({ tenantIds: [h.seed.a.id] })).toMatchObject({
        created: 1,
        digestsEnqueued: 1,
      });
      await h.migrator.query(`DELETE FROM "OutboxJob"`);
      // Otro dia local: la alerta sigue abierta y critica (no hay alertas nuevas), pero el resumen se vuelve a enviar.
      at("2026-03-16T15:00:00Z");
      expect(await run({ tenantIds: [h.seed.a.id] })).toMatchObject({
        created: 0,
        digestsEnqueued: 1,
      });
    });

    it("L21-13 · con alertDigestEnabled = false no hay email y las alertas siguen en el panel", async () => {
      const c = await contract("a", { endDate: "2026-05-20" });
      await draft("a", c.id, "2026-03-01");
      await setSettings("a", `"alertDigestEnabled" = false`);
      expect(await run({ tenantIds: [h.seed.a.id] })).toMatchObject({
        created: 2,
        digestsEnqueued: 0,
      });
      expect(await digestJobs("a")).toHaveLength(0);
      const list = await get("ownerA", ALERTS);
      expect(list.status).toBe(200);
      expect(list.body.data.total).toBe(2);
    });

    it("cada tenant tiene su clave: el resumen de A no se confunde con el de B", async () => {
      for (const tenant of ["a", "b"] as const) {
        const c = await contract(tenant);
        await draft(tenant, c.id, "2026-03-01");
      }
      await run();
      expect(await digestJobs("a")).toHaveLength(1);
      expect(await digestJobs("b")).toHaveLength(1);
    });
  });

  // =====================================================================================================================
  describe("API: listar, resumen y descartar", () => {
    async function seedMixed() {
      const c = await contract("a", {
        endDate: "2026-05-20",
        lesseeName: "Inquilina Panel Alertas",
      });
      const adjustmentId = await seedAdjustment(h, "a", c.id, {
        effectivePeriod: "2026-03-01",
        status: "pending_index",
        previousAmount: 40_000_000,
      });
      await draft("a", c.id, "2026-03-01", "negative_total");
      await run({ tenantIds: [h.seed.a.id] });
      return { c, adjustmentId };
    }

    it("lista con el contrato y la persona resueltos al leer; contrato de respuesta; mas graves primero", async () => {
      const { c } = await seedMixed();
      const res = await get("ownerA", ALERTS);
      expect(res.status).toBe(200);
      const parsed = AlertListDtoSchema.parse(res.body.data);
      expect(parsed.total).toBe(3);
      expect(parsed.items.map((a) => a.severity)).toEqual(["critical", "warning", "info"]);
      expect(parsed.items[0]).toMatchObject({
        type: "adjustment_pending_index",
        contract: { id: c.id, number: expect.any(Number) },
        person: { id: c.lesseeId, name: "Inquilina Panel Alertas" },
      });
      // Sin tenantId ni dedupeKey.
      expect(JSON.stringify(res.body)).not.toMatch(/tenantId|dedupeKey/);
    });

    it("filtros por estado, tipo y severidad, y paginacion", async () => {
      await seedMixed();
      const byType = await get("adminA", `${ALERTS}?type=contract_ending`);
      expect(byType.body.data.items).toHaveLength(1);
      const bySeverity = await get("adminA", `${ALERTS}?severity=warning`);
      expect(bySeverity.body.data.items.map((a: AlertDto) => a.type)).toEqual([
        "installment_draft",
      ]);
      const byStatus = await get("adminA", `${ALERTS}?status=resolved`);
      expect(byStatus.body.data.total).toBe(0);
      const paged = await get("adminA", `${ALERTS}?page=2&pageSize=2`);
      expect(paged.body.data).toMatchObject({ page: 2, pageSize: 2, total: 3, totalPages: 2 });
      expect(paged.body.data.items).toHaveLength(1);
      expect((await get("adminA", `${ALERTS}?severity=bad`)).status).toBe(422);
      expect((await get("adminA", `${ALERTS}?page=0`)).status).toBe(422);
    });

    it("GET /alerts/summary cuenta solo las abiertas, por severidad y tipo", async () => {
      await seedMixed();
      const res = await get("ownerA", `${ALERTS}/summary`);
      expect(res.status).toBe(200);
      const summary = AlertSummaryDtoSchema.parse(res.body.data);
      expect(summary).toMatchObject({
        total: 3,
        bySeverity: { critical: 1, warning: 1, info: 1 },
        byType: {
          adjustment_pending_index: 1,
          installment_draft: 1,
          contract_ending: 1,
          overdue: 0,
        },
      });
      const first = (await alerts("a", `"type" = 'contract_ending'`))[0]!;
      await post("ownerA", `${ALERTS}/${first.id}/dismiss`);
      const after = AlertSummaryDtoSchema.parse(
        (await get("ownerA", `${ALERTS}/summary`)).body.data,
      );
      expect(after).toMatchObject({ total: 2, bySeverity: { info: 0 } });
    });

    it("descartar: owner y admin pueden; queda en AuditLog sin datos personales; descartar de nuevo es idempotente", async () => {
      await seedMixed();
      const [target] = await alerts("a", `"type" = 'installment_draft'`);
      const res = await post("adminA", `${ALERTS}/${target!.id}/dismiss`);
      expect(res.status).toBe(200);
      AlertDtoSchema.parse(res.body.data);
      expect(res.body.data.status).toBe("dismissed");
      const audit = await rows<{
        action: string;
        entity: string;
        entityId: string;
        userId: string;
        before: unknown;
        after: unknown;
      }>(
        `SELECT "action","entity","entityId","userId","before","after" FROM "AuditLog" WHERE "action" = 'management.alert.dismissed'`,
      );
      expect(audit).toEqual([
        {
          action: "management.alert.dismissed",
          entity: "Alert",
          entityId: target!.id,
          userId: w.userId.adminA,
          before: { status: "open" },
          after: { status: "dismissed", type: "installment_draft", severity: "warning" },
        },
      ]);
      const again = await post("ownerA", `${ALERTS}/${target!.id}/dismiss`);
      expect(again.status).toBe(200);
      expect(again.body.data.status).toBe("dismissed");
      expect(
        await rows(`SELECT 1 FROM "AuditLog" WHERE "action" = 'management.alert.dismissed'`),
      ).toHaveLength(1);
    });

    it("una alerta resuelta no se puede descartar: 409 INVALID_TRANSITION", async () => {
      await seedMixed();
      const [target] = await alerts("a", `"type" = 'contract_ending'`);
      await h.migrator.query(`UPDATE "Alert" SET "status" = 'resolved' WHERE "id" = $1`, [
        target!.id,
      ]);
      const res = await post("ownerA", `${ALERTS}/${target!.id}/dismiss`);
      expect(res.status).toBe(409);
      expect(res.body.code ?? res.body.error?.code).toBe("INVALID_TRANSITION");
    });

    it("roles: el agente no entra (403), sin sesion 401; un id que no existe o mal formado: 404 / 422", async () => {
      await seedMixed();
      const [target] = await alerts("a");
      for (const [method, url] of [
        ["get", ALERTS],
        ["get", `${ALERTS}/summary`],
        ["post", `${ALERTS}/${target!.id}/dismiss`],
      ] as const) {
        expect(
          (await request(h.app)[method](url).set(w.as("agentA"))).status,
          `${method} ${url}`,
        ).toBe(403);
        expect((await request(h.app)[method](url)).status, `${method} ${url}`).toBe(401);
      }
      expect((await post("ownerA", `${ALERTS}/${randomUUID()}/dismiss`)).status).toBe(404);
      expect((await post("ownerA", `${ALERTS}/no-es-un-id/dismiss`)).status).toBe(404);
    });

    it("sin la feature `management` las rutas responden 403", async () => {
      await h.migrator.query(`DELETE FROM "TenantFeature" WHERE "tenantId" = $1`, [h.seed.a.id]);
      expect((await get("ownerA", ALERTS)).status).toBe(403);
    });
  });

  // =====================================================================================================================
  describe("aislamiento (L21-16, SEC-09, SEC-12) y datos personales (SEC-30)", () => {
    it("L21-16 · el job de A no toca a B, y A no ve ni descarta las alertas de B (404)", async () => {
      for (const tenant of ["a", "b"] as const) {
        const c = await contract(tenant, { endDate: "2026-05-20" });
        await draft(tenant, c.id, "2026-03-01");
      }
      at("2026-03-15T15:00:00Z");
      const beforeB = await snapshotTenant(h.migrator, h.seed.b.id);
      await run({ tenantIds: [h.seed.a.id] });
      expect(await alerts("b")).toEqual([]);
      expect(await lastRunOn("b")).toBeNull();
      expect(diffSnapshots(beforeB, await snapshotTenant(h.migrator, h.seed.b.id))).toEqual([]);

      await run({ tenantIds: [h.seed.b.id] });
      const [alertB] = await alerts("b");
      const list = await get("ownerA", ALERTS);
      expect(list.body.data.total).toBe(2);
      expect(JSON.stringify(list.body)).not.toContain(alertB!.id);
      const res = await post("ownerA", `${ALERTS}/${alertB!.id}/dismiss`);
      expect(res.status).toBe(404);
      expect((await alerts("b", `"id" = '${alertB!.id}'`))[0]).toMatchObject({ status: "open" });
      // El resumen de A cuenta solo las suyas.
      expect((await get("ownerA", `${ALERTS}/summary`)).body.data.total).toBe(2);
      expect((await get("ownerB", `${ALERTS}/summary`)).body.data.total).toBe(2);
    });

    it("SEC-30 · Alert.data, el outbox, el AuditLog y los logs no llevan nombres, emails ni documentos de las personas", async () => {
      const NAME = "Zoilo Marcador Alertas";
      const EMAIL = "zoilo.marcador@example.com";
      const c = await contract("a", { endDate: "2026-05-20", lesseeName: NAME });
      await h.migrator.query(
        `UPDATE "Person" SET "emailNorm" = $2, "documentType" = 'cuit', "documentNumber" = '20123456786' WHERE "id" = $1`,
        [c.lesseeId, EMAIL],
      );
      await seedAdjustment(h, "a", c.id, {
        effectivePeriod: "2026-03-01",
        status: "pending_index",
        previousAmount: 40_000_000,
      });
      await draft("a", c.id, "2026-03-01");
      const dismissable = (await run({ tenantIds: [h.seed.a.id] })).created;
      expect(dismissable).toBe(3);
      const [first] = await alerts("a");
      await post("ownerA", `${ALERTS}/${first!.id}/dismiss`);

      const everything = JSON.stringify([
        await rows(`SELECT * FROM "Alert"`),
        await rows(`SELECT * FROM "OutboxJob"`),
        await rows(`SELECT * FROM "AuditLog"`),
        await rows(`SELECT * FROM "ErrorLog"`),
        logs,
      ]);
      for (const secret of [NAME, EMAIL, "20123456786", "Zoilo", "marcador"]) {
        expect(everything.toLowerCase()).not.toContain(secret.toLowerCase());
      }
      // Lo unico que guarda `Alert` de la persona es su id.
      for (const alert of await alerts("a")) {
        expect(Object.keys(alert.data).sort()).not.toContain("name");
        expect(alert.personId).toBe(c.lesseeId);
      }
    });

    it("L21-15 · la base rechaza un Alert.data con un texto o un dato personal (CHECK de claves exactas)", async () => {
      const c = await contract("a");
      const insert = (data: object) =>
        h.migrator.query(
          `INSERT INTO "Alert" ("tenantId","type","severity","contractId","dedupeKey","data")
           VALUES ($1,'contract_ending','info',$2,$3,$4::jsonb)`,
          [h.seed.a.id, c.id, `contract_ending:${randomUUID()}`, JSON.stringify(data)],
        );
      await expect(
        insert({ endDate: "2026-05-20", daysToEnd: 66, lesseeName: "Juan Perez" }),
      ).rejects.toThrow();
      await expect(insert({ endDate: "2026-05-20" })).rejects.toThrow();
      await insert({ endDate: "2026-05-20", daysToEnd: 66 });
    });
  });

  // Evita que `ManagementAlertsSummary` quede sin usar por el compilador y documenta la forma del resumen del job.
  it("el resumen del job lleva solo conteos", async () => {
    const summary: ManagementAlertsSummary = await run();
    expect(Object.values(summary).every((value) => typeof value === "number")).toBe(true);
  });
});
