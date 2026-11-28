import { randomUUID } from "node:crypto";
import {
  RentAdjustmentDetailDtoSchema,
  RentAdjustmentListDtoSchema,
  type RentAdjustmentDetailDto,
} from "@smartprop/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  runAdjustmentsPrepare,
  type AdjustmentsPrepareSummary,
} from "../../src/worker/jobs/adjustments-prepare.js";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import { prepareInventoryWorld, type InventoryWorld } from "../../test-utils/inventory-fixtures.js";
import { outboxRows } from "../../test-utils/outbox.js";

/**
 * Modulo `rent-adjustments` y job `adjustments-prepare` (GM3-05, D47, D48 O-1, O-2, O-17, O-31 a O-35). Postgres real con RLS y dos
 * tenants (A y B; ambos en America/Argentina/Cordoba). Cubre L16-07..23, FUN-17 y FUN-18, los casos de oro CO-01 y CO-02 de punta a
 * punta con los indices cargados (al centavo), la concurrencia (dos aplicaciones a la vez), los roles y el aislamiento basico. La
 * suite generica de aislamiento (SEC-01, SEC-09, SEC-12) la repite `test/isolation` con los casos de `management-cases.ts` y
 * `job-cases.ts`.
 */

const ADJUSTMENTS = "/api/v1/management/adjustments";

type As = "ownerA" | "adminA" | "agentA" | "ownerB";
type Tenant = "a" | "b";

interface ContractOptions {
  index?: "ipc" | "icl";
  every?: number;
  lagMonths?: number;
  lagDays?: number;
  start?: string;
  end?: string;
  rent?: number;
  anchor?: string;
  firstPeriod?: string;
  regime?: "dnu70_2023" | "law27551";
  /** `null`: el inquilino no tiene email. */
  email?: string | null;
  notify?: boolean;
  status?: "active" | "terminated";
}

