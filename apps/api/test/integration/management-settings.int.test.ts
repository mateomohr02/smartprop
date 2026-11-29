import { MANAGEMENT_SETTINGS_DEFAULTS, ManagementSettingsDtoSchema } from "@smartprop/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  findUngatedManagementRoutes,
  listManagementRoutes,
  MANAGEMENT_BASE_PATH,
  MANAGEMENT_AUDIT_ACTIONS,
} from "../../src/modules/management/index.js";
import {
  ManagementSequenceOverflowError,
  createManagementNumbering,
} from "../../src/modules/management-settings/index.js";
import { withSystemContext, withTenantContext } from "../../src/shared/tenancy/index.js";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import { prepareInventoryWorld, type InventoryWorld } from "../../test-utils/inventory-fixtures.js";

/**
 * Router raiz de gestion (`/api/v1/management`) y modulo `management-settings` (GM1-04, D47). Postgres real con RLS y dos
 * tenants (A y B). Cubre: la feature `management` (403 sin ella, 200 con ella), los roles (lee `owner` y `admin`; escribe
 * `owner`), la validacion, la auditoria sin datos personales, el aislamiento entre tenants y la numeracion sin saltos
 * (`nextNumber`: secuencial, por tenant y por nombre, sin consumir en un rollback, sin duplicados en concurrencia).
 */
