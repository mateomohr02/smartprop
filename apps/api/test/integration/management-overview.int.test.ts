import { randomUUID } from "node:crypto";
import { ManagementOverviewDtoSchema, type ManagementOverviewDto } from "@smartprop/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import { prepareInventoryWorld, type InventoryWorld } from "../../test-utils/inventory-fixtures.js";
import { enableManagement, type TenantKey } from "./installments-fixtures.js";
import {
  creditOwner,
  seedOwnerPerson,
  seedThirdPartyCash,
} from "./management-alerts-gm606-fixtures.js";
import {
  contractWithIssuedInstallments,
  setAgentsCanCollect,
  type CollectionsContract,
} from "./management-collections-fixtures.js";

/**
 * `GET /api/v1/management/overview` (GM6-06, G1; D48 O-72; FUN-28). Postgres real con RLS, dos tenants (A en
 * America/Argentina/Cordoba, UTC-3, y B en America/Bogota, UTC-5) y el reloj de la prueba. Los numeros estan hechos a mano contra el
 * libro: contrato de agosto con alquiler 50.000.000 (ARS) que vence el 10/08/2026, 0 de punitorios y 6 % de honorarios.
 */

const OVERVIEW = "/api/v1/management/overview";
const PAYMENTS = "/api/v1/management/payments";
const LESSEE_NAME = "Zoila Quispe Resumen";

