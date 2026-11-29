import {
  ApiErrorResponseSchema,
  ManagementStatsDtoSchema,
  apiSuccessSchema,
  type FeatureKey,
} from "@smartprop/shared";
import request from "supertest";
import { QueryTypes } from "sequelize";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { withSuperadminContext } from "../../src/shared/tenancy/index.js";
import { runManagementStats } from "../../src/worker/jobs/management-stats.js";
import { startAdminWorld, type AdminWorld } from "../../test-utils/admin-world.js";
import { loginBody, parseSetCookies } from "../../test-utils/auth-harness.js";
import { enableManagement } from "./installments-fixtures.js";

const Envelope = apiSuccessSchema(ManagementStatsDtoSchema);
const path = (id: string) => `/api/v1/admin/tenants/${id}/management`;

/** Tablas de gestion con datos de personas, dinero o archivos: el superadmin NO las lee (SEC-19). */
const FORBIDDEN_TABLES = [
  "Person",
  "PropertyOwner",
  "LeaseContract",
  "Installment",
  "LedgerTransaction",
  "Document",
  "Alert",
  "ImportJob",
  "ImportRow",
  "ManagementSettings",
] as const;

/**
 * `GET /admin/tenants/:id/management` (B4; GM6-05, D47.5, SEC-19). Postgres real con RLS (rol `app`), dos tenants y el superadmin con
 * 2FA real. Devuelve SOLO conteos y si la feature esta activa; el job `management-stats` los calcula en el contexto de cada tenant.
 */
