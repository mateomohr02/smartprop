import { ImportPreviewDtoSchema, type ImportSheet } from "@smartprop/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { FakeDocumentStorage } from "../../src/integrations/document-storage/index.js";
import { MANAGEMENT_BASE_PATH } from "../../src/modules/management/index.js";
import { createOutboxRunner, HandlerRegistry } from "../../src/shared/outbox/index.js";
import { withTenantContext } from "../../src/shared/tenancy/index.js";
import {
  buildImportApplier,
  createManagementImportHandler,
  registerManagementImportHandler,
} from "../../src/worker/handlers/management-import.handler.js";
import {
  IMPORT_STUCK_AFTER_MINUTES,
  runManagementSweep,
} from "../../src/worker/jobs/management-sweep.js";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import { buildCsv, type SheetRows } from "../../test-utils/import-fixtures.js";
import { prepareInventoryWorld, type InventoryWorld } from "../../test-utils/inventory-fixtures.js";

/**
 * Importacion de volumen y de larga duracion (correcciones de GM6-09 y de la revision GM6-11): la apertura de una moneda con mas de 100
 * saldos se parte en asientos de hasta 100 movimientos (O-77, BUG-GM609-1); 5.000 filas se aplican sin perder la reserva del job
 * (OBS-GM609-2, NF-07); una importacion abandonada se cierra como `failed`; una aplicacion cancelada o que espera un bloqueo sale
 * limpia; y si el tenant perdio la gestion entre la confirmacion y la aplicacion no se escribe nada. Postgres real con RLS.
 */

const IMPORTS = `${MANAGEMENT_BASE_PATH}/imports`;
const noLog = { info() {}, warn() {}, error() {} };

const dni = (base: number, i: number) => String(base + i);