describe("gestion · resumen GET /overview (GM6-06)", () => {
  let h: AuthHarness;
  let w: InventoryWorld;
  let app: ReturnType<AuthHarness["build"]>["app"];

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
    await enableManagement(h, "a");
    await enableManagement(h, "b");
    await h.migrator.query(`UPDATE "LeaseContract" SET "status" = 'ended'`);
    await h.migrator.query(
      `UPDATE "Installment" SET "status" = 'void', "voidedAt" = now() WHERE "status" = 'draft'`,
    );
    await h.migrator.query(
      `UPDATE "Installment" SET "periodMonth" = '2099-01-01', "dueDate" = '2099-01-10', "interestFromDate" = '2099-01-10'
        WHERE "status" IN ('issued', 'partial')`,
    );
    await h.migrator.query(`DELETE FROM "Alert"`);
    await updateTenant("b", `"timezone" = 'America/Bogota'`);
    await setAgentsCanCollect(h, "a", false);
  });

  const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
    (await h.migrator.query(sql, params)).rows as T[];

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
  const pay = (c: CollectionsContract, amount: number, day: string) =>
    request(app)
      .post(PAYMENTS)
      .set(w.as("ownerA"))
      .set("Idempotency-Key", `key-${randomUUID()}`)
      .send({
        contractId: c.contract.id,
        cashAccountId: c.cashId,
        method: "bank_transfer",
        amount,
        receivedOn: day,
      });
  const overview = async (
    as: "ownerA" | "adminA" | "ownerB" = "ownerA",
  ): Promise<ManagementOverviewDto> => {
    const res = await request(app).get(OVERVIEW).set(w.as(as));
    expect(res.status).toBe(200);
    return ManagementOverviewDtoSchema.parse(res.body.data);
  };
  const insertAlert = (tenant: TenantKey, severity: string, status: string) =>
    h.migrator.query(
      `INSERT INTO "Alert" ("tenantId","type","severity","status","dedupeKey","data")
       VALUES ($1,'coverage_deficit',$2,$3,$4,$5::jsonb)`,
      [
        h.seed[tenant].id,
        severity,
        status,
        `coverage_deficit:${randomUUID()}`,
        JSON.stringify({ deficitAmount: 1, currency: "USD" }),
      ],
    );

  // =====================================================================================================================
  describe("numeros contra el libro (O-72)", () => {
    it("un tenant sin datos devuelve todo en cero (cuotas por estado completas, listas vacias)", async () => {
      h.clock.set("2026-03-15T15:00:00Z");
      expect(await overview()).toEqual({
        asOf: "2026-03-15",
        period: "2026-03-01",
        activeContracts: 0,
        installments: {
          byStatus: { draft: 0, issued: 0, partial: 0, paid: 0, void: 0 },
          byCurrency: [],
        },
        overdue: [],
        toSettle: [],
        criticalAlerts: 0,
      });
    });

    it("cuota emitida y vencida sin cobros: facturado, nada cobrado y deuda vencida del capital", async () => {
      await contract();
      h.clock.set("2026-08-20T15:00:00Z");
      expect(await overview()).toEqual({
        asOf: "2026-08-20",
        period: "2026-08-01",
        activeContracts: 1,
        installments: {
          byStatus: { draft: 0, issued: 1, partial: 0, paid: 0, void: 0 },
          byCurrency: [{ currency: "ARS", billedAmount: 50_000_000, collectedAmount: 0 }],
        },
        overdue: [
          {
            currency: "ARS",
            contracts: 1,
            installments: 1,
            capitalOverdue: 50_000_000,
            lateFeeAccrued: 0,
          },
        ],
        toSettle: [],
        criticalAlerts: 0,
      });
    });

    it("cobro parcial: cuota `partial`, cobrado de capital, deuda restante y a liquidar neto de honorarios", async () => {
      const c = await contract();
      h.clock.set("2026-08-20T15:00:00Z");
      expect((await pay(c, 20_000_000, "2026-08-15")).status).toBe(201);
      const dto = await overview();
      expect(dto.installments).toEqual({
        byStatus: { draft: 0, issued: 0, partial: 1, paid: 0, void: 0 },
        byCurrency: [{ currency: "ARS", billedAmount: 50_000_000, collectedAmount: 20_000_000 }],
      });
      expect(dto.overdue).toEqual([
        {
          currency: "ARS",
          contracts: 1,
          installments: 1,
          capitalOverdue: 30_000_000,
          lateFeeAccrued: 0,
        },
      ]);
      // 20.000.000 menos 6 % de honorarios (1.200.000) quedan a favor del propietario en 2.1.
      expect(dto.toSettle).toEqual([{ currency: "ARS", owners: 1, amount: 18_800_000 }]);
    });

    it("cobro total: la cuota pasa a `paid`, sin deuda vencida", async () => {
      const c = await contract();
      h.clock.set("2026-08-20T15:00:00Z");
      expect((await pay(c, 50_000_000, "2026-08-15")).status).toBe(201);
      const dto = await overview();
      expect(dto.installments.byStatus).toEqual({
        draft: 0,
        issued: 0,
        partial: 0,
        paid: 1,
        void: 0,
      });
      expect(dto.installments.byCurrency).toEqual([
        { currency: "ARS", billedAmount: 50_000_000, collectedAmount: 50_000_000 },
      ]);
      expect(dto.overdue).toEqual([]);
      expect(dto.toSettle).toEqual([{ currency: "ARS", owners: 1, amount: 47_000_000 }]);
    });

    it("las monedas no se mezclan: «a liquidar» suma saldos positivos por moneda y deja afuera los saldos en cero", async () => {
      const [o1, o2, o3] = [
        await seedOwnerPerson(h, "a"),
        await seedOwnerPerson(h, "a"),
        await seedOwnerPerson(h, "a"),
      ];
      await creditOwner(h, "a", o1, 7_000, "2026-03-01", "USD");
      await creditOwner(h, "a", o2, 3_000, "2026-03-02", "USD");
      await creditOwner(h, "a", o3, 900, "2026-03-02", "ARS");
      const dto = await overview();
      expect(dto.toSettle).toEqual([
        { currency: "ARS", owners: 1, amount: 900 },
        { currency: "USD", owners: 2, amount: 10_000 },
      ]);
    });

    it("alertas criticas: cuenta solo las abiertas (no las descartadas, resueltas ni las de otra severidad)", async () => {
      await insertAlert("a", "critical", "open");
      await insertAlert("a", "critical", "open");
      await insertAlert("a", "critical", "dismissed");
      await insertAlert("a", "critical", "resolved");
      await insertAlert("a", "warning", "open");
      await insertAlert("b", "critical", "open");
      expect((await overview("ownerA")).criticalAlerts).toBe(2);
      expect((await overview("ownerB")).criticalAlerts).toBe(1);
    });

    it("un contrato terminado con deuda sigue en mora, pero no cuenta como contrato activo", async () => {
      const c = await contract();
      await h.migrator.query(`UPDATE "LeaseContract" SET "status" = 'ended' WHERE "id" = $1`, [
        c.contract.id,
      ]);
      h.clock.set("2026-08-20T15:00:00Z");
      const dto = await overview();
      expect(dto.activeContracts).toBe(0);
      expect(dto.overdue).toMatchObject([
        { currency: "ARS", contracts: 1, capitalOverdue: 50_000_000 },
      ]);
    });

    it("una cuota anulada figura como `void` y no se factura", async () => {
      const c = await contract();
      h.clock.set("2026-08-20T15:00:00Z");
      await request(app)
        .post(`/api/v1/management/installments/${c.installmentIds[0]!}/void`)
        .set(w.as("ownerA"))
        .send({ reasonCode: "entered_in_error" })
        .expect(200);
      const dto = await overview();
      expect(dto.installments.byStatus.void).toBe(1);
      expect(dto.installments.byCurrency).toEqual([]);
      expect(dto.overdue).toEqual([]);
    });
  });

  // =====================================================================================================================
  describe("dia local del tenant (Tenant.timezone)", () => {
    it("a las 23:30 locales del 31/08 en Cordoba ya es 01/09 en UTC y el resumen sigue en agosto", async () => {
      await contract();
      h.clock.set("2026-09-01T02:30:00Z");
      const dto = await overview();
      expect(dto).toMatchObject({ asOf: "2026-08-31", period: "2026-08-01" });
      expect(dto.installments.byStatus.issued).toBe(1);
      // Tres horas despues, el dia local pasa a septiembre: no hay cuotas de septiembre y la de agosto sigue vencida.
      h.clock.set("2026-09-01T03:00:00Z");
      const next = await overview();
      expect(next).toMatchObject({ asOf: "2026-09-01", period: "2026-09-01" });
      expect(next.installments.byStatus.issued).toBe(0);
      expect(next.overdue).toMatchObject([{ installments: 1, capitalOverdue: 50_000_000 }]);
    });

    it("cada tenant usa su zona: a la misma hora UTC, Bogota todavia esta en el dia anterior", async () => {
      h.clock.set("2026-09-01T03:00:00Z");
      expect((await overview("ownerA")).asOf).toBe("2026-09-01");
      expect((await overview("ownerB")).asOf).toBe("2026-08-31");
    });
  });

  // =====================================================================================================================
  describe("roles y aislamiento", () => {
    it("owner y admin lo ven; el agente (aunque cobre) recibe 403 y sin sesion 401", async () => {
      expect((await request(app).get(OVERVIEW).set(w.as("adminA"))).status).toBe(200);
      expect((await request(app).get(OVERVIEW).set(w.as("agentA"))).status).toBe(403);
      await setAgentsCanCollect(h, "a", true);
      expect((await request(app).get(OVERVIEW).set(w.as("agentA"))).status).toBe(403);
      expect((await request(app).get(OVERVIEW)).status).toBe(401);
      expect((await request(app).get(OVERVIEW).set(w.as("inactiveA"))).status).toBe(401);
    });

    it("no hay escrituras: POST, PUT y DELETE no existen", async () => {
      for (const method of ["post", "put", "patch", "delete"] as const) {
        expect((await request(app)[method](OVERVIEW).set(w.as("ownerA"))).status).toBe(404);
      }
    });

    it("sin la feature `management` responde 403", async () => {
      await h.migrator.query(`DELETE FROM "TenantFeature" WHERE "tenantId" = $1`, [h.seed.a.id]);
      expect((await request(app).get(OVERVIEW).set(w.as("ownerA"))).status).toBe(403);
    });

    it("el resumen de A no incluye nada de B y viceversa; solo importes agregados, sin nombres ni ids de persona", async () => {
      const c = await contract("a");
      h.clock.set("2026-08-20T15:00:00Z");
      expect((await pay(c, 20_000_000, "2026-08-15")).status).toBe(201);
      const ownerB = await seedOwnerPerson(h, "b");
      await seedThirdPartyCash(h, "b", 1, "2026-08-01");
      await creditOwner(h, "b", ownerB, 4_000, "2026-08-02", "USD");
      await insertAlert("b", "critical", "open");

      const a = await overview("ownerA");
      const b = await overview("ownerB");
      expect(a.toSettle).toEqual([{ currency: "ARS", owners: 1, amount: 18_800_000 }]);
      expect(a.criticalAlerts).toBe(0);
      expect(b.toSettle).toEqual([{ currency: "USD", owners: 1, amount: 4_000 }]);
      expect(b.activeContracts).toBe(0);
      expect(b.overdue).toEqual([]);
      expect(b.installments.byCurrency).toEqual([]);
      expect(b.criticalAlerts).toBe(1);

      const raw = JSON.stringify((await request(app).get(OVERVIEW).set(w.as("ownerA"))).body);
      const [person] = await rows<{ name: string }>(`SELECT "name" FROM "Person" WHERE "id" = $1`, [
        c.contract.lesseeId,
      ]);
      for (const leak of [person!.name, LESSEE_NAME, c.contract.lesseeId, ownerB, h.seed.b.id]) {
        expect(raw).not.toContain(leak);
      }
    });
  });
});