describe("gestion · ajustes de alquiler por indice (GM3-05)", () => {
  let h: AuthHarness;
  let w: InventoryWorld;

  beforeAll(async () => {
    h = await startAuthHarness();
  }, 240_000);
  afterAll(async () => {
    await h?.close();
  });
  beforeEach(async () => {
    await h.reset();
    w = await prepareInventoryWorld(h);
    for (const tenant of ["a", "b"] as const) {
      await h.migrator.query(
        `INSERT INTO "TenantFeature" ("tenantId","featureKey","enabled","source") VALUES ($1,'management',true,'addon')`,
        [h.seed[tenant].id],
      );
    }
    await h.migrator.query(`DELETE FROM "IndexValue"`);
    // 12:00 locales de Cordoba (UTC-3).
    h.clock.set("2026-03-15T15:00:00Z");
  });

  const get = (as: As, url: string) => request(h.app).get(url).set(w.as(as));
  const post = (as: As, url: string, body: object = {}) =>
    request(h.app).post(url).set(w.as(as)).send(body);

  const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
    (await h.migrator.query(sql, params)).rows as T[];
  const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
    (await rows<T>(sql, params))[0]!;

  // --- datos de prueba -----------------------------------------------------------------------------------------------

  let sequence = 0;

  /** Contrato activo con indice, su inmueble y su inquilino (con email, salvo `email: null`). */
  async function contract(tenant: Tenant, options: ContractOptions = {}): Promise<string> {
    sequence += 1;
    const tenantId = h.seed[tenant].id;
    const index = options.index ?? "ipc";
    const start = options.start ?? "2026-01-01";
    const property = await one<{ id: string }>(
      `INSERT INTO "Property" ("tenantId","propertyTypeId","address") VALUES ($1,$2,$3) RETURNING "id"`,
      [tenantId, h.seed.catalog.propertyTypeId, `Calle Ajuste ${sequence}`],
    );
    const email = options.email === undefined ? `inquilino${sequence}@example.com` : options.email;
    const lessee = await one<{ id: string }>(
      `INSERT INTO "Person" ("tenantId","kind","name","roles","emailNorm")
       VALUES ($1,'natural',$2,ARRAY['lessee'],$3) RETURNING "id"`,
      [tenantId, `Inquilino Ajuste ${sequence}`, email],
    );
    const number =
      Number(
        (
          await one<{ n: string }>(
            `SELECT COALESCE(max("number"), 0)::text AS n FROM "LeaseContract" WHERE "tenantId" = $1`,
            [tenantId],
          )
        ).n,
      ) + 1;
    const terminated = options.status === "terminated";
    // El disparador diferido exige propietarios al 100 % al activar: contrato y titular en la misma transaccion.
    const owner = await one<{ id: string }>(
      `INSERT INTO "Person" ("tenantId","kind","name","roles") VALUES ($1,'natural',$2,ARRAY['owner']) RETURNING "id"`,
      [tenantId, `Titular Ajuste ${sequence}`],
    );
    await h.migrator.query("BEGIN");
    let created: { id: string };
    try {
      created = await one<{ id: string }>(
        `INSERT INTO "LeaseContract"
         ("tenantId","number","propertyId","lesseeId","status","regime","startDate","endDate","currency","baseRentAmount",
          "currentRentAmount","indexType","adjustEveryMonths","indexLagMonths","indexLagDays","dueDay","lateFeeDailyBp",
          "lateFeeDestination","adminFeeBp","adminFeeBase","firstInstallmentPeriod","adjustmentAnchor","notifyLesseeOfAdjustments",
          "activatedAt","activatedBy","terminatedOn","terminationReason")
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'ARS',$9,$9,$10,$11,$12,$13,10,0,'owner',500,'rent',$14,$15,$16,now(),$17,
               ${terminated ? "'2026-02-01'::date, 'other'" : "NULL, NULL"})
       RETURNING "id"`,
        [
          tenantId,
          number,
          property.id,
          lessee.id,
          terminated ? "terminated" : "active",
          options.regime ?? "dnu70_2023",
          start,
          options.end ?? "2027-12-31",
          options.rent ?? 40_000_000,
          index,
          options.every ?? 3,
          options.lagMonths ?? (index === "ipc" ? 2 : 0),
          options.lagDays ?? 0,
          options.firstPeriod ?? `${start.slice(0, 7)}-01`,
          options.anchor ?? start,
          options.notify ?? true,
          h.seed[tenant].ownerId,
        ],
      );
      await h.migrator.query(
        `INSERT INTO "LeaseContractOwner" ("tenantId","contractId","personId","shareBp") VALUES ($1,$2,$3,10000)`,
        [tenantId, created.id, owner.id],
      );
      await h.migrator.query("COMMIT");
    } catch (error) {
      await h.migrator.query("ROLLBACK");
      throw error;
    }
    return created.id;
  }

  async function setIndex(
    series: "ipc" | "icl",
    valueDate: string,
    valueE6: number,
  ): Promise<void> {
    await h.migrator.query(
      `INSERT INTO "IndexValue" ("series","valueDate","valueE6","source") VALUES ($1,$2,$3,'provider')
       ON CONFLICT ("series","valueDate") DO UPDATE SET "valueE6" = EXCLUDED."valueE6"`,
      [series, valueDate, valueE6],
    );
  }

  /** Niveles ilustrativos del IPC de CO-01 (base 100 en noviembre de 2025). */
  async function co01Index(skip: string[] = []): Promise<void> {
    const levels: [string, number][] = [
      ["2025-11-01", 100_000_000],
      ["2025-12-01", 102_500_000],
      ["2026-01-01", 104_550_000],
      ["2026-02-01", 106_118_000],
      ["2026-03-01", 108_665_000],
      ["2026-04-01", 110_947_000],
      ["2026-05-01", 112_944_000],
    ];
    for (const [date, value] of levels)
      if (!skip.includes(date)) await setIndex("ipc", date, value);
  }

  async function setLeadDays(tenant: Tenant, days: number): Promise<void> {
    await h.migrator.query(
      `INSERT INTO "ManagementSettings" ("tenantId","adjustmentLeadDays") VALUES ($1,$2)
       ON CONFLICT ("tenantId") DO UPDATE SET "adjustmentLeadDays" = EXCLUDED."adjustmentLeadDays"`,
      [h.seed[tenant].id, days],
    );
  }

  const prepare = (tenants: Tenant[] = ["a"]): Promise<AdjustmentsPrepareSummary> =>
    runAdjustmentsPrepare({ sequelize: h.sequelize }, h.clock, {
      tenantIds: tenants.map((tenant) => h.seed[tenant].id),
    });

  /** Las sesiones sembradas vencen a los 30 dias reales: para mover el reloj a 2027 o 2028 se extienden. */
  const keepSessionsAlive = (): Promise<unknown> =>
    h.migrator.query(`UPDATE "RefreshToken" SET "expiresAt" = '2030-01-01'`);

  const nextDay = (): void => h.clock.advance(24 * 3_600_000);

  interface AdjustmentRow {
    id: string;
    effectivePeriod: string;
    status: string;
    source: string;
    previousAmount: string;
    newAmount: string | null;
    startIndexDate: string;
    startIndexE6: string | null;
    endIndexDate: string;
    endIndexE6: string | null;
    skipReason: string | null;
    note: string | null;
    noticeSentAt: Date | null;
  }

  const adjustments = (contractId: string) =>
    rows<AdjustmentRow>(
      `SELECT "id", to_char("effectivePeriod",'YYYY-MM-DD') AS "effectivePeriod", "status", "source",
              "previousAmount"::text AS "previousAmount", "newAmount"::text AS "newAmount",
              to_char("startIndexDate",'YYYY-MM-DD') AS "startIndexDate", "startIndexE6"::text AS "startIndexE6",
              to_char("endIndexDate",'YYYY-MM-DD') AS "endIndexDate", "endIndexE6"::text AS "endIndexE6",
              "skipReason", "note", "noticeSentAt"
         FROM "RentAdjustment" WHERE "contractId" = $1 ORDER BY "effectivePeriod"`,
      [contractId],
    );

  const contractRent = (contractId: string) =>
    one<{ rent: string; from: string | null; anchor: string }>(
      `SELECT "currentRentAmount"::text AS rent, to_char("currentRentFrom",'YYYY-MM-DD') AS "from",
              to_char("adjustmentAnchor",'YYYY-MM-DD') AS anchor
         FROM "LeaseContract" WHERE "id" = $1`,
      [contractId],
    );

  /** Inserta un ajuste directamente (como `migrator`): para armar escenarios que el job no produciria. */
  async function insertAdjustment(
    contractId: string,
    tenant: Tenant,
    period: string,
    status: "pending_index" | "proposed" | "applied" | "skipped" | "reverted",
    over: { previous?: number; next?: number | null; start?: number; end?: number } = {},
  ): Promise<string> {
    const next = over.next === undefined ? 44_000_000 : over.next;
    const withLevels = status !== "pending_index" && status !== "skipped";
    return (
      await one<{ id: string }>(
        `INSERT INTO "RentAdjustment"
           ("tenantId","contractId","effectivePeriod","status","previousAmount","newAmount","startIndexDate","startIndexE6",
            "endIndexDate","endIndexE6","skipReason")
         VALUES ($1,$2,$3,$4,$5,$6,'2025-11-01',$7,'2026-02-01',$8,$9) RETURNING "id"`,
        [
          h.seed[tenant].id,
          contractId,
          period,
          status,
          over.previous ?? 40_000_000,
          status === "pending_index" || status === "skipped" ? null : next,
          withLevels ? (over.start ?? 100_000_000) : null,
          withLevels ? (over.end ?? 110_000_000) : null,
          status === "skipped" ? "other" : null,
        ],
      )
    ).id;
  }

  /** Cuota emitida del periodo (asiento A existente en la siembra), con una linea de alquiler. */
  async function issueInstallment(tenant: Tenant, contractId: string, period: string) {
    const tenantId = h.seed[tenant].id;
    const ledger = await one<{ id: string }>(
      `SELECT "id" FROM "LedgerTransaction" WHERE "tenantId" = $1 LIMIT 1`,
      [tenantId],
    );
    await h.migrator.query("BEGIN");
    try {
      const installment = await one<{ id: string }>(
        `INSERT INTO "Installment"
           ("tenantId","contractId","periodMonth","dueDate","status","totalAmount","interestFromDate","issuedAt","issueTransactionId")
         VALUES ($1,$2,$3::date,$3::date + 9,'issued',500000,$3::date + 9,now(),$4) RETURNING "id"`,
        [tenantId, contractId, period, ledger.id],
      );
      await h.migrator.query(
        `INSERT INTO "InstallmentLine" ("tenantId","installmentId","position","kind","description","amount")
         VALUES ($1,$2,1,'rent','Alquiler',500000)`,
        [tenantId, installment.id],
      );
      await h.migrator.query("COMMIT");
    } catch (error) {
      await h.migrator.query("ROLLBACK");
      throw error;
    }
  }

  const detail = async (as: As, id: string): Promise<RentAdjustmentDetailDto> =>
    RentAdjustmentDetailDtoSchema.parse(
      (await get(as, `${ADJUSTMENTS}/${id}`).expect(200)).body.data,
    );

  const indexBody = (start: number, end: number, extra: object = {}) => ({
    expectedStartIndexE6: start,
    expectedEndIndexE6: end,
    ...extra,
  });

  // =====================================================================================================================
  describe("job `adjustments-prepare` (L16-07..10, O-33, O-34)", () => {
    it("L16-07: contrato fuera de la ventana de anticipacion: no se crea nada todavia", async () => {
      const id = await contract("a");
      await co01Index();
      h.clock.set("2026-02-01T15:00:00Z"); // 59 dias antes del 2026-04-01
      await prepare();
      expect(await adjustments(id)).toEqual([]);
    });

    it("L16-08 y L16-09: falta un nivel -> pending_index sin monto; al cargarlo, la proxima corrida lo pasa a proposed", async () => {
      const id = await contract("a");
      await co01Index(["2026-02-01"]);
      const first = await prepare();
      expect(first).toMatchObject({ created: 1, promoted: 0, contractErrors: 0 });
      const [pending] = await adjustments(id);
      expect(pending).toMatchObject({
        effectivePeriod: "2026-04-01",
        status: "pending_index",
        source: "index",
        previousAmount: "40000000",
        newAmount: null,
        startIndexDate: "2025-11-01",
        startIndexE6: null,
        endIndexDate: "2026-02-01",
        endIndexE6: null,
      });

      // El mismo dia no se repite (una corrida por dia local): aunque el indice aparezca, espera a la proxima.
      await setIndex("ipc", "2026-02-01", 106_118_000);
      expect(await prepare()).toMatchObject({ skippedAlreadyRan: 1, created: 0, promoted: 0 });
      expect((await adjustments(id))[0]!.status).toBe("pending_index");

      nextDay();
      expect(await prepare()).toMatchObject({ created: 0, promoted: 1 });
      const [proposed] = await adjustments(id);
      expect(proposed).toMatchObject({
        id: pending!.id,
        status: "proposed",
        newAmount: "42447200",
        startIndexE6: "100000000",
        endIndexE6: "106118000",
      });
    });

    it("L16-10 y CO-01 (ajuste 1): ambos niveles -> proposed con el monto encadenado 42.447.200, no 42.400.000", async () => {
      const id = await contract("a");
      await co01Index();
      expect(await prepare()).toMatchObject({ created: 1 });
      const [adjustment] = await adjustments(id);
      expect(adjustment).toMatchObject({
        effectivePeriod: "2026-04-01",
        status: "proposed",
        previousAmount: "40000000",
        newAmount: "42447200",
        startIndexDate: "2025-11-01",
        startIndexE6: "100000000",
        endIndexDate: "2026-02-01",
        endIndexE6: "106118000",
      });
      // El alquiler NO cambia hasta que una persona lo aplica (O-2).
      expect((await contractRent(id)).rent).toBe("40000000");
    });

    it("es idempotente: otra corrida el mismo dia, o al dia siguiente, no crea ni cambia nada", async () => {
      const id = await contract("a");
      await co01Index();
      await prepare();
      const before = await adjustments(id);
      await prepare();
      nextDay();
      expect(await prepare()).toMatchObject({ created: 0, promoted: 0 });
      expect(await adjustments(id)).toEqual(before);
    });

    it("O-34: con un ajuste sin resolver no se propone el siguiente, aunque su periodo ya este en la ventana", async () => {
      const id = await contract("a");
      await co01Index();
      await prepare();
      h.clock.set("2026-06-20T15:00:00Z"); // 2026-07-01 ya esta dentro de los 30 dias
      expect(await prepare()).toMatchObject({ created: 0 });
      expect((await adjustments(id)).map((a) => a.effectivePeriod)).toEqual(["2026-04-01"]);
    });

    it("O-33: un contrato que empezo a generar cuotas mas tarde no propone ajustes de periodos anteriores", async () => {
      const id = await contract("a", { firstPeriod: "2026-06-01" });
      await co01Index();
      // El 2026-04-01 cae antes del primer periodo con cuota: se saltea. El siguiente de la grilla es el 2026-07-01.
      await prepare();
      expect(await adjustments(id)).toEqual([]);
      h.clock.set("2026-06-20T15:00:00Z");
      await prepare();
      expect((await adjustments(id)).map((a) => a.effectivePeriod)).toEqual(["2026-07-01"]);
    });

    it("CO-02: un contrato que vence el 2028-02-29 no tiene el ajuste de marzo de 2028", async () => {
      const id = await contract("a", {
        index: "icl",
        every: 12,
        regime: "law27551",
        start: "2026-03-01",
        end: "2028-02-29",
        rent: 35_000_000,
      });
      await setIndex("icl", "2026-03-01", 8_123_456);
      await setIndex("icl", "2027-03-01", 9_876_543);
      await keepSessionsAlive();
      h.clock.set("2027-02-10T15:00:00Z");
      await prepare();
      const [first] = await adjustments(id);
      expect(first).toMatchObject({
        effectivePeriod: "2027-03-01",
        status: "proposed",
        newAmount: "42553195",
        startIndexDate: "2026-03-01",
        endIndexDate: "2027-03-01",
      });
      // Aplicado el primero, el siguiente seria 2028-03-01, fuera del plazo: no se crea nunca.
      await post(
        "ownerA",
        `${ADJUSTMENTS}/${first!.id}/apply`,
        indexBody(8_123_456, 9_876_543),
      ).expect(200);
      h.clock.set("2028-01-15T15:00:00Z");
      await setLeadDays("a", 90);
      await prepare();
      expect((await adjustments(id)).map((a) => a.effectivePeriod)).toEqual(["2027-03-01"]);
    });

    it("solo trabaja los contratos activos con indice: uno rescindido no genera ajustes", async () => {
      const id = await contract("a", { status: "terminated" });
      await co01Index();
      await prepare();
      expect(await adjustments(id)).toEqual([]);
    });

    it("H3 · un contrato rescindido genera los ajustes de periodos hasta su mes de rescision (no los posteriores) y se pueden resolver", async () => {
      // Rescindido el 2026-02-01 con ajuste cada mes: febrero (<= rescision) si; marzo en adelante no.
      const id = await contract("a", { status: "terminated", every: 1 });
      await co01Index();
      expect(await prepare()).toMatchObject({ created: 1, contractErrors: 0 });
      const [feb, ...rest] = await adjustments(id);
      expect(feb).toMatchObject({ effectivePeriod: "2026-02-01" });
      expect(rest).toEqual([]);
      // Una segunda corrida no crea nada (idempotente) y el ajuste se puede aplicar (manual: el nivel exacto no importa aca).
      expect(await prepare()).toMatchObject({ created: 0 });
      const applied = await post("ownerA", `${ADJUSTMENTS}/${feb!.id}/apply`, {
        manualAmount: 41_000_000,
        note: "Acuerdo",
      }).expect(200);
      expect(RentAdjustmentDetailDtoSchema.parse(applied.body.data)).toMatchObject({
        status: "applied",
        newAmount: 41_000_000,
      });
      expect((await contractRent(id)).rent).toBe("41000000");
    });

    it("H3 · de un contrato rescindido se omite un ajuste de un periodo <= rescision; uno posterior no se resuelve (422)", async () => {
      const id = await contract("a", { status: "terminated", every: 1 });
      const inside = await insertAdjustment(id, "a", "2026-02-01", "proposed");
      const outside = await insertAdjustment(id, "a", "2026-04-01", "proposed");
      const skipped = await post("ownerA", `${ADJUSTMENTS}/${inside}/skip`, {
        reason: "agreed_no_adjustment",
      }).expect(200);
      expect(RentAdjustmentDetailDtoSchema.parse(skipped.body.data).status).toBe("skipped");
      await post("ownerA", `${ADJUSTMENTS}/${outside}/skip`, { reason: "other" }).expect(422);
      await post("ownerA", `${ADJUSTMENTS}/${outside}/apply`, {
        manualAmount: 41_000_000,
        note: "x",
      }).expect(422);
      expect((await adjustments(id)).map((a) => a.status)).toEqual(["skipped", "proposed"]);
    });

    it("al rescindir, los ajustes abiertos de periodos posteriores pasan a skipped (contract_ending) con AuditLog de solo IDs", async () => {
      const id = await contract("a");
      const kept = await insertAdjustment(id, "a", "2026-02-01", "proposed");
      const afterProposed = await insertAdjustment(id, "a", "2026-04-01", "proposed");
      const afterPending = await insertAdjustment(id, "a", "2026-07-01", "pending_index");
      const other = await contract("b");
      const otherTenant = await insertAdjustment(other, "b", "2026-04-01", "proposed");
      await post("ownerA", `/api/v1/management/contracts/${id}/terminate`, {
        terminatedOn: "2026-03-20",
        reason: "mutual_agreement",
      }).expect(200);
      expect((await adjustments(id)).map((a) => [a.id, a.status, a.skipReason])).toEqual([
        [kept, "proposed", null],
        [afterProposed, "skipped", "contract_ending"],
        [afterPending, "skipped", "contract_ending"],
      ]);
      expect((await adjustments(other))[0]).toMatchObject({ id: otherTenant, status: "proposed" });
      const audit = await rows<{ entityId: string; after: Record<string, unknown> }>(
        `SELECT "entityId", "after" FROM "AuditLog" WHERE "action" = 'management.rent_adjustment.skipped'
          AND "entityId" = ANY($1::uuid[]) ORDER BY "entityId"`,
        [[afterProposed, afterPending]],
      );
      expect(audit).toHaveLength(2);
      for (const row of audit) {
        expect(row.after).toEqual({
          contractId: id,
          skipReason: "contract_ending",
          source: "contract_terminated",
        });
      }
    });

    it("sin la feature `management` o con el tenant suspendido no se toca nada", async () => {
      const id = await contract("a");
      await co01Index();
      await h.migrator.query(`DELETE FROM "TenantFeature" WHERE "tenantId" = $1`, [h.seed.a.id]);
      expect(await prepare()).toMatchObject({ skippedNoFeature: 1, created: 0 });
      expect(await adjustments(id)).toEqual([]);

      await h.migrator.query(
        `INSERT INTO "TenantFeature" ("tenantId","featureKey","enabled","source") VALUES ($1,'management',true,'addon')`,
        [h.seed.a.id],
      );
      // El cambio de estado lo hace el job de suscripciones (`system`): se imita con el rol en la transaccion.
      await h.migrator.query("BEGIN");
      await h.migrator.query(`SELECT set_config('app.role', 'system', true)`);
      await h.migrator.query(`UPDATE "Tenant" SET "status" = 'site_suspended' WHERE "id" = $1`, [
        h.seed.a.id,
      ]);
      await h.migrator.query("COMMIT");
      expect(await prepare()).toMatchObject({ tenants: 0, created: 0 });
      expect(await adjustments(id)).toEqual([]);
    });

    it("el dia es el LOCAL del tenant: cada tenant corre una vez por su dia y se marca `adjustmentsLastRunOn`", async () => {
      await contract("a");
      await co01Index();
      h.clock.set("2026-03-16T01:00:00Z"); // en Cordoba todavia es 2026-03-15
      await prepare();
      const run = () =>
        one<{ day: string | null }>(
          `SELECT to_char("adjustmentsLastRunOn",'YYYY-MM-DD') AS day FROM "ManagementSettings" WHERE "tenantId" = $1`,
          [h.seed.a.id],
        );
      expect((await run()).day).toBe("2026-03-15");
      h.clock.set("2026-03-16T04:00:00Z"); // ya es 2026-03-16 en Cordoba
      expect(await prepare()).toMatchObject({ skippedAlreadyRan: 0 });
      expect((await run()).day).toBe("2026-03-16");
    });

    it("un contrato que falla no frena a los demas del tenant y el dia no se da por hecho (se reintenta)", async () => {
      // ICL con desfase de 31 dias y ancla al final del mes: la ventana queda invertida y el contrato falla.
      const bad = await contract("a", {
        index: "icl",
        every: 1,
        regime: "dnu70_2023",
        start: "2026-03-31",
        lagDays: 31,
      });
      const good = await contract("a");
      await co01Index();
      const summary = await prepare();
      expect(summary).toMatchObject({ contractErrors: 1 });
      expect(await adjustments(bad)).toEqual([]);
      expect((await adjustments(good)).map((a) => a.status)).toEqual(["proposed"]);
      expect(
        (
          await one<{ day: string | null }>(
            `SELECT "adjustmentsLastRunOn"::text AS day FROM "ManagementSettings" WHERE "tenantId" = $1`,
            [h.seed.a.id],
          )
        ).day,
      ).toBeNull();
    });

    it("dos tenants: cada uno trabaja con lo suyo y el otro no cambia (aislamiento basico)", async () => {
      const a = await contract("a");
      const b = await contract("b");
      await co01Index();
      await prepare(["a"]);
      expect((await adjustments(a)).length).toBe(1);
      expect(await adjustments(b)).toEqual([]);
      await prepare(["b"]);
      const rowsB = await adjustments(b);
      expect(rowsB.length).toBe(1);
      expect(
        await rows(`SELECT 1 FROM "RentAdjustment" WHERE "contractId" = $1 AND "tenantId" = $2`, [
          b,
          h.seed.a.id,
        ]),
      ).toEqual([]);
    });
  });

  // =====================================================================================================================
  describe("permisos, feature y aislamiento (L16-22)", () => {
    it("sin sesion: 401; con el agente: 403; sin la feature: 403 FEATURE_NOT_AVAILABLE", async () => {
      const id = await contract("a");
      const adjustment = await insertAdjustment(id, "a", "2026-04-01", "proposed");
      const urls: [string, string][] = [
        ["get", ADJUSTMENTS],
        ["get", `${ADJUSTMENTS}/${adjustment}`],
        ["post", `${ADJUSTMENTS}/${adjustment}/apply`],
        ["post", `${ADJUSTMENTS}/${adjustment}/skip`],
        ["post", `${ADJUSTMENTS}/${adjustment}/revert`],
      ];
      for (const [method, url] of urls) {
        const call = (as?: As) => {
          const req = method === "get" ? request(h.app).get(url) : request(h.app).post(url);
          return as ? req.set(w.as(as)).send({}) : req.send({});
        };
        expect((await call()).status).toBe(401);
        const agent = await call("agentA");
        expect(agent.status).toBe(403);
        expect(agent.body.code).toBe("FORBIDDEN");
      }
      await h.migrator.query(`DELETE FROM "TenantFeature" WHERE "featureKey" = 'management'`);
      for (const [method, url] of urls) {
        const req = method === "get" ? request(h.app).get(url) : request(h.app).post(url);
        const res = await req.set(w.as("ownerA")).send({});
        expect(res.status).toBe(403);
        expect(res.body.code).toBe("FEATURE_NOT_AVAILABLE");
      }
      expect((await adjustments(id))[0]!.status).toBe("proposed");
    });

    it("L16-22: un ajuste de otro tenant responde 404 en todas las rutas y no cambia", async () => {
      const own = await contract("a");
      const foreign = await contract("b");
      const foreignAdjustment = await insertAdjustment(foreign, "b", "2026-04-01", "proposed");
      await setIndex("ipc", "2025-11-01", 100_000_000);
      const before = await adjustments(foreign);
      for (const [method, path, body] of [
        ["get", "", {}],
        ["post", "/apply", indexBody(100_000_000, 110_000_000)],
        ["post", "/skip", { reason: "other" }],
        ["post", "/revert", {}],
      ] as const) {
        const url = `${ADJUSTMENTS}/${foreignAdjustment}${path}`;
        const res = method === "get" ? await get("ownerA", url) : await post("ownerA", url, body);
        expect(res.status, `${method} ${path}`).toBe(404);
        expect(JSON.stringify(res.body)).not.toContain(foreignAdjustment);
      }
      expect(await adjustments(foreign)).toEqual(before);
      // El listado de A no trae nada de B.
      await insertAdjustment(own, "a", "2026-04-01", "proposed");
      const list = RentAdjustmentListDtoSchema.parse(
        (await get("ownerA", ADJUSTMENTS).expect(200)).body.data,
      );
      expect(list.items.every((item) => item.contractId !== foreign)).toBe(true);
      expect(list.items.some((item) => item.contractId === own)).toBe(true);
    });

    it("un ajuste inexistente responde 404, igual que uno de otro tenant", async () => {
      const missing = await get("ownerA", `${ADJUSTMENTS}/${randomUUID()}`).expect(404);
      const foreign = await insertAdjustment(await contract("b"), "b", "2026-04-01", "proposed");
      const other = await get("ownerA", `${ADJUSTMENTS}/${foreign}`).expect(404);
      expect(other.body).toEqual(missing.body);
    });
  });

  // =====================================================================================================================
  describe("listar y vista previa (L16-10, L16-11, FUN-17)", () => {
    it("lista con filtros por estado y contrato, en el contrato de `packages/shared`", async () => {
      const id = await contract("a");
      await insertAdjustment(id, "a", "2026-04-01", "applied");
      await insertAdjustment(id, "a", "2026-07-01", "proposed");
      const all = RentAdjustmentListDtoSchema.parse(
        (await get("adminA", ADJUSTMENTS).expect(200)).body.data,
      );
      expect(all.items.filter((item) => item.contractId === id).map((item) => item.status)).toEqual(
        ["applied", "proposed"],
      );
      const proposed = RentAdjustmentListDtoSchema.parse(
        (await get("adminA", `${ADJUSTMENTS}?status=proposed&contractId=${id}`).expect(200)).body
          .data,
      );
      expect(proposed.items).toHaveLength(1);
      expect(proposed.items[0]).toMatchObject({
        effectivePeriod: "2026-07-01",
        blocksInstallment: false,
      });
      expect(JSON.stringify(proposed)).not.toContain("tenantId");
      await get("adminA", `${ADJUSTMENTS}?status=desconocido`).expect(422);
    });

    it("L16-23: un ajuste sin resolver bloquea la cuota de su periodo apenas el periodo empieza", async () => {
      const id = await contract("a");
      await insertAdjustment(id, "a", "2026-04-01", "proposed");
      const blocks = async () =>
        RentAdjustmentListDtoSchema.parse(
          (await get("ownerA", `${ADJUSTMENTS}?contractId=${id}`).expect(200)).body.data,
        ).items[0]!.blocksInstallment;
      expect(await blocks()).toBe(false); // 2026-03-15
      h.clock.set("2026-04-01T04:00:00Z"); // 01:00 locales del 1 de abril
      expect(await blocks()).toBe(true);
    });

    it("la vista previa muestra niveles, factor, monto anterior y nuevo, y refleja un indice corregido", async () => {
      const id = await contract("a");
      await co01Index();
      await prepare();
      const [adjustment] = await adjustments(id);
      const preview = await detail("ownerA", adjustment!.id);
      expect(preview).toMatchObject({
        status: "proposed",
        previousAmount: 40_000_000,
        newAmount: 42_447_200,
        startIndexE6: 100_000_000,
        endIndexE6: 106_118_000,
        factorE6: 1_061_180,
        isDecrease: false,
        missingIndexValues: [],
        noticeStatus: null,
        currency: "ARS",
      });
      // El superadmin corrige el indice despues de la propuesta: la vista previa usa el valor vigente.
      await setIndex("ipc", "2026-02-01", 107_000_000);
      expect(await detail("ownerA", adjustment!.id)).toMatchObject({
        endIndexE6: 107_000_000,
        newAmount: 42_800_000,
      });
    });

    it("pending_index: la vista previa lista los valores que faltan y no inventa un monto", async () => {
      const id = await contract("a");
      await co01Index(["2026-02-01"]);
      await prepare();
      const [adjustment] = await adjustments(id);
      expect(await detail("ownerA", adjustment!.id)).toMatchObject({
        status: "pending_index",
        newAmount: null,
        startIndexE6: null,
        endIndexE6: null,
        factorE6: null,
        missingIndexValues: [{ series: "ipc", valueDate: "2026-02-01" }],
      });
    });

    it("L16-11: un indice que baja marca la vista previa como baja (factor menor que 1)", async () => {
      const id = await contract("a");
      await insertAdjustment(id, "a", "2026-04-01", "proposed");
      await setIndex("ipc", "2025-11-01", 110_000_000);
      await setIndex("ipc", "2026-02-01", 100_000_000);
      expect(await detail("ownerA", (await adjustments(id))[0]!.id)).toMatchObject({
        isDecrease: true,
        newAmount: 36_363_636,
        factorE6: 909_091,
      });
    });
  });

  // =====================================================================================================================
  describe("aplicar (L16-12..15, L16-17, L16-18, L16-19, O-2, O-32)", () => {
    it("L16-12 y CO-01: aplicar el ajuste 1 y el 2 de punta a punta, al centavo (42.447.200 y 45.177.600)", async () => {
      const id = await contract("a");
      await co01Index();
      await prepare();
      const [first] = await adjustments(id);
      const applied = RentAdjustmentDetailDtoSchema.parse(
        (
          await post(
            "ownerA",
            `${ADJUSTMENTS}/${first!.id}/apply`,
            indexBody(100_000_000, 106_118_000),
          ).expect(200)
        ).body.data,
      );
      expect(applied).toMatchObject({
        status: "applied",
        source: "index",
        previousAmount: 40_000_000,
        newAmount: 42_447_200,
        factorE6: 1_061_180,
        noticeStatus: "queued",
      });
      // El alquiler vigente y el ancla pasan al periodo del ajuste.
      expect(await contractRent(id)).toEqual({
        rent: "42447200",
        from: "2026-04-01",
        anchor: "2026-04-01",
      });

      // Ajuste 2 (julio): la proxima corrida del job lo crea sobre el monto nuevo.
      h.clock.set("2026-06-20T15:00:00Z");
      await prepare();
      const second = (await adjustments(id))[1]!;
      expect(second).toMatchObject({
        effectivePeriod: "2026-07-01",
        status: "proposed",
        previousAmount: "42447200",
        newAmount: "45177600",
        startIndexDate: "2026-02-01",
        startIndexE6: "106118000",
        endIndexDate: "2026-05-01",
        endIndexE6: "112944000",
      });
      await post(
        "ownerA",
        `${ADJUSTMENTS}/${second.id}/apply`,
        indexBody(106_118_000, 112_944_000),
      ).expect(200);
      expect(await contractRent(id)).toEqual({
        rent: "45177600",
        from: "2026-07-01",
        anchor: "2026-07-01",
      });
      // Aplicar un ajuste NO asienta nada en el libro (el asiento de la cuota lo hace el job de cuotas).
      expect(
        await rows(`SELECT 1 FROM "LedgerTransaction" WHERE "sourceId" = $1`, [first!.id]),
      ).toEqual([]);
    });

    it("CO-02: ICL anual, 35.000.000 -> 42.553.195 aplicando por la API", async () => {
      const id = await contract("a", {
        index: "icl",
        every: 12,
        regime: "law27551",
        start: "2026-03-01",
        end: "2028-02-29",
        rent: 35_000_000,
      });
      await setIndex("icl", "2026-03-01", 8_123_456);
      await setIndex("icl", "2027-03-01", 9_876_543);
      await keepSessionsAlive();
      h.clock.set("2027-02-10T15:00:00Z");
      await prepare();
      const [adjustment] = await adjustments(id);
      const preview = await detail("ownerA", adjustment!.id);
      expect(preview).toMatchObject({ newAmount: 42_553_195, factorE6: 1_215_806 });
      const applied = await post(
        "ownerA",
        `${ADJUSTMENTS}/${adjustment!.id}/apply`,
        indexBody(8_123_456, 9_876_543),
      ).expect(200);
      expect(applied.body.data.newAmount).toBe(42_553_195);
      expect(await contractRent(id)).toEqual({
        rent: "42553195",
        from: "2027-03-01",
        anchor: "2027-03-01",
      });
    });

    it("L16-13: si el indice cambio entre la vista previa y la confirmacion, 409 INDEX_CHANGED y nada se aplica", async () => {
      const id = await contract("a");
      await co01Index();
      await prepare();
      const [adjustment] = await adjustments(id);
      await setIndex("ipc", "2026-02-01", 107_000_000); // correccion del superadmin
      const res = await post(
        "ownerA",
        `${ADJUSTMENTS}/${adjustment!.id}/apply`,
        indexBody(100_000_000, 106_118_000),
      ).expect(409);
      expect(res.body.code).toBe("INDEX_CHANGED");
      expect((await adjustments(id))[0]!.status).toBe("proposed");
      expect((await contractRent(id)).rent).toBe("40000000");
      // Se vuelve a mostrar con los valores nuevos y ahi si se aplica.
      const again = await detail("ownerA", adjustment!.id);
      expect(again.endIndexE6).toBe(107_000_000);
      await post(
        "ownerA",
        `${ADJUSTMENTS}/${adjustment!.id}/apply`,
        indexBody(100_000_000, 107_000_000),
      ).expect(200);
      expect((await contractRent(id)).rent).toBe("42800000");
    });

    it("INDEX_MISSING: sin los dos niveles no se aplica por indice (409) pero si a mano (L16-17), con nota", async () => {
      const id = await contract("a");
      await co01Index(["2026-02-01"]);
      await prepare();
      const [adjustment] = await adjustments(id);
      const missing = await post(
        "ownerA",
        `${ADJUSTMENTS}/${adjustment!.id}/apply`,
        indexBody(100_000_000, 106_118_000),
      ).expect(409);
      expect(missing.body.code).toBe("INDEX_MISSING");
      expect((await adjustments(id))[0]!.status).toBe("pending_index");

      const manual = await post("ownerA", `${ADJUSTMENTS}/${adjustment!.id}/apply`, {
        manualAmount: 42_000_000,
        note: "Acuerdo con el inquilino",
      }).expect(200);
      expect(manual.body.data).toMatchObject({
        status: "applied",
        source: "manual",
        newAmount: 42_000_000,
        note: "Acuerdo con el inquilino",
        startIndexE6: null,
        endIndexE6: null,
        factorE6: null,
      });
      expect(await contractRent(id)).toEqual({
        rent: "42000000",
        from: "2026-04-01",
        anchor: "2026-04-01",
      });
    });

    it("L16-11: una baja exige `acknowledgeDecrease` (422) y con la confirmacion se aplica", async () => {
      const id = await contract("a");
      const adjustment = await insertAdjustment(id, "a", "2026-04-01", "proposed");
      await setIndex("ipc", "2025-11-01", 110_000_000);
      await setIndex("ipc", "2026-02-01", 100_000_000);
      const body = indexBody(110_000_000, 100_000_000);
      const refused = await post("ownerA", `${ADJUSTMENTS}/${adjustment}/apply`, body).expect(422);
      expect(refused.body.errors[0].field).toBe("acknowledgeDecrease");
      await post("ownerA", `${ADJUSTMENTS}/${adjustment}/apply`, {
        ...body,
        acknowledgeDecrease: false,
      }).expect(422);
      expect((await adjustments(id))[0]!.status).toBe("proposed");
      const done = await post("ownerA", `${ADJUSTMENTS}/${adjustment}/apply`, {
        ...body,
        acknowledgeDecrease: true,
      }).expect(200);
      expect(done.body.data).toMatchObject({
        status: "applied",
        newAmount: 36_363_636,
        isDecrease: true,
      });
      expect((await contractRent(id)).rent).toBe("36363636");
    });

    it("un monto manual menor que el vigente tambien exige la confirmacion de la baja", async () => {
      const id = await contract("a");
      const adjustment = await insertAdjustment(id, "a", "2026-04-01", "proposed");
      const body = { manualAmount: 39_000_000, note: "Rebaja acordada" };
      expect(
        (await post("ownerA", `${ADJUSTMENTS}/${adjustment}/apply`, body).expect(422)).body
          .errors[0].field,
      ).toBe("acknowledgeDecrease");
      await post("ownerA", `${ADJUSTMENTS}/${adjustment}/apply`, {
        ...body,
        acknowledgeDecrease: true,
      }).expect(200);
      expect((await contractRent(id)).rent).toBe("39000000");
    });

    it("L16-14: con un ajuste anterior sin resolver, 409 ADJUSTMENT_ORDER; resuelto el anterior, se aplica", async () => {
      const id = await contract("a");
      const earlier = await insertAdjustment(id, "a", "2026-04-01", "pending_index");
      const later = await insertAdjustment(id, "a", "2026-07-01", "proposed", {
        previous: 40_000_000,
      });
      await setIndex("ipc", "2026-02-01", 106_118_000);
      await setIndex("ipc", "2026-05-01", 112_944_000);
      const apply = { manualAmount: 45_000_000, note: "Escalonado" };
      const blocked = await post("ownerA", `${ADJUSTMENTS}/${later}/apply`, apply).expect(409);
      expect(blocked.body.code).toBe("ADJUSTMENT_ORDER");
      const skipBlocked = await post("ownerA", `${ADJUSTMENTS}/${later}/skip`, {
        reason: "other",
      }).expect(409);
      expect(skipBlocked.body.code).toBe("ADJUSTMENT_ORDER");
      expect((await adjustments(id)).map((a) => a.status)).toEqual(["pending_index", "proposed"]);

      await post("ownerA", `${ADJUSTMENTS}/${earlier}/apply`, {
        manualAmount: 42_000_000,
        note: "Primero",
      }).expect(200);
      await post("ownerA", `${ADJUSTMENTS}/${later}/apply`, apply).expect(200);
      expect((await adjustments(id)).map((a) => a.status)).toEqual(["applied", "applied"]);
    });

    it("L16-15: con la cuota del periodo ya emitida, 409 ADJUSTMENT_PERIOD_ISSUED; un borrador o una anulada no bloquean", async () => {
      const id = await contract("a");
      const adjustment = await insertAdjustment(id, "a", "2026-04-01", "proposed");
      await setIndex("ipc", "2025-11-01", 100_000_000);
      await setIndex("ipc", "2026-02-01", 106_118_000);
      await issueInstallment("a", id, "2026-04-01");
      const res = await post(
        "ownerA",
        `${ADJUSTMENTS}/${adjustment}/apply`,
        indexBody(100_000_000, 106_118_000),
      ).expect(409);
      expect(res.body.code).toBe("ADJUSTMENT_PERIOD_ISSUED");
      expect((await adjustments(id))[0]!.status).toBe("proposed");
      expect((await contractRent(id)).rent).toBe("40000000");

      // Anulada (void sin emision: un borrador descartado) y la cuota emitida pasa a void: ya no bloquea.
      await h.migrator.query(
        `UPDATE "Installment" SET "status" = 'void', "voidedAt" = now(), "voidTransactionId" = "issueTransactionId"
          WHERE "contractId" = $1`,
        [id],
      );
      await post(
        "ownerA",
        `${ADJUSTMENTS}/${adjustment}/apply`,
        indexBody(100_000_000, 106_118_000),
      ).expect(200);
    });

    it("un ajuste ya resuelto o de un contrato que ya no esta activo no se aplica de nuevo", async () => {
      const id = await contract("a");
      const adjustment = await insertAdjustment(id, "a", "2026-04-01", "proposed");
      await setIndex("ipc", "2025-11-01", 100_000_000);
      await setIndex("ipc", "2026-02-01", 106_118_000);
      await post(
        "ownerA",
        `${ADJUSTMENTS}/${adjustment}/apply`,
        indexBody(100_000_000, 106_118_000),
      ).expect(200);
      const again = await post(
        "ownerA",
        `${ADJUSTMENTS}/${adjustment}/apply`,
        indexBody(100_000_000, 106_118_000),
      ).expect(409);
      expect(again.body.code).toBe("INVALID_TRANSITION");

      const ended = await contract("a", { status: "terminated" });
      const open = await insertAdjustment(ended, "a", "2026-04-01", "proposed");
      await post(
        "ownerA",
        `${ADJUSTMENTS}/${open}/apply`,
        indexBody(100_000_000, 106_118_000),
      ).expect(422);
    });

    it("el cuerpo se valida: las dos formas a la vez, un campo de mas o un monto manual sin nota son 422", async () => {
      const id = await contract("a");
      const adjustment = await insertAdjustment(id, "a", "2026-04-01", "proposed");
      for (const body of [
        {},
        { ...indexBody(100_000_000, 106_118_000), manualAmount: 41_000_000, note: "x" },
        { ...indexBody(100_000_000, 106_118_000), tenantId: h.seed.b.id },
        { manualAmount: 41_000_000 },
        { manualAmount: 0, note: "x" },
        indexBody(0, 106_118_000),
      ]) {
        expect((await post("ownerA", `${ADJUSTMENTS}/${adjustment}/apply`, body)).status).toBe(422);
      }
      expect((await adjustments(id))[0]!.status).toBe("proposed");
    });

    it("el administrador tambien aplica, y la auditoria guarda solo IDs, montos y fechas (SEC-30)", async () => {
      const id = await contract("a");
      const adjustment = await insertAdjustment(id, "a", "2026-04-01", "proposed");
      await setIndex("ipc", "2025-11-01", 100_000_000);
      await setIndex("ipc", "2026-02-01", 106_118_000);
      await post(
        "adminA",
        `${ADJUSTMENTS}/${adjustment}/apply`,
        indexBody(100_000_000, 106_118_000),
      ).expect(200);
      const audit = await rows<{ action: string; userId: string; before: object; after: object }>(
        `SELECT "action", "userId", "before", "after" FROM "AuditLog" WHERE "entityId" = $1`,
        [adjustment],
      );
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        action: "management.rent_adjustment.applied",
        userId: w.userId.adminA,
        after: {
          contractId: id,
          previousAmount: 40_000_000,
          newAmount: 42_447_200,
          noticeQueued: true,
        },
      });
      const text = JSON.stringify(audit);
      expect(text).not.toContain("example.com");
      expect(text).not.toContain("Inquilino");
      expect(text).not.toContain("Calle");
    });

    it("L16-18: el aviso al inquilino con email se encola en la misma transaccion, con solo el id del ajuste", async () => {
      const id = await contract("a");
      const adjustment = await insertAdjustment(id, "a", "2026-04-01", "proposed");
      await setIndex("ipc", "2025-11-01", 100_000_000);
      await setIndex("ipc", "2026-02-01", 106_118_000);
      const res = await post(
        "ownerA",
        `${ADJUSTMENTS}/${adjustment}/apply`,
        indexBody(100_000_000, 106_118_000),
      ).expect(200);
      expect(res.body.data.noticeStatus).toBe("queued");
      // Lo marca el worker despues de enviar, no la aplicacion.
      expect(res.body.data.noticeSentAt).toBeNull();
      const jobs = await outboxRows(h.migrator, `"idempotencyKey" LIKE '%adjustment:%'`);
      expect(jobs).toHaveLength(1);
      expect(jobs[0]).toMatchObject({
        tenantId: h.seed.a.id,
        type: "email",
        status: "pending",
        idempotencyKey: `${h.seed.a.id}:adjustment:${adjustment}:notice`,
      });
      const payload = (
        await one<{ payload: object }>(`SELECT "payload" FROM "OutboxJob" WHERE "id" = $1`, [
          jobs[0]!.id,
        ])
      ).payload;
      expect(payload).toEqual({ template: "rent_adjustment_notice", adjustmentId: adjustment });
      // El outbox no guarda ningun dato personal.
      expect(JSON.stringify(payload)).not.toContain("example.com");
    });

    it("L16-19: sin email del inquilino o con el aviso desactivado no se encola nada y se informa", async () => {
      await setIndex("ipc", "2025-11-01", 100_000_000);
      await setIndex("ipc", "2026-02-01", 106_118_000);
      const noEmail = await contract("a", { email: null });
      const disabled = await contract("a", { notify: false });
      for (const [contractId, expected] of [
        [noEmail, "no_email"],
        [disabled, "disabled"],
      ] as const) {
        const adjustment = await insertAdjustment(contractId, "a", "2026-04-01", "proposed");
        const res = await post(
          "ownerA",
          `${ADJUSTMENTS}/${adjustment}/apply`,
          indexBody(100_000_000, 106_118_000),
        ).expect(200);
        expect(res.body.data).toMatchObject({
          status: "applied",
          noticeStatus: expected,
          noticeSentAt: null,
        });
      }
      expect(await outboxRows(h.migrator, `"idempotencyKey" LIKE '%adjustment:%'`)).toHaveLength(0);
    });

    it("concurrencia: dos aplicaciones a la vez del mismo ajuste dejan UNA aplicada, un aviso y el alquiler una sola vez", async () => {
      const id = await contract("a");
      const adjustment = await insertAdjustment(id, "a", "2026-04-01", "proposed");
      await setIndex("ipc", "2025-11-01", 100_000_000);
      await setIndex("ipc", "2026-02-01", 106_118_000);
      const body = indexBody(100_000_000, 106_118_000);
      const results = await Promise.all([
        post("ownerA", `${ADJUSTMENTS}/${adjustment}/apply`, body),
        post("adminA", `${ADJUSTMENTS}/${adjustment}/apply`, body),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(results.find((r) => r.status === 409)!.body.code).toBe("INVALID_TRANSITION");
      expect(await contractRent(id)).toEqual({
        rent: "42447200",
        from: "2026-04-01",
        anchor: "2026-04-01",
      });
      expect(await outboxRows(h.migrator, `"idempotencyKey" LIKE '%adjustment:%'`)).toHaveLength(1);
      expect(
        await rows(`SELECT 1 FROM "AuditLog" WHERE "entityId" = $1 AND "action" LIKE '%applied'`, [
          adjustment,
        ]),
      ).toHaveLength(1);
    });

    it("concurrencia: aplicar y omitir el mismo ajuste a la vez deja un solo resultado coherente", async () => {
      const id = await contract("a");
      const adjustment = await insertAdjustment(id, "a", "2026-04-01", "proposed");
      await setIndex("ipc", "2025-11-01", 100_000_000);
      await setIndex("ipc", "2026-02-01", 106_118_000);
      const results = await Promise.all([
        post("ownerA", `${ADJUSTMENTS}/${adjustment}/apply`, indexBody(100_000_000, 106_118_000)),
        post("adminA", `${ADJUSTMENTS}/${adjustment}/skip`, { reason: "other" }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      const [row] = await adjustments(id);
      const rent = await contractRent(id);
      if (row!.status === "applied") expect(rent.rent).toBe("42447200");
      else expect(rent.rent).toBe("40000000");
      expect(rent.anchor).toBe("2026-04-01");
    });
  });

  // =====================================================================================================================
  describe("omitir (L16-16, O-32)", () => {
    it("L16-16: omitir con motivo deja el alquiler igual, avanza el ancla y la cuota se podra generar", async () => {
      const id = await contract("a");
      const adjustment = await insertAdjustment(id, "a", "2026-04-01", "proposed");
      const res = await post("ownerA", `${ADJUSTMENTS}/${adjustment}/skip`, {
        reason: "agreed_no_adjustment",
        note: "Se acordo mantener el monto",
      }).expect(200);
      expect(RentAdjustmentDetailDtoSchema.parse(res.body.data)).toMatchObject({
        status: "skipped",
        skipReason: "agreed_no_adjustment",
        note: "Se acordo mantener el monto",
        // Una propuesta omitida conserva el monto que se habia propuesto; el alquiler no cambia.
        newAmount: 44_000_000,
      });
      // O-32: el ancla avanza al omitir; el alquiler vigente no cambia.
      expect(await contractRent(id)).toEqual({
        rent: "40000000",
        from: null,
        anchor: "2026-04-01",
      });
      expect(await outboxRows(h.migrator, `"idempotencyKey" LIKE '%adjustment:%'`)).toHaveLength(0);
      // Resuelto: no se aplica ni se omite de nuevo.
      expect(
        (await post("ownerA", `${ADJUSTMENTS}/${adjustment}/skip`, { reason: "other" }).expect(409))
          .body.code,
      ).toBe("INVALID_TRANSITION");
      expect(
        (
          await post("ownerA", `${ADJUSTMENTS}/${adjustment}/apply`, {
            manualAmount: 41_000_000,
            note: "x",
          }).expect(409)
        ).body.code,
      ).toBe("INVALID_TRANSITION");
    });

    it("tras omitir, el job propone el ajuste siguiente con la ventana desde el periodo omitido (O-32, O-34)", async () => {
      const id = await contract("a");
      await co01Index();
      await prepare();
      const [first] = await adjustments(id);
      await post("ownerA", `${ADJUSTMENTS}/${first!.id}/skip`, {
        reason: "contract_ending",
      }).expect(200);
      h.clock.set("2026-06-20T15:00:00Z");
      await prepare();
      const second = (await adjustments(id))[1]!;
      expect(second).toMatchObject({
        effectivePeriod: "2026-07-01",
        status: "proposed",
        previousAmount: "40000000",
        startIndexDate: "2026-02-01",
        endIndexDate: "2026-05-01",
        // 40.000.000 x 112.944.000 / 106.118.000: la razon de los dos niveles de la ventana (feb -> may), sobre el alquiler vigente.
        newAmount: "42572985",
      });
    });

    it("omitir se valida: motivo obligatorio y de la lista; una nota larga es 422", async () => {
      const id = await contract("a");
      const adjustment = await insertAdjustment(id, "a", "2026-04-01", "proposed");
      for (const body of [
        {},
        { reason: "porque si" },
        { reason: "other", note: "x".repeat(141) },
      ]) {
        await post("ownerA", `${ADJUSTMENTS}/${adjustment}/skip`, body).expect(422);
      }
      expect((await adjustments(id))[0]!.status).toBe("proposed");
    });
  });

  // =====================================================================================================================
  describe("revertir (L16-20, O-31)", () => {
    async function applied(): Promise<{ id: string; adjustment: string }> {
      const id = await contract("a");
      const adjustment = await insertAdjustment(id, "a", "2026-04-01", "proposed");
      await setIndex("ipc", "2025-11-01", 100_000_000);
      await setIndex("ipc", "2026-02-01", 106_118_000);
      await post(
        "ownerA",
        `${ADJUSTMENTS}/${adjustment}/apply`,
        indexBody(100_000_000, 106_118_000),
      ).expect(200);
      return { id, adjustment };
    }

    it("L16-20: revertir un ajuste aplicado cuya cuota no se emitio devuelve el alquiler y el ancla", async () => {
      const { id, adjustment } = await applied();
      expect(await contractRent(id)).toEqual({
        rent: "42447200",
        from: "2026-04-01",
        anchor: "2026-04-01",
      });
      const res = await post("ownerA", `${ADJUSTMENTS}/${adjustment}/revert`).expect(200);
      expect(RentAdjustmentDetailDtoSchema.parse(res.body.data)).toMatchObject({
        status: "reverted",
        discardedDrafts: 0,
        previousAmount: 40_000_000,
        newAmount: 42_447_200,
      });
      expect(await contractRent(id)).toEqual({
        rent: "40000000",
        from: null,
        anchor: "2026-01-01",
      });
      expect(
        await rows(`SELECT 1 FROM "AuditLog" WHERE "entityId" = $1 AND "action" LIKE '%reverted'`, [
          adjustment,
        ]),
      ).toHaveLength(1);
      // O-31: un ajuste revertido es final y cuenta como resuelto.
      expect(
        (await post("ownerA", `${ADJUSTMENTS}/${adjustment}/revert`).expect(409)).body.code,
      ).toBe("INVALID_TRANSITION");
      expect(
        (await post("ownerA", `${ADJUSTMENTS}/${adjustment}/skip`, { reason: "other" }).expect(409))
          .body.code,
      ).toBe("INVALID_TRANSITION");
    });

    it("con la cuota del periodo emitida: 409 ADJUSTMENT_PERIOD_ISSUED y nada cambia", async () => {
      const { id, adjustment } = await applied();
      await issueInstallment("a", id, "2026-04-01");
      const res = await post("ownerA", `${ADJUSTMENTS}/${adjustment}/revert`).expect(409);
      expect(res.body.code).toBe("ADJUSTMENT_PERIOD_ISSUED");
      expect((await adjustments(id))[0]!.status).toBe("applied");
      expect((await contractRent(id)).rent).toBe("42447200");
    });

    it("solo se revierte un ajuste aplicado (propuesto, omitido o pendiente: 409 INVALID_TRANSITION)", async () => {
      const id = await contract("a");
      const proposed = await insertAdjustment(id, "a", "2026-04-01", "proposed");
      const skipped = await insertAdjustment(id, "a", "2026-07-01", "skipped");
      for (const target of [proposed, skipped]) {
        expect(
          (await post("ownerA", `${ADJUSTMENTS}/${target}/revert`).expect(409)).body.code,
        ).toBe("INVALID_TRANSITION");
      }
    });

    it("un ajuste posterior ya aplicado impide revertir el anterior (409 ADJUSTMENT_ORDER)", async () => {
      const id = await contract("a");
      const first = await insertAdjustment(id, "a", "2026-04-01", "proposed");
      await post("ownerA", `${ADJUSTMENTS}/${first}/apply`, {
        manualAmount: 42_000_000,
        note: "Uno",
      }).expect(200);
      const second = await insertAdjustment(id, "a", "2026-07-01", "proposed", {
        previous: 42_000_000,
      });
      await post("ownerA", `${ADJUSTMENTS}/${second}/apply`, {
        manualAmount: 44_000_000,
        note: "Dos",
      }).expect(200);
      const res = await post("ownerA", `${ADJUSTMENTS}/${first}/revert`).expect(409);
      expect(res.body.code).toBe("ADJUSTMENT_ORDER");
      // Revertir el ultimo si se puede, y deja el ancla en el del primero.
      await post("ownerA", `${ADJUSTMENTS}/${second}/revert`).expect(200);
      expect(await contractRent(id)).toEqual({
        rent: "42000000",
        from: "2026-04-01",
        anchor: "2026-04-01",
      });
    });

    it("al revertir se recalculan los ajustes posteriores aun abiertos sobre el monto restaurado", async () => {
      const id = await contract("a");
      const first = await insertAdjustment(id, "a", "2026-04-01", "proposed");
      await co01Index();
      await post(
        "ownerA",
        `${ADJUSTMENTS}/${first}/apply`,
        indexBody(100_000_000, 106_118_000),
      ).expect(200);
      // El siguiente (julio) ya esta propuesto sobre 42.447.200.
      const next = await insertAdjustment(id, "a", "2026-07-01", "proposed", {
        previous: 42_447_200,
        next: 45_177_600,
        start: 106_118_000,
        end: 112_944_000,
      });
      await post("ownerA", `${ADJUSTMENTS}/${first}/revert`).expect(200);
      const [, rebased] = await adjustments(id);
      expect(rebased).toMatchObject({
        id: next,
        status: "proposed",
        previousAmount: "40000000",
        newAmount: "42572985",
        startIndexDate: "2026-02-01",
        endIndexDate: "2026-05-01",
      });
    });
  });
});
