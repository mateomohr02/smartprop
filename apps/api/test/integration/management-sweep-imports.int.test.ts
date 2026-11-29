import { IMPORT_FAILURE_CODES, emptyImportSummary } from "@smartprop/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { FakeDocumentStorage } from "../../src/integrations/document-storage/index.js";
import { InMemoryAdvisoryLocker } from "../../src/worker/advisory-lock.js";
import { runCron } from "../../src/worker/cron.js";
import { runManagementSweep } from "../../src/worker/jobs/management-sweep.js";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import { diffSnapshots, snapshotTenant } from "../../test-utils/isolation-world.js";
import { enableManagement, type TenantKey } from "./installments-fixtures.js";

const NOW = "2026-03-20T12:00:00Z";
const DAY = 86_400_000;

type JobStatus = "validated" | "confirmed" | "completed" | "failed" | "cancelled" | "expired";

interface SeedJob {
  tenant: TenantKey;
  status: JobStatus;
  /** Milisegundos antes de `NOW` en que termino (terminales) o se confirmo. */
  finishedAgo?: number;
  /** Milisegundos respecto de `NOW` en que vence (negativo: ya vencio). Por defecto, dentro de 7 dias. */
  expiresIn?: number;
  rows?: number;
}

/**
 * Barrido de importaciones del job `management-sweep` (GM6-05, L20-16..19, O-73, SEC-34). Postgres real con RLS, dos tenants y el reloj
 * de la prueba. Vence las `validated` pasadas de su `expiresAt` (vaciando `data` al instante), vacia `data` de las `completed` y
 * `failed` a los 7 dias, borra las filas a los 30 y nunca toca lo de otro tenant ni lo que sigue en curso. La parte de documentos
 * (GM2-06) tiene su propia prueba (`management-documents.int.test.ts`).
 */