describe("modulo admin · conteos de gestion (B4, GM6-05)", () => {
  let w: AdminWorld;

  beforeAll(async () => {
    w = await startAdminWorld();
  }, 240_000);
  beforeEach(async () => {
    w.h.clock.set("2026-03-15T15:00:00Z");
    await w.signInRoot();
    await enableManagement(w.h, "a");
    await enableManagement(w.h, "b");
    await w.migrator.query(`DELETE FROM "ManagementStats"`);
  });
  afterEach(async () => {
    w.billing.overrides.clear();
    await w.reset();
  });
  afterAll(async () => {
    await w?.close();
  });

  const get = (id: string, token = w.root) => request(w.app).get(path(id)).set(w.as(token));
  const calc = () => runManagementStats({ sequelize: w.h.sequelize }, w.h.clock);
  const grant = (tenantId: string, enabled = true) =>
    w.billing.overrides.set(tenantId, [
      { featureKey: "management" as FeatureKey, enabled, source: "addon", config: {} },
    ]);

  describe("acceso", () => {
    it("sin token 401; con el token de un tenant 403 (owner y admin); el superadmin 200", async () => {
      expect((await request(w.app).get(path(w.h.seed.a.id))).status).toBe(401);
      const owner = await request(w.app)
        .post("/api/v1/auth/login")
        .send(loginBody(w.h.passwords.ownerA));
      const token = parseSetCookies(owner).sp_access!.value;
      expect((await get(w.h.seed.a.id, token)).status).toBe(403);
      expect((await get(w.h.seed.b.id, token)).status).toBe(403);
      expect((await get(w.h.seed.a.id)).status).toBe(200);
    });

    it("un id que no es uuid o un tenant inexistente responde 404 con el error del contrato", async () => {
      for (const id of ["no-es-un-uuid", "00000000-0000-4000-8000-000000000000"]) {
        const res = await get(id).expect(404);
        expect(ApiErrorResponseSchema.safeParse(res.body).success).toBe(true);
      }
    });
  });

  describe("contenido", () => {
    it("antes del primer calculo: la feature activa y `stats` nulo", async () => {
      grant(w.h.seed.a.id);
      const res = await get(w.h.seed.a.id).expect(200);
      expect(Envelope.parse(res.body).data).toEqual({ featureEnabled: true, stats: null });
    });

    it("sin la feature y sin calculo: `featureEnabled` falso y `stats` nulo", async () => {
      const res = await get(w.h.seed.b.id).expect(200);
      expect(Envelope.parse(res.body).data).toEqual({ featureEnabled: false, stats: null });
    });

    it("despues del job devuelve los conteos del tenant pedido (contrato) y nada mas", async () => {
      grant(w.h.seed.a.id);
      await calc();
      const [expected] = (
        await w.migrator.query(
          `SELECT "peopleCount","managedPropertiesCount","activeContractsCount","documentsCount","ledgerTransactionsCount",
                  to_char("lastLedgerActivityAt" AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "lastLedgerActivityAt",
                  to_char("refreshedAt" AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "refreshedAt"
             FROM "ManagementStats" WHERE "tenantId" = $1`,
          [w.h.seed.a.id],
        )
      ).rows;
      const res = await get(w.h.seed.a.id).expect(200);
      const data = Envelope.parse(res.body).data;
      expect(data.featureEnabled).toBe(true);
      expect(data.stats).toEqual(expected);
      expect(Object.keys(data.stats!).sort()).toEqual(
        [
          "activeContractsCount",
          "documentsCount",
          "lastLedgerActivityAt",
          "ledgerTransactionsCount",
          "managedPropertiesCount",
          "peopleCount",
          "refreshedAt",
        ].sort(),
      );
    });

    it("la respuesta no lleva datos personales, ids, montos ni el tenant vecino (SEC-19)", async () => {
      grant(w.h.seed.a.id);
      await calc();
      const names = (
        await w.migrator.query<{ name: string }>(
          `SELECT "name" FROM "Person" WHERE "tenantId" = $1`,
          [w.h.seed.a.id],
        )
      ).rows.map((row) => row.name);
      const body = JSON.stringify((await get(w.h.seed.a.id).expect(200)).body);
      for (const name of names) expect(body).not.toContain(name);
      expect(body).not.toContain(w.h.seed.b.id);
      expect(body).not.toMatch(/amount|"name|email|cbu|phone|tenantId|"id"/i);
    });

    it("con la feature apagada pero un calculo previo, devuelve `featureEnabled` falso y la ultima fila", async () => {
      await calc();
      grant(w.h.seed.a.id, false);
      const data = Envelope.parse((await get(w.h.seed.a.id).expect(200)).body).data;
      expect(data.featureEnabled).toBe(false);
      expect(data.stats).not.toBeNull();
    });

    it("cada tenant ve sus propios conteos: los de B no aparecen en A", async () => {
      await w.migrator.query(`UPDATE "ManagementStats" SET "peopleCount" = 0`);
      await calc();
      await w.migrator.query(
        `UPDATE "ManagementStats" SET "peopleCount" = 111 WHERE "tenantId" = $1`,
        [w.h.seed.b.id],
      );
      const a = Envelope.parse((await get(w.h.seed.a.id).expect(200)).body).data;
      const b = Envelope.parse((await get(w.h.seed.b.id).expect(200)).body).data;
      expect(a.stats!.peopleCount).not.toBe(111);
      expect(b.stats!.peopleCount).toBe(111);
    });
  });

  describe("SEC-19 · lo unico que el superadmin lee de gestion", () => {
    it("`ManagementStats` si; las tablas de personas, dinero y archivos devuelven 0 filas aun con filas sembradas", async () => {
      await calc();
      await withSuperadminContext(w.h.sequelize, async ({ transaction }) => {
        const count = async (table: string) =>
          Number(
            (
              (await w.h.sequelize.query(`SELECT count(*)::int AS n FROM "${table}"`, {
                transaction,
                type: QueryTypes.SELECT,
              })) as { n: number }[]
            )[0]!.n,
          );
        expect(await count("ManagementStats")).toBe(2);
        for (const table of FORBIDDEN_TABLES) {
          expect(await count(table), `el superadmin no debe leer ${table}`).toBe(0);
        }
      });
    });

    it("el superadmin no escribe `ManagementStats` (sin politica de escritura)", async () => {
      await calc();
      await expect(
        withSuperadminContext(w.h.sequelize, async ({ transaction }) => {
          const result = await w.h.sequelize.query(
            `UPDATE "ManagementStats" SET "peopleCount" = 999 RETURNING "tenantId"`,
            { transaction, type: QueryTypes.SELECT },
          );
          // Sin politica de UPDATE para `superadmin`: no toca ninguna fila.
          expect(result).toEqual([]);
        }),
      ).resolves.toBeUndefined();
      const rows = (
        await w.migrator.query(`SELECT 1 FROM "ManagementStats" WHERE "peopleCount" = 999`)
      ).rows;
      expect(rows).toEqual([]);
    });
  });
});