describe("gestion · router raiz y ajustes (GM1-04)", () => {
  let h: AuthHarness;
  let w: InventoryWorld;
  let app: ReturnType<AuthHarness["build"]>["app"];
  let registry: ReturnType<AuthHarness["build"]>["registry"];

  beforeAll(async () => {
    h = await startAuthHarness();
  }, 240_000);
  afterAll(async () => {
    await h?.close();
  });
  beforeEach(async () => {
    await h.reset();
    w = await prepareInventoryWorld(h);
    // La siembra comun deja ajustes y la numeracion `receipt` en 1 para A y B (fixtures de GM1-02): esta suite parte de cero
    // para verificar la creacion por defecto y la numeracion desde 1.
    await h.migrator.query(`DELETE FROM "ManagementSettings"; DELETE FROM "ManagementSequence";`);
    // La app real (`createApp`) ya monta el router de gestion: sin rutas extra.
    ({ app, registry } = h.build());
  });

  const SETTINGS = `${MANAGEMENT_BASE_PATH}/settings`;
  const enable = (tenant: "a" | "b"): Promise<unknown> =>
    h.migrator.query(
      `INSERT INTO "TenantFeature" ("tenantId","featureKey","enabled","source") VALUES ($1,'management',true,'addon')`,
      [h.seed[tenant].id],
    );
  const settingsRows = async (tenant: "a" | "b") =>
    (
      await h.migrator.query(`SELECT * FROM "ManagementSettings" WHERE "tenantId" = $1`, [
        h.seed[tenant].id,
      ])
    ).rows as Record<string, unknown>[];

  describe("registro de rutas (esqueleto de SEC-35)", () => {
    it("todas las rutas de gestion pasan por requireFeature('management') y por la suscripcion", () => {
      expect(findUngatedManagementRoutes(registry)).toEqual([]);
      const routes = listManagementRoutes(registry);
      // Lista exacta (el orden de registro no importa: se comparan ordenadas).
      expect(routes.map((r) => `${r.method.toUpperCase()} ${r.path}`).sort()).toEqual(
        [
          // GM2-05 leases
          "GET /api/v1/management/contracts",
          "POST /api/v1/management/contracts",
          "GET /api/v1/management/contracts/:id",
          "PUT /api/v1/management/contracts/:id",
          "DELETE /api/v1/management/contracts/:id",
          "PUT /api/v1/management/contracts/:id/owners",
          "PUT /api/v1/management/contracts/:id/guarantors",
          "PUT /api/v1/management/contracts/:id/line-templates",
          "POST /api/v1/management/contracts/:id/activate",
          "POST /api/v1/management/contracts/:id/terminate",
          "POST /api/v1/management/contracts/:id/deposit/receive",
          "POST /api/v1/management/contracts/:id/deposit/return",
          // --- GM3-05 rent-adjustments ---
          "GET /api/v1/management/adjustments",
          "GET /api/v1/management/adjustments/:id",
          "POST /api/v1/management/adjustments/:id/apply",
          "POST /api/v1/management/adjustments/:id/skip",
          "POST /api/v1/management/adjustments/:id/revert",
          // --- fin GM3-05 ---
          // --- GM3-06 management-alerts ---
          "GET /api/v1/management/alerts",
          "GET /api/v1/management/alerts/summary",
          "POST /api/v1/management/alerts/:id/dismiss",
          // --- fin GM3-06 ---
          // --- GM6-03 management-imports ---
          "GET /api/v1/management/imports/template",
          "POST /api/v1/management/imports",
          "GET /api/v1/management/imports/:id",
          "GET /api/v1/management/imports/:id/rows",
          "POST /api/v1/management/imports/:id/cancel",
          // --- fin GM6-03 ---
          // --- GM6-04 ---
          "POST /api/v1/management/imports/:id/confirm",
          // --- fin GM6-04 ---
          // GM2-06 documents
          "GET /api/v1/management/documents",
          "POST /api/v1/management/documents",
          "DELETE /api/v1/management/documents/:id",
          "GET /api/v1/management/documents/:id/link",
          // --- GM3-04 installments ---
          "GET /api/v1/management/installments",
          "GET /api/v1/management/installments/:id",
          "PUT /api/v1/management/installments/:id/lines",
          "POST /api/v1/management/installments/:id/issue",
          "POST /api/v1/management/installments/:id/void",
          // --- fin GM3-04 ---
          "GET /api/v1/management/ledger/transactions",
          "GET /api/v1/management/ledger/transactions/:id",
          "GET /api/v1/management/ledger/trial-balance",
          "GET /api/v1/management/people",
          "POST /api/v1/management/people",
          "GET /api/v1/management/people/:id",
          "PUT /api/v1/management/people/:id",
          "POST /api/v1/management/people/:id/archive",
          "POST /api/v1/management/people/:id/unarchive",
          "POST /api/v1/management/people/from-contact/:contactId",
          "GET /api/v1/management/properties/:propertyId/owners",
          "PUT /api/v1/management/properties/:propertyId/owners",
          "GET /api/v1/management/properties/managed",
          `GET ${SETTINGS}`,
          `PUT ${SETTINGS}`,
          // --- GM4 cobranzas, recibos, cajas, deuda y cuentas corrientes ---
          "GET /api/v1/management/cash-accounts",
          "POST /api/v1/management/cash-accounts",
          "PUT /api/v1/management/cash-accounts/:id",
          "GET /api/v1/management/cash-accounts/:id/movements",
          "GET /api/v1/management/contracts/:id/debt",
          "GET /api/v1/management/ledger/statements/lessee/:contractId",
          "GET /api/v1/management/ledger/statements/owner/:personId",
          "GET /api/v1/management/payments",
          "POST /api/v1/management/payments",
          "GET /api/v1/management/payments/:id",
          "POST /api/v1/management/payments/:id/reverse",
          "GET /api/v1/management/payments/:id/receipt",
          "GET /api/v1/management/receipts/:id/pdf",
          // --- fin GM4 ---
          // --- GM5-05 ---
          "POST /api/v1/management/cash/transfers",
          "GET /api/v1/management/cash/transfers",
          "POST /api/v1/management/cash/transfers/:id/reverse",
          "GET /api/v1/management/cash/coverage",
          // --- fin GM5-05 ---
          // --- GM5-06 reportes ---
          "GET /api/v1/management/reports/delinquency",
          "GET /api/v1/management/reports/active-contracts",
          "GET /api/v1/management/reports/ledger.csv",
          // --- fin GM5-06 ---
          // --- GM5-04 liquidaciones a propietarios ---
          "GET /api/v1/management/owners/:personId/pending",
          "GET /api/v1/management/settlements",
          "POST /api/v1/management/settlements",
          "GET /api/v1/management/settlements/:id",
          "PUT /api/v1/management/settlements/:id/exclusions",
          "POST /api/v1/management/settlements/:id/issue",
          "POST /api/v1/management/settlements/:id/pay",
          "POST /api/v1/management/settlements/:id/void",
          "POST /api/v1/management/settlements/:id/reverse-payment",
          "POST /api/v1/management/settlements/:id/resend-email",
          "GET /api/v1/management/settlements/:id/pdf",
          // --- fin GM5-04 ---
          // --- GM5-03 gastos ---
          "GET /api/v1/management/expenses",
          "POST /api/v1/management/expenses",
          "GET /api/v1/management/expenses/:id",
          "POST /api/v1/management/expenses/:id/pay",
          "POST /api/v1/management/expenses/:id/void",
          // --- fin GM5-03 ---
          // --- GM6-06 ---
          "GET /api/v1/management/overview",
          // --- fin GM6-06 ---
        ].sort(),
      );
      for (const route of routes) {
        expect(route.feature).toBe("management");
        expect(route.subscription).toBe("required");
      }
    });
  });

  describe("PATCH /settings no existe", () => {
    it("responde 404 aunque el owner tenga la feature (la edicion es solo PUT)", async () => {
      await enable("a");
      await request(app)
        .patch(SETTINGS)
        .set(w.as("ownerA"))
        .send({ agentsCanCollect: true })
        .expect(404);
      expect(await settingsRows("a")).toEqual([]);
    });
  });

  describe("sin la feature `management`", () => {
    it("GET y PUT responden 403 FEATURE_NOT_AVAILABLE y no crean la fila", async () => {
      for (const send of [
        () => request(app).get(SETTINGS).set(w.as("ownerA")),
        () => request(app).put(SETTINGS).set(w.as("ownerA")).send({ agentsCanCollect: true }),
      ]) {
        const res = await send().expect(403);
        expect(res.body.code).toBe("FEATURE_NOT_AVAILABLE");
      }
      expect(await settingsRows("a")).toEqual([]);
    });

    it("habilitarla en B no la habilita en A", async () => {
      await enable("b");
      await request(app).get(SETTINGS).set(w.as("ownerB")).expect(200);
      const denied = await request(app).get(SETTINGS).set(w.as("ownerA")).expect(403);
      expect(denied.body.code).toBe("FEATURE_NOT_AVAILABLE");
    });
  });

  describe("con la feature", () => {
    beforeEach(async () => {
      await enable("a");
      await enable("b");
    });

    it("GET crea la fila con los valores por defecto y responde el DTO del contrato (sin tenantId)", async () => {
      expect(await settingsRows("a")).toHaveLength(0);
      const res = await request(app).get(SETTINGS).set(w.as("ownerA")).expect(200);
      expect(res.body.status).toBe("success");
      expect(ManagementSettingsDtoSchema.parse(res.body.data)).toEqual({
        ...MANAGEMENT_SETTINGS_DEFAULTS,
        alertsLastRunOn: null,
        adjustmentsLastRunOn: null,
      });
      expect(JSON.stringify(res.body)).not.toContain(h.seed.a.id);
      expect(await settingsRows("a")).toHaveLength(1);
      // Repetir no duplica.
      await request(app).get(SETTINGS).set(w.as("ownerA")).expect(200);
      expect(await settingsRows("a")).toHaveLength(1);
    });

    it("el admin lee; el agente recibe 403 FORBIDDEN", async () => {
      await request(app).get(SETTINGS).set(w.as("adminA")).expect(200);
      const denied = await request(app).get(SETTINGS).set(w.as("agentA")).expect(403);
      expect(denied.body.code).toBe("FORBIDDEN");
    });

    it("solo el owner edita: admin y agente reciben 403 FORBIDDEN y nada cambia", async () => {
      for (const user of ["adminA", "agentA"] as const) {
        const res = await request(app)
          .put(SETTINGS)
          .set(w.as(user))
          .send({ agentsCanCollect: true })
          .expect(403);
        expect(res.body.code).toBe("FORBIDDEN");
      }
      expect(await settingsRows("a")).toEqual([]);
    });

    it("PUT (parcial) actualiza solo los campos enviados y devuelven el DTO completo", async () => {
      const put = await request(app)
        .put(SETTINGS)
        .set(w.as("ownerA"))
        .send({ receiptPointOfSale: 7, agentsCanCollect: true })
        .expect(200);
      expect(put.body.data).toMatchObject({
        receiptPointOfSale: 7,
        agentsCanCollect: true,
        unsettledOwnerAlertDays: 40,
        alertDigestEnabled: true,
      });
      const second = await request(app)
        .put(SETTINGS)
        .set(w.as("ownerA"))
        .send({ adjustmentLeadDays: 15 })
        .expect(200);
      expect(second.body.data).toMatchObject({ receiptPointOfSale: 7, adjustmentLeadDays: 15 });
      const read = await request(app).get(SETTINGS).set(w.as("adminA")).expect(200);
      expect(read.body.data).toEqual(second.body.data);
    });

    it("rechaza lo invalido con 422 VALIDATION_ERROR y no toca la fila", async () => {
      await request(app).get(SETTINGS).set(w.as("ownerA")).expect(200);
      const bodies = [
        {},
        { receiptPointOfSale: 0 },
        { receiptPointOfSale: 10000 },
        { unsettledOwnerAlertDays: 366 },
        { contractEndAlertDays: 1.5 },
        { adjustmentLeadDays: 91 },
        { agentsCanCollect: "si" },
      ];
      for (const body of bodies) {
        const res = await request(app).put(SETTINGS).set(w.as("ownerA")).send(body).expect(422);
        expect(res.body.code, JSON.stringify(body)).toBe("VALIDATION_ERROR");
      }
      const [row] = await settingsRows("a");
      expect(row).toMatchObject({ receiptPointOfSale: 1, agentsCanCollect: false });
    });

    it("ignora tenantId y las marcas de los jobs del body: el tenant sale solo de la sesion", async () => {
      await request(app).get(SETTINGS).set(w.as("ownerB")).expect(200);
      const res = await request(app)
        .put(SETTINGS)
        .set(w.as("ownerA"))
        .send({
          tenantId: h.seed.b.id,
          agentsCanCollect: true,
          alertsLastRunOn: "2026-11-01",
        })
        .expect(200);
      expect(res.body.data).toMatchObject({ agentsCanCollect: true, alertsLastRunOn: null });
      const [a] = await settingsRows("a");
      const [b] = await settingsRows("b");
      expect(a).toMatchObject({ agentsCanCollect: true, alertsLastRunOn: null });
      expect(b).toMatchObject({ agentsCanCollect: false });
    });

    it("la edicion de A no cambia ni muestra los ajustes de B", async () => {
      await request(app)
        .put(SETTINGS)
        .set(w.as("ownerB"))
        .send({ receiptPointOfSale: 3 })
        .expect(200);
      await request(app)
        .put(SETTINGS)
        .set(w.as("ownerA"))
        .send({ receiptPointOfSale: 9 })
        .expect(200);
      const b = await request(app).get(SETTINGS).set(w.as("ownerB")).expect(200);
      expect(b.body.data.receiptPointOfSale).toBe(3);
      const a = await request(app).get(SETTINGS).set(w.as("ownerA")).expect(200);
      expect(a.body.data.receiptPointOfSale).toBe(9);
    });

    it("con la suscripcion bloqueada: 403 SUBSCRIPTION_BLOCKED", async () => {
      // El trigger `tenant_protect_columns` solo deja cambiar `status` con app.role = 'superadmin'.
      await h.migrator.query("BEGIN");
      await h.migrator.query(`SELECT set_config('app.role', 'superadmin', true)`);
      await h.migrator.query(`UPDATE "Tenant" SET "status" = 'blocked' WHERE "id" = $1`, [
        h.seed.a.id,
      ]);
      await h.migrator.query("COMMIT");
      const res = await request(app).get(SETTINGS).set(w.as("ownerA")).expect(403);
      expect(res.body.code).toBe("SUBSCRIPTION_BLOCKED");
    });

    it("sin sesion: 401", async () => {
      await request(app).get(SETTINGS).expect(401);
      await request(app).put(SETTINGS).send({ agentsCanCollect: true }).expect(401);
    });

    it("deja una fila de AuditLog por edicion con solo lo que cambio (sin datos personales) y ninguna si no hay cambio", async () => {
      await request(app)
        .put(SETTINGS)
        .set(w.as("ownerA"))
        .send({ receiptPointOfSale: 5, agentsCanCollect: true })
        .expect(200);
      // Mismo valor que ya tiene: no cambia nada, no audita.
      await request(app)
        .put(SETTINGS)
        .set(w.as("ownerA"))
        .send({ receiptPointOfSale: 5 })
        .expect(200);
      await request(app).get(SETTINGS).set(w.as("ownerA")).expect(200);
      const audits = (
        await h.migrator.query(`SELECT * FROM "AuditLog" WHERE "action" LIKE 'management.%'`)
      ).rows as Record<string, unknown>[];
      expect(audits).toHaveLength(1);
      expect(audits[0]).toMatchObject({
        tenantId: h.seed.a.id,
        userId: w.userId.ownerA,
        entity: "ManagementSettings",
        entityId: h.seed.a.id,
        action: MANAGEMENT_AUDIT_ACTIONS.settingsUpdated,
        before: { receiptPointOfSale: 1, agentsCanCollect: false },
        after: { receiptPointOfSale: 5, agentsCanCollect: true },
      });
    });
  });

  describe("nextNumber · numeracion sin saltos", () => {
    const numbering = () => createManagementNumbering(h.sequelize);
    const lastValue = async (tenant: "a" | "b", name: string): Promise<number | null> => {
      const rows = (
        await h.migrator.query(
          `SELECT "lastValue" FROM "ManagementSequence" WHERE "tenantId" = $1 AND "name" = $2`,
          [h.seed[tenant].id, name],
        )
      ).rows as { lastValue: number }[];
      return rows[0]?.lastValue ?? null;
    };

    it("arranca en 1, es secuencial y es independiente por nombre y por tenant", async () => {
      const n = numbering();
      const next = (tenant: "a" | "b", name: "receipt" | "settlement" | "contract") =>
        withTenantContext(h.sequelize, h.seed[tenant].id, (ctx) => n.nextNumber(ctx, name));
      expect(await next("a", "receipt")).toBe(1);
      expect(await next("a", "receipt")).toBe(2);
      expect(await next("a", "settlement")).toBe(1);
      expect(await next("b", "receipt")).toBe(1);
      expect(await next("a", "receipt")).toBe(3);
      expect(await next("a", "contract")).toBe(1);
      expect(await lastValue("a", "receipt")).toBe(3);
      expect(await lastValue("b", "receipt")).toBe(1);
    });

    it("varios numeros en la misma transaccion son consecutivos", async () => {
      const n = numbering();
      const values = await withTenantContext(h.sequelize, h.seed.a.id, async (ctx) => [
        await n.nextNumber(ctx, "receipt"),
        await n.nextNumber(ctx, "receipt"),
        await n.nextNumber(ctx, "receipt"),
      ]);
      expect(values).toEqual([1, 2, 3]);
    });

    it("un rollback no consume el numero (ni el primero, que crea la fila)", async () => {
      const n = numbering();
      await expect(
        withTenantContext(h.sequelize, h.seed.a.id, async (ctx) => {
          expect(await n.nextNumber(ctx, "receipt")).toBe(1);
          throw new Error("falla despues de numerar");
        }),
      ).rejects.toThrow("falla despues de numerar");
      expect(await lastValue("a", "receipt")).toBeNull();
      expect(
        await withTenantContext(h.sequelize, h.seed.a.id, (ctx) => n.nextNumber(ctx, "receipt")),
      ).toBe(1);

      await expect(
        withTenantContext(h.sequelize, h.seed.a.id, async (ctx) => {
          expect(await n.nextNumber(ctx, "receipt")).toBe(2);
          throw new Error("otra falla");
        }),
      ).rejects.toThrow("otra falla");
      expect(await lastValue("a", "receipt")).toBe(1);
      expect(
        await withTenantContext(h.sequelize, h.seed.a.id, (ctx) => n.nextNumber(ctx, "receipt")),
      ).toBe(2);
    });

    it("en concurrencia no repite ni saltea: 12 transacciones simultaneas obtienen 1..12", async () => {
      const n = numbering();
      const values = await Promise.all(
        Array.from({ length: 12 }, () =>
          withTenantContext(h.sequelize, h.seed.a.id, (ctx) => n.nextNumber(ctx, "receipt")),
        ),
      );
      expect([...values].sort((x, y) => x - y)).toEqual(
        Array.from({ length: 12 }, (_, i) => i + 1),
      );
      expect(await lastValue("a", "receipt")).toBe(12);
    });

    it("en concurrencia con rollbacks intercalados, los confirmados quedan sin saltos", async () => {
      const n = numbering();
      const results = await Promise.allSettled(
        Array.from({ length: 12 }, (_, i) =>
          withTenantContext(h.sequelize, h.seed.a.id, async (ctx) => {
            const value = await n.nextNumber(ctx, "receipt");
            if (i % 3 === 0) throw new Error("rollback");
            return value;
          }),
        ),
      );
      const committed = results
        .filter((r): r is PromiseFulfilledResult<number> => r.status === "fulfilled")
        .map((r) => r.value)
        .sort((x, y) => x - y);
      expect(committed).toHaveLength(8);
      expect(committed).toEqual(Array.from({ length: 8 }, (_, i) => i + 1));
      expect(await lastValue("a", "receipt")).toBe(8);
    });

    it("la numeracion de un tenant no se ve ni se toca desde el contexto de otro", async () => {
      const n = numbering();
      await withTenantContext(h.sequelize, h.seed.a.id, (ctx) => n.nextNumber(ctx, "receipt"));
      const rowsSeenByB = await withTenantContext(h.sequelize, h.seed.b.id, async (ctx) => {
        const [rows] = await h.sequelize.query(`SELECT * FROM "ManagementSequence"`, {
          transaction: ctx.transaction,
        });
        return rows;
      });
      expect(rowsSeenByB).toEqual([]);
    });

    it("al agotarse el maximo lanza ManagementSequenceOverflowError y no corrompe la fila", async () => {
      const n = numbering();
      await withTenantContext(h.sequelize, h.seed.a.id, (ctx) => n.nextNumber(ctx, "receipt"));
      await h.migrator.query(
        `UPDATE "ManagementSequence" SET "lastValue" = 2147483647 WHERE "tenantId" = $1 AND "name" = 'receipt'`,
        [h.seed.a.id],
      );
      await expect(
        withTenantContext(h.sequelize, h.seed.a.id, (ctx) => n.nextNumber(ctx, "receipt")),
      ).rejects.toBeInstanceOf(ManagementSequenceOverflowError);
      expect(await lastValue("a", "receipt")).toBe(2147483647);
    });

    it("rechaza un nombre que no es de la lista y un contexto que no es de tenant", async () => {
      const n = numbering();
      await expect(
        withTenantContext(h.sequelize, h.seed.a.id, (ctx) =>
          n.nextNumber(ctx, "invoice" as unknown as "receipt"),
        ),
      ).rejects.toThrow();
      await expect(
        withSystemContext(h.sequelize, (ctx) => n.nextNumber(ctx, "receipt")),
      ).rejects.toThrow(/tenant/);
    });
  });
});