describe("job management-sweep · importaciones (GM6-05)", () => {
  let h: AuthHarness;
  let storage: FakeDocumentStorage;

  beforeAll(async () => {
    h = await startAuthHarness();
  }, 240_000);
  afterAll(async () => {
    await h?.close();
  });
  beforeEach(async () => {
    await h.reset();
    storage = new FakeDocumentStorage(h.clock);
    h.clock.set(NOW);
    await enableManagement(h, "a");
    await enableManagement(h, "b");
  });

  const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
    (await h.migrator.query(sql, params)).rows as T[];
  const run = (options: { tenantIds?: readonly string[] } = {}) =>
    runManagementSweep({ sequelize: h.sequelize, storage }, h.clock, options);

  /** Importacion sembrada como `migrator` (dueno con BYPASSRLS: pasa los disparadores) con filas con datos personales. */
  async function seedJob(spec: SeedJob): Promise<string> {
    const now = new Date(NOW).getTime();
    const tenantId = h.seed[spec.tenant].id;
    const userId = h.seed[spec.tenant].ownerId;
    const terminal = ["completed", "failed", "cancelled", "expired"].includes(spec.status);
    const confirmed = ["confirmed", "completed", "failed"].includes(spec.status);
    const finishedAt = terminal ? new Date(now - (spec.finishedAgo ?? 0)) : null;
    const expiresAt = new Date(now + (spec.expiresIn ?? 7 * DAY));
    const job = (
      await rows<{ id: string }>(
        `INSERT INTO "ImportJob"
           ("tenantId","status","fileFormat","sizeBytes","fileSha256","rowsTotal","summary","failureCode","expiresAt","createdBy",
            "confirmedBy","confirmedAt","finishedAt","createdAt","updatedAt")
         VALUES ($1,$2,'csv',100,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING "id"`,
        [
          tenantId,
          spec.status,
          crypto.randomUUID().replaceAll("-", "").padEnd(64, "0"),
          spec.rows ?? 0,
          JSON.stringify(emptyImportSummary()),
          spec.status === "failed" ? IMPORT_FAILURE_CODES[0] : null,
          expiresAt,
          userId,
          confirmed ? userId : null,
          confirmed ? new Date(now - (spec.finishedAgo ?? DAY)) : null,
          finishedAt,
          new Date(now - 40 * DAY),
          // Una confirmada acaba de moverse (su aplicacion esta viva): el barrido de abandonadas (O-78) mira `updatedAt`.
          new Date(spec.status === "confirmed" ? now : now - 40 * DAY),
        ],
      )
    )[0]!.id;
    for (let rowNo = 1; rowNo <= (spec.rows ?? 0); rowNo += 1) {
      await h.migrator.query(
        `INSERT INTO "ImportRow" ("tenantId","jobId","sheet","rowNo","status","data")
         VALUES ($1,$2,'people',$3,'valid',$4::jsonb)`,
        [tenantId, job, rowNo, JSON.stringify({ nombre: "Persona Importada", dni: "20111222" })],
      );
    }
    return job;
  }

  const jobState = async (id: string) =>
    (
      await rows<{ status: string; finishedAt: Date | null }>(
        `SELECT "status","finishedAt" FROM "ImportJob" WHERE "id" = $1`,
        [id],
      )
    )[0];
  const rowState = async (id: string) =>
    (
      await rows<{ total: string; withData: string }>(
        `SELECT count(*)::text AS total, count("data")::text AS "withData" FROM "ImportRow" WHERE "jobId" = $1`,
        [id],
      )
    )[0]!;

  describe("vencimiento (L20-17)", () => {
    it("vence la `validated` pasada de su expiracion y vacia `data` al instante; la que aun no vencio queda igual", async () => {
      const past = await seedJob({ tenant: "a", status: "validated", expiresIn: -1000, rows: 3 });
      const edge = await seedJob({ tenant: "a", status: "validated", expiresIn: 0, rows: 2 });
      const future = await seedJob({ tenant: "a", status: "validated", expiresIn: 1000, rows: 2 });

      const summary = await run();
      expect(summary.imports).toMatchObject({ expired: 2, dataCleared: 5, rowsDeleted: 0 });
      expect(summary.tenantErrors).toBe(0);

      for (const id of [past, edge]) {
        const job = await jobState(id);
        expect(job?.status).toBe("expired");
        expect(job?.finishedAt?.toISOString()).toBe("2026-03-20T12:00:00.000Z");
        // Las filas siguen (para mostrar los conteos), pero sin datos personales.
        expect(await rowState(id)).toEqual({ total: expect.any(String), withData: "0" });
      }
      expect(await jobState(future)).toMatchObject({ status: "validated", finishedAt: null });
      expect(await rowState(future)).toEqual({ total: "2", withData: "2" });
    });

    it("una importacion confirmada o en curso no se vence ni pierde datos aunque su `expiresAt` haya pasado", async () => {
      const confirmed = await seedJob({
        tenant: "a",
        status: "confirmed",
        expiresIn: -DAY,
        finishedAgo: DAY,
        rows: 2,
      });
      const summary = await run();
      expect(summary.imports).toEqual({
        expired: 0,
        dataCleared: 0,
        rowsDeleted: 0,
        failedStuck: 0,
      });
      expect((await jobState(confirmed))?.status).toBe("confirmed");
      expect(await rowState(confirmed)).toEqual({ total: "2", withData: "2" });
    });
  });

  describe("retencion de las filas (O-73)", () => {
    it("vacia `data` de `completed` y `failed` a los 7 dias (con el limite incluido) y no antes", async () => {
      const seven = await seedJob({
        tenant: "a",
        status: "completed",
        finishedAgo: 7 * DAY,
        rows: 2,
      });
      const eight = await seedJob({ tenant: "a", status: "failed", finishedAgo: 8 * DAY, rows: 2 });
      const six = await seedJob({
        tenant: "a",
        status: "completed",
        finishedAgo: 7 * DAY - 1000,
        rows: 2,
      });
      const summary = await run();
      expect(summary.imports).toMatchObject({ expired: 0, dataCleared: 4, rowsDeleted: 0 });
      expect(await rowState(seven)).toEqual({ total: "2", withData: "0" });
      expect(await rowState(eight)).toEqual({ total: "2", withData: "0" });
      expect(await rowState(six)).toEqual({ total: "2", withData: "2" });
      // El trabajo conserva su estado y su resumen: solo se vacian las filas.
      expect((await jobState(seven))?.status).toBe("completed");
      expect((await jobState(eight))?.status).toBe("failed");
    });

    it("una `cancelled` que conservara datos (red de seguridad) los pierde en la proxima pasada", async () => {
      const cancelled = await seedJob({
        tenant: "a",
        status: "cancelled",
        finishedAgo: DAY,
        rows: 2,
      });
      expect((await run()).imports.dataCleared).toBe(2);
      expect(await rowState(cancelled)).toEqual({ total: "2", withData: "0" });
    });

    it("borra las filas a los 30 dias (el trabajo queda con sus conteos); antes de eso solo se vacian", async () => {
      const old = await seedJob({
        tenant: "a",
        status: "completed",
        finishedAgo: 30 * DAY,
        rows: 2,
      });
      const older = await seedJob({
        tenant: "a",
        status: "expired",
        finishedAgo: 45 * DAY,
        rows: 1,
      });
      const recent = await seedJob({
        tenant: "a",
        status: "completed",
        finishedAgo: 29 * DAY,
        rows: 2,
      });
      const summary = await run();
      expect(summary.imports.rowsDeleted).toBe(3);
      expect((await rowState(old)).total).toBe("0");
      expect((await rowState(older)).total).toBe("0");
      expect(await rowState(recent)).toEqual({ total: "2", withData: "0" });
      expect((await jobState(old))?.status).toBe("completed");
    });
  });

  describe("idempotencia", () => {
    it("una segunda pasada no encuentra nada que hacer", async () => {
      await seedJob({ tenant: "a", status: "validated", expiresIn: -1000, rows: 2 });
      await seedJob({ tenant: "a", status: "completed", finishedAgo: 9 * DAY, rows: 2 });
      await seedJob({ tenant: "b", status: "completed", finishedAgo: 40 * DAY, rows: 2 });
      const first = await run();
      // Las 2 filas de B de hace 40 dias se vacian y se borran en la misma pasada.
      expect(first.imports).toEqual({ expired: 1, dataCleared: 6, rowsDeleted: 2, failedStuck: 0 });
      const second = await run();
      expect(second.imports).toEqual({
        expired: 0,
        dataCleared: 0,
        rowsDeleted: 0,
        failedStuck: 0,
      });
      expect(second.tenantErrors).toBe(0);
    });

    it("otra replica con el candado `cron:management-sweep`: omite sin error y sin tocar nada", async () => {
      const job = await seedJob({ tenant: "a", status: "validated", expiresIn: -1000, rows: 1 });
      const held = new Set<string>();
      const other = new InMemoryAdvisoryLocker(held);
      const mine = new InMemoryAdvisoryLocker(held);
      const handle = await other.tryAcquire("cron:management-sweep");
      expect(handle).not.toBeNull();
      const task = async () => void (await run());
      expect(await runCron("management-sweep", h.clock, task, { locker: mine })).toEqual({
        ran: false,
        reason: "locked",
      });
      expect((await jobState(job))?.status).toBe("validated");
      await handle!.release();
      expect(await runCron("management-sweep", h.clock, task, { locker: mine })).toEqual({
        ran: true,
      });
      expect((await jobState(job))?.status).toBe("expired");
    });
  });

  describe("aislamiento (SEC-09 / SEC-12 / SEC-34)", () => {
    it("con A solo se barre lo de A: lo de B queda hasta que le toque", async () => {
      const a = await seedJob({ tenant: "a", status: "validated", expiresIn: -1000, rows: 2 });
      const b = await seedJob({ tenant: "b", status: "validated", expiresIn: -1000, rows: 2 });
      const bOld = await seedJob({
        tenant: "b",
        status: "completed",
        finishedAgo: 40 * DAY,
        rows: 2,
      });
      const before = await snapshotTenant(h.migrator, h.seed.b.id);
      await run({ tenantIds: [h.seed.a.id] });
      expect((await jobState(a))?.status).toBe("expired");
      expect(await jobState(b)).toMatchObject({ status: "validated" });
      expect(await rowState(b)).toEqual({ total: "2", withData: "2" });
      expect((await rowState(bOld)).total).toBe("2");
      expect(diffSnapshots(before, await snapshotTenant(h.migrator, h.seed.b.id))).toEqual([]);

      await run();
      expect((await jobState(b))?.status).toBe("expired");
      expect((await rowState(bOld)).total).toBe("0");
    });

    it("barre tambien a un tenant sin la feature `management` (no puede quedar con datos personales sin vaciar)", async () => {
      await h.migrator.query(`DELETE FROM "TenantFeature" WHERE "tenantId" = $1`, [h.seed.a.id]);
      const job = await seedJob({ tenant: "a", status: "validated", expiresIn: -1000, rows: 1 });
      await run();
      expect((await jobState(job))?.status).toBe("expired");
      expect(await rowState(job)).toEqual({ total: "1", withData: "0" });
    });

    it("el fallo de un tenant no frena al otro y el siguiente barrido lo reintenta", async () => {
      const a = await seedJob({ tenant: "a", status: "validated", expiresIn: -1000, rows: 1 });
      const b = await seedJob({ tenant: "b", status: "validated", expiresIn: -1000, rows: 1 });
      await h.migrator.query(
        `ALTER TABLE "ImportJob" ADD CONSTRAINT "sweep_block_b"
           CHECK ("tenantId" <> '${h.seed.b.id}' OR "status" <> 'expired')`,
      );
      try {
        const summary = await run();
        expect(summary.tenantErrors).toBe(1);
        expect((await jobState(a))?.status).toBe("expired");
        expect((await jobState(b))?.status).toBe("validated");
        // Todo o nada por tenant: lo de B no quedo a medias.
        expect(await rowState(b)).toEqual({ total: "1", withData: "1" });
      } finally {
        await h.migrator.query(`ALTER TABLE "ImportJob" DROP CONSTRAINT "sweep_block_b"`);
      }
      expect((await run()).tenantErrors).toBe(0);
      expect((await jobState(b))?.status).toBe("expired");
    });
  });
});