describe("importacion · volumen, reserva del job y estado de la gestion", () => {
  let h: AuthHarness;
  let w: InventoryWorld;

  beforeAll(async () => {
    h = await startAuthHarness({ poolMax: 12 });
  }, 240_000);
  afterAll(async () => {
    await h?.close();
  });
  beforeEach(async () => {
    await h.reset();
    h.clock.set("2026-11-11T12:00:00Z");
    w = await prepareInventoryWorld(h);
    for (const tenant of ["a", "b"] as const) {
      await h.migrator.query(
        `INSERT INTO "TenantFeature" ("tenantId","featureKey","enabled","source") VALUES ($1,'management',true,'addon')`,
        [h.seed[tenant].id],
      );
    }
    await h.migrator.query(`DELETE FROM "ImportRow"; DELETE FROM "ImportJob";`);
    await h.migrator.query(
      `INSERT INTO "PropertyType" ("slug","name") VALUES ('departamento','Departamento') ON CONFLICT DO NOTHING`,
    );
  });

  const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
    (await h.migrator.query(sql, params)).rows as T[];
  const A = () => h.seed.a.id;

  async function uploadAndConfirm(sheets: SheetRows, filename = "planilla.csv") {
    const up = await request(h.app)
      .post(IMPORTS)
      .set(w.as("ownerA"))
      .attach("file", buildCsv(sheets), { filename, contentType: "application/octet-stream" });
    expect(up.status, up.text.slice(0, 300)).toBe(201);
    const preview = ImportPreviewDtoSchema.parse(up.body.data);
    expect(preview.job.rowsError).toBe(0);
    const confirm = await request(h.app)
      .post(`${IMPORTS}/${preview.job.id}/confirm`)
      .set(w.as("ownerA"))
      .send({});
    expect(confirm.status, confirm.text).toBe(202);
    return preview;
  }

  const registry = (
    options: { lockTimeoutMs?: number; longRunning?: boolean; maxAttempts?: number } = {},
  ) => {
    const deps = {
      sequelize: h.sequelize,
      logger: noLog,
      maxAttempts: options.maxAttempts ?? 3,
      ...(options.lockTimeoutMs !== undefined ? { lockTimeoutMs: options.lockTimeoutMs } : {}),
    };
    const r = new HandlerRegistry();
    if (options.longRunning === false) {
      r.register("management_import", createManagementImportHandler(deps));
    } else {
      registerManagementImportHandler(r, deps);
    }
    return r;
  };
  const work = (
    r: HandlerRegistry,
    config: { leaseMs?: number; heartbeatEveryMs?: number; maxAttempts?: number } = {},
  ) =>
    createOutboxRunner({
      sequelize: h.sequelize,
      registry: r,
      jitter: () => 0,
      config: { maxAttempts: 3, backoffBaseMs: 1_000, backoffMaxMs: 60_000, ...config },
    }).runOnce(h.clock, { tenantIds: [A()] });
  /** El estado del tenant solo lo cambia el superadmin (disparador `tenant_protect_columns`): la siembra lo imita con `app.role`. */
  const setTenantStatus = async (status: string) => {
    await h.migrator.query("BEGIN");
    try {
      await h.migrator.query(`SELECT set_config('app.role', 'superadmin', true)`);
      await h.migrator.query(`UPDATE "Tenant" SET "status" = $2 WHERE "id" = $1`, [A(), status]);
      await h.migrator.query("COMMIT");
    } catch (error) {
      await h.migrator.query("ROLLBACK");
      throw error;
    }
  };
  const jobOf = async (id: string) =>
    (
      await q<{ status: string; failureCode: string | null }>(
        `SELECT "status","failureCode" FROM "ImportJob" WHERE "id" = $1`,
        [id],
      )
    )[0]!;

  const ownerSheets = (arsOwners: number, usdOwners: number): SheetRows => {
    const people: Record<string, string>[] = [];
    const openingOwner: Record<string, string>[] = [];
    const add = (n: number, base: number, currency: string, amount: string) => {
      for (let i = 0; i < n; i += 1) {
        const document = dni(base, i);
        people.push({
          name: `Propietario ${currency} ${String(i)}`,
          kind: "fisica",
          roles: "propietario",
          documentType: "dni",
          documentNumber: document,
        });
        openingOwner.push({
          ownerDocumentType: "dni",
          ownerDocumentNumber: document,
          currency,
          amount,
        });
      }
    };
    add(arsOwners, 20_000_000, "ARS", "1000");
    add(usdOwners, 40_000_000, "USD", "10.50");
    return {
      people,
      opening_owner: openingOwner,
      opening_cash: [
        {
          name: "Banco ARS terceros",
          kind: "banco",
          custody: "terceros",
          currency: "ARS",
          amount: "400000",
          bankName: "Banco Nación",
          accountLast4: "1234",
        },
        {
          name: "Banco USD terceros",
          kind: "banco",
          custody: "terceros",
          currency: "USD",
          amount: "2000",
          bankName: "Banco Nación",
          accountLast4: "5678",
        },
      ],
    };
  };

  /** Asientos de apertura de un trabajo: clave, movimientos y diferencia Debe - Haber de cada uno. */
  const openingOf = (jobId: string) =>
    q<{ idempotencyKey: string; entries: number; debit: string; credit: string }>(
      `SELECT t."idempotencyKey", count(e.*)::int AS "entries",
              COALESCE(sum(e."amount") FILTER (WHERE e."direction" = 'debit'), 0)::text AS "debit",
              COALESCE(sum(e."amount") FILTER (WHERE e."direction" = 'credit'), 0)::text AS "credit"
         FROM "LedgerTransaction" t JOIN "LedgerEntry" e ON e."transactionId" = t."id" AND e."tenantId" = t."tenantId"
        WHERE t."tenantId" = $1 AND t."kind" = 'opening_balance' AND t."sourceId" = $2
        GROUP BY t."id" ORDER BY t."idempotencyKey"`,
      [A(), jobId],
    );
  /** Haber - Debe de `3.1` en una moneda, sumando los asientos de apertura de un trabajo. */
  const equityOf = async (jobId: string, currency: string): Promise<bigint> => {
    const rows = await q<{ net: string | null }>(
      `SELECT sum(CASE e."direction" WHEN 'credit' THEN e."amount" ELSE -e."amount" END)::text AS "net"
         FROM "LedgerEntry" e
         JOIN "LedgerTransaction" t ON t."id" = e."transactionId" AND t."tenantId" = e."tenantId"
         JOIN "LedgerAccount" a ON a."id" = e."accountId" AND a."tenantId" = e."tenantId"
        WHERE t."tenantId" = $1 AND t."sourceId" = $2 AND t."kind" = 'opening_balance'
          AND a."code" = '3.1' AND a."currency" = $3`,
      [A(), jobId, currency],
    );
    return BigInt(rows[0]?.net ?? "0");
  };
  const counts = async () =>
    (
      await q<{ txs: number; entries: number; accounts: number; people: number }>(
        `SELECT (SELECT count(*)::int FROM "LedgerTransaction" WHERE "tenantId" = $1) AS txs,
                (SELECT count(*)::int FROM "LedgerEntry" WHERE "tenantId" = $1) AS entries,
                (SELECT count(*)::int FROM "LedgerAccount" WHERE "tenantId" = $1) AS accounts,
                (SELECT count(*)::int FROM "Person" WHERE "tenantId" = $1) AS people`,
        [A()],
      )
    )[0]!;

  // ===================================================================================================================
  describe("apertura partida en asientos de hasta 100 movimientos (O-77, BUG-GM609-1)", () => {
    it("250 saldos en ARS y 120 en USD: la importacion termina `completed`, cada asiento balancea y el total contra 3.1 es exacto al centavo", async () => {
      const before = await counts();
      const preview = await uploadAndConfirm(ownerSheets(250, 120));
      const summary = await work(registry());
      expect(summary).toMatchObject({ claimed: 1, done: 1, retried: 0, lost: 0 });
      expect(await jobOf(preview.job.id)).toEqual({ status: "completed", failureCode: null });

      const opening = await openingOf(preview.job.id);
      // ARS: 250 saldos + 1 caja = 251 -> 99 + 99 + 53 saldos (+ su 3.1 cada uno); USD: 120 + 1 = 121 -> 99 + 22.
      expect(opening.map((t) => [t.idempotencyKey, t.entries])).toEqual([
        [`import:${preview.job.id}:opening:ARS:1`, 100],
        [`import:${preview.job.id}:opening:ARS:2`, 100],
        [`import:${preview.job.id}:opening:ARS:3`, 54],
        [`import:${preview.job.id}:opening:USD:1`, 100],
        [`import:${preview.job.id}:opening:USD:2`, 23],
      ]);
      for (const tx of opening) {
        expect(tx.entries).toBeLessThanOrEqual(100);
        expect(tx.debit, tx.idempotencyKey).toBe(tx.credit); // cada asiento balancea por si solo
      }
      // Patrimonio (3.1) = caja - saldos de propietarios, escrito a mano en centavos.
      expect(await equityOf(preview.job.id, "ARS")).toBe(40_000_000n - 250n * 100_000n); // 150.000,00
      expect(await equityOf(preview.job.id, "USD")).toBe(200_000n - 120n * 1_050n); // 740,00
      // y la vista previa mostro lo mismo
      const arsBalance = preview.opening.find((o) => o.currency === "ARS");
      const usdBalance = preview.opening.find((o) => o.currency === "USD");
      expect(BigInt(arsBalance!.equity)).toBe(15_000_000n);
      expect(BigInt(usdBalance!.equity)).toBe(74_000n);
      // cada propietario quedo con su saldo en 2.1 (uno por persona: nada se perdio ni se duplico)
      const owners = await q<{ n: number; total: string }>(
        `SELECT count(DISTINCT a."personId")::int AS n,
                sum(CASE e."direction" WHEN 'credit' THEN e."amount" ELSE -e."amount" END)::text AS total
           FROM "LedgerEntry" e JOIN "LedgerAccount" a ON a."id" = e."accountId" AND a."tenantId" = e."tenantId"
          WHERE e."tenantId" = $1 AND a."code" = '2.1'`,
        [A()],
      );
      expect(owners[0]).toEqual({ n: 370, total: String(250n * 100_000n + 120n * 1_050n) });

      // Reintentar no duplica: otro pase del worker no encuentra nada, y aplicar de nuevo es un no-op.
      const after = await counts();
      expect(after.txs - before.txs).toBe(5);
      await work(registry());
      const again = await withTenantContext(h.sequelize, A(), (ctx) =>
        buildImportApplier(h.sequelize, h.clock).applyJob(ctx, preview.job.id),
      );
      expect(again).toEqual({ outcome: "noop", status: "completed" });
      expect(await counts()).toEqual(after);
    }, 240_000);

    it("todo o nada: si falla el segundo asiento de la moneda no queda ni el primero, y el trabajo queda `failed`", async () => {
      const before = await counts();
      const preview = await uploadAndConfirm(ownerSheets(150, 0));
      await h.migrator.query(`
        CREATE FUNCTION zz_fail_second_opening() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'falla de prueba' USING ERRCODE = '23514'; END $$;
        CREATE TRIGGER zz_fail_second_opening BEFORE INSERT ON "LedgerTransaction"
          FOR EACH ROW WHEN (NEW."idempotencyKey" LIKE '%:opening:ARS:2') EXECUTE FUNCTION zz_fail_second_opening();`);
      try {
        await work(registry());
      } finally {
        await h.migrator.query(
          `DROP TRIGGER zz_fail_second_opening ON "LedgerTransaction"; DROP FUNCTION zz_fail_second_opening();`,
        );
      }
      expect(await jobOf(preview.job.id)).toEqual({
        status: "failed",
        failureCode: "ROW_NOT_APPLICABLE",
      });
      expect(await openingOf(preview.job.id)).toEqual([]);
      expect(await counts()).toEqual(before);
    }, 120_000);
  });

  // ===================================================================================================================
  describe("5.000 filas sin perder la reserva del job (OBS-GM609-2, NF-07)", () => {
    function bigSheets(groups: number): SheetRows {
      const people: Record<string, string>[] = [];
      const properties: Record<string, string>[] = [];
      const contracts: Record<string, string>[] = [];
      const lessee: Record<string, string>[] = [];
      const owner: Record<string, string>[] = [];
      const deposit: Record<string, string>[] = [];
      for (let i = 0; i < groups; i += 1) {
        const od = dni(20_000_000, i);
        const ld = dni(30_000_000, i);
        people.push({
          name: `Prop ${i}`,
          kind: "fisica",
          roles: "propietario",
          documentType: "dni",
          documentNumber: od,
        });
        people.push({
          name: `Inq ${i}`,
          kind: "fisica",
          roles: "inquilino",
          documentType: "dni",
          documentNumber: ld,
        });
        properties.push({
          ref: `INM-${i}`,
          address: `Calle ${i} 100`,
          propertyType: "departamento",
          owner1DocumentType: "dni",
          owner1DocumentNumber: od,
          owner1ShareBp: "100",
        });
        contracts.push({
          ref: `CTR-${i}`,
          propertyRef: `INM-${i}`,
          lesseeDocumentType: "dni",
          lesseeDocumentNumber: ld,
          regime: "dnu_70_2023",
          startDate: "2026-03-01",
          endDate: "2028-02-29",
          currency: "ARS",
          baseRentAmount: "500000",
          indexType: "ipc",
          adjustEveryMonths: "3",
          lastAdjustmentOn: "2026-09-01",
          dueDay: "10",
          lateFeeDailyBp: "0,1",
          lateFeeDestination: "propietario",
          adminFeeBp: "6",
          adminFeeBase: "alquiler",
          depositAmount: "500000",
          firstInstallmentPeriod: "",
        });
        for (const month of ["2026-07", "2026-08", "2026-09", "2026-10"]) {
          lessee.push({
            contractRef: `CTR-${i}`,
            periodMonth: month,
            dueDate: `${month}-10`,
            amount: "500000",
          });
        }
        owner.push({
          ownerDocumentType: "dni",
          ownerDocumentNumber: od,
          currency: "ARS",
          amount: "1000",
        });
        deposit.push({ contractRef: `CTR-${i}`, amount: "500000" });
      }
      return {
        people,
        properties,
        contracts,
        opening_lessee: lessee,
        opening_owner: owner,
        opening_deposit: deposit,
      } satisfies Partial<Record<ImportSheet, Record<string, string>[]>>;
    }

    it("5.000 filas se aplican en UN intento aunque tarden mas que la reserva: el latido la renueva y otro runner no lo retoma", async () => {
      const baseline = await q<{ installments: number; contracts: number; people: number }>(
        `SELECT (SELECT count(*)::int FROM "Installment" WHERE "tenantId" = $1 AND "status" = 'issued') AS installments,
                (SELECT count(*)::int FROM "LeaseContract" WHERE "tenantId" = $1 AND "status" = 'active') AS contracts,
                (SELECT count(*)::int FROM "Person" WHERE "tenantId" = $1) AS people`,
        [A()],
      );
      const preview = await uploadAndConfirm(bigSheets(500), "planilla-5000.csv");
      expect(preview.job.rowsTotal).toBe(5_000);
      const leaseMs = 2_000; // la aplicacion tarda decenas de segundos: la reserva original vence muchas veces
      const started = Date.now();
      const summary = await work(registry(), { leaseMs, heartbeatEveryMs: 500 });
      const elapsedMs = Date.now() - started;
      // Informativo (NF-07: 5.000 filas en < 60 s); el tiempo de pared depende de la PC y de la carga: NO se aserta.
      console.info(
        `[NF-07] 5.000 filas aplicadas en ${(elapsedMs / 1000).toFixed(1)} s (${(elapsedMs / 5_000).toFixed(1)} ms por fila)`,
      );
      expect(elapsedMs, "la prueba solo vale si la aplicacion supero la reserva").toBeGreaterThan(
        leaseMs,
      );
      const lastError = (
        await q<{ lastError: string | null }>(
          `SELECT "lastError" FROM "OutboxJob" WHERE "type" = 'management_import'`,
        )
      )[0]?.lastError;
      expect(summary, `lastError: ${String(lastError)}`).toMatchObject({
        claimed: 1,
        done: 1,
        retried: 0,
        failed: 0,
        lost: 0,
      });
      expect(await jobOf(preview.job.id)).toEqual({ status: "completed", failureCode: null });
      const outbox = await q<{ status: string; attempts: number }>(
        `SELECT "status","attempts" FROM "OutboxJob" WHERE "type" = 'management_import'`,
      );
      expect(outbox).toEqual([{ status: "done", attempts: 1 }]); // un solo intento: renovar no consume intentos
      const written = await q<{ installments: number; contracts: number; people: number }>(
        `SELECT (SELECT count(*)::int FROM "Installment" WHERE "tenantId" = $1 AND "status" = 'issued') AS installments,
                (SELECT count(*)::int FROM "LeaseContract" WHERE "tenantId" = $1 AND "status" = 'active') AS contracts,
                (SELECT count(*)::int FROM "Person" WHERE "tenantId" = $1) AS people`,
        [A()],
      );
      expect({
        installments: written[0]!.installments - baseline[0]!.installments,
        contracts: written[0]!.contracts - baseline[0]!.contracts,
        people: written[0]!.people - baseline[0]!.people,
      }).toEqual({ installments: 2_000, contracts: 500, people: 1_000 });
      // la apertura: 500 propietarios + 500 depositos = 1.000 movimientos en 11 asientos
      const opening = await openingOf(preview.job.id);
      expect(opening).toHaveLength(11);
      for (const tx of opening) expect(tx.debit).toBe(tx.credit);
      expect(await equityOf(preview.job.id, "ARS")).toBe(-(500n * 100_000n + 500n * 50_000_000n));
    }, 600_000);
  });

  // ===================================================================================================================
  describe("abandono, cancelacion y bloqueos", () => {
    it("una importacion `confirmed` sin progreso por mas de N minutos pasa a `failed` (INTERNAL_ERROR) y el archivo se puede volver a subir", async () => {
      const sheets = ownerSheets(3, 0);
      const stuck = await uploadAndConfirm(sheets);
      const sweep = () =>
        runManagementSweep(
          { sequelize: h.sequelize, storage: new FakeDocumentStorage(h.clock) },
          h.clock,
          { tenantIds: [A()] },
        );
      // un minuto antes del limite no se toca
      h.clock.advance((IMPORT_STUCK_AFTER_MINUTES - 1) * 60_000);
      expect((await sweep()).imports.failedStuck).toBe(0);
      expect(await jobOf(stuck.job.id)).toEqual({ status: "confirmed", failureCode: null });
      h.clock.advance(2 * 60_000);
      expect((await sweep()).imports.failedStuck).toBe(1);
      expect(await jobOf(stuck.job.id)).toEqual({
        status: "failed",
        failureCode: "INTERNAL_ERROR",
      });
      expect((await sweep()).imports.failedStuck).toBe(0); // idempotente
      const audit = await q<{ action: string }>(
        `SELECT "action" FROM "AuditLog" WHERE "entityId" = $1 AND "action" = 'management.import.failed'`,
        [stuck.job.id],
      );
      expect(audit).toHaveLength(1);
      // El SHA-256 ya no bloquea: se vuelve a subir, confirmar y aplicar.
      const retry = await uploadAndConfirm(sheets);
      await work(registry());
      expect(await jobOf(retry.job.id)).toEqual({ status: "completed", failureCode: null });
      // Si el job del outbox del abandonado llegara a correr despues, no hace nada (ya `failed`).
      expect(await jobOf(stuck.job.id)).toEqual({
        status: "failed",
        failureCode: "INTERNAL_ERROR",
      });
    }, 120_000);

    it("el barrido no toca una aplicacion viva: su fila esta bloqueada por la transaccion que aplica", async () => {
      const live = await uploadAndConfirm(ownerSheets(2, 0));
      h.clock.advance((IMPORT_STUCK_AFTER_MINUTES + 5) * 60_000);
      const holder = await h.pg.connect("migrator");
      try {
        await holder.query("BEGIN");
        await holder.query(`SELECT 1 FROM "ImportJob" WHERE "id" = $1 FOR UPDATE`, [live.job.id]);
        const swept = await runManagementSweep(
          { sequelize: h.sequelize, storage: new FakeDocumentStorage(h.clock) },
          h.clock,
          { tenantIds: [A()] },
        );
        expect(swept.imports.failedStuck).toBe(0);
        expect(swept.tenantErrors).toBe(0);
      } finally {
        await holder.query("ROLLBACK");
        await holder.end();
      }
      expect(await jobOf(live.job.id)).toEqual({ status: "confirmed", failureCode: null });
    }, 120_000);

    it("con `signal` abortada la aplicacion corta y hace rollback: nada escrito y el trabajo sigue `confirmed` para reintentarse", async () => {
      const preview = await uploadAndConfirm(ownerSheets(5, 0));
      const before = await counts();
      const controller = new AbortController();
      controller.abort();
      await expect(
        withTenantContext(h.sequelize, A(), (ctx) =>
          buildImportApplier(h.sequelize, h.clock).applyJob(ctx, preview.job.id, {
            signal: controller.signal,
          }),
        ),
      ).rejects.toMatchObject({ name: "AbortError" });
      expect(await counts()).toEqual(before);
      expect(await jobOf(preview.job.id)).toEqual({ status: "confirmed", failureCode: null });
      // y el reintento sin cancelar lo aplica
      await work(registry());
      expect(await jobOf(preview.job.id)).toEqual({ status: "completed", failureCode: null });
    }, 120_000);

    it("una ejecucion duplicada no se queda esperando el bloqueo de la fila: sale por `lock_timeout`, se reintenta y la espera no consume la conexion", async () => {
      const preview = await uploadAndConfirm(ownerSheets(3, 0));
      const holder = await h.pg.connect("migrator");
      let summary: Awaited<ReturnType<typeof work>>;
      const started = Date.now();
      try {
        await holder.query("BEGIN");
        await holder.query(`SELECT 1 FROM "ImportJob" WHERE "id" = $1 FOR UPDATE`, [
          preview.job.id,
        ]);
        summary = await work(registry({ lockTimeoutMs: 300 }));
      } finally {
        await holder.query("ROLLBACK");
        await holder.end();
      }
      expect(Date.now() - started).toBeLessThan(20_000);
      expect(summary).toMatchObject({ claimed: 1, done: 0, retried: 1 });
      expect(await jobOf(preview.job.id)).toEqual({ status: "confirmed", failureCode: null });
      const [row] = await q<{ attempts: number; lastError: string | null }>(
        `SELECT "attempts","lastError" FROM "OutboxJob" WHERE "type" = 'management_import'`,
      );
      expect(row!.attempts).toBe(1);
      // pasado el backoff, el reintento aplica
      h.clock.advance(5 * 60_000);
      await work(registry());
      expect(await jobOf(preview.job.id)).toEqual({ status: "completed", failureCode: null });
    }, 120_000);
  });

  // ===================================================================================================================
  describe("la gestion tiene que seguir disponible al aplicar (revision GM6-11)", () => {
    const expectFailedWithoutWriting = async (
      jobId: string,
      before: Awaited<ReturnType<typeof counts>>,
    ) => {
      expect(await jobOf(jobId)).toEqual({ status: "failed", failureCode: "STATE_CHANGED" });
      expect(await counts()).toEqual(before);
    };

    it("tenant bloqueado o suspendido entre la confirmacion y la aplicacion: `failed` (STATE_CHANGED) y no se escribe nada", async () => {
      for (const status of ["blocked", "site_suspended", "canceled"]) {
        await h.reset();
        h.clock.set("2026-11-11T12:00:00Z");
        w = await prepareInventoryWorld(h);
        for (const tenant of ["a", "b"] as const) {
          await h.migrator.query(
            `INSERT INTO "TenantFeature" ("tenantId","featureKey","enabled","source") VALUES ($1,'management',true,'addon')`,
            [h.seed[tenant].id],
          );
        }
        await h.migrator.query(
          `INSERT INTO "PropertyType" ("slug","name") VALUES ('departamento','Departamento') ON CONFLICT DO NOTHING`,
        );
        const before = await counts();
        const preview = await uploadAndConfirm(ownerSheets(3, 1));
        await setTenantStatus(status);
        await work(registry());
        await expectFailedWithoutWriting(preview.job.id, before);
      }
    }, 240_000);

    it("sin la feature `management` al aplicar: `failed` (STATE_CHANGED) y no se escribe nada; con `past_due` (mora de 0 a 6 dias) si se aplica", async () => {
      const before = await counts();
      const lost = await uploadAndConfirm(ownerSheets(3, 0));
      await h.migrator.query(
        `DELETE FROM "TenantFeature" WHERE "tenantId" = $1 AND "featureKey" = 'management'`,
        [A()],
      );
      await work(registry());
      await expectFailedWithoutWriting(lost.job.id, before);

      await h.migrator.query(
        `INSERT INTO "TenantFeature" ("tenantId","featureKey","enabled","source") VALUES ($1,'management',true,'addon')`,
        [A()],
      );
      await setTenantStatus("past_due");
      const ok = await uploadAndConfirm(ownerSheets(3, 0), "otra.csv");
      await work(registry());
      expect(await jobOf(ok.job.id)).toEqual({ status: "completed", failureCode: null });
    }, 240_000);
  });
});
