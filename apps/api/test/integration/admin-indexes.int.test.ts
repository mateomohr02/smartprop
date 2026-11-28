import {
  AdminIndexSeriesDtoSchema,
  AdminIndexValueDtoSchema,
  ApiErrorResponseSchema,
  INDEX_VALUE_E6_MAX,
  apiSuccessSchema,
} from "@smartprop/shared";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { runAdjustmentsPrepare } from "../../src/worker/jobs/adjustments-prepare.js";
import { startAdminWorld, type AdminWorld } from "../../test-utils/admin-world.js";
import { loginBody, parseSetCookies } from "../../test-utils/auth-harness.js";
import { enableManagement, seedActiveContract } from "./installments-fixtures.js";

const INDEXES = "/api/v1/admin/indexes";
const SeriesEnvelope = apiSuccessSchema(AdminIndexSeriesDtoSchema);
const ValueEnvelope = apiSuccessSchema(AdminIndexValueDtoSchema);

/**
 * Backoffice de indices (B5; GM3-08, D47.4, D20, D26, L16-04..06, SEC-33). Postgres real con RLS (rol `app`), dos tenants y el
 * superadmin con 2FA real. `IndexValue` es global y publico: el superadmin lo lista y carga o corrige a mano (siempre `manual`,
 * con su usuario en `loadedBy`); cada cambio deja `AuditLog` sin tenant con solo IDs y valores tecnicos. Hoy, en la prueba, es el
 * 2026-03-15 (12:00 en Buenos Aires).
 */
describe("modulo admin · indices (B5, GM3-08)", () => {
  let w: AdminWorld;
  let rootId: string;

  beforeAll(async () => {
    w = await startAdminWorld();
  }, 240_000);
  beforeEach(async () => {
    w.h.clock.set("2026-03-15T15:00:00Z");
    await w.signInRoot();
    await w.q(`DELETE FROM "IndexValue"`);
    rootId = (await w.q<{ id: string }>(`SELECT "id" FROM "User" WHERE "role" = 'superadmin'`))[0]!
      .id;
  });
  afterEach(async () => {
    await w.reset();
  });
  afterAll(async () => {
    await w?.close();
  });

  const get = (path: string, token = w.root) => request(w.app).get(path).set(w.as(token));
  const put = (path: string, body: unknown, token = w.root) =>
    request(w.app)
      .put(path)
      .set(w.as(token))
      .send(body as object);

  const provider = (series: "ipc" | "icl", valueDate: string, valueE6: number) =>
    w.q(
      `INSERT INTO "IndexValue" ("series","valueDate","valueE6","source") VALUES ($1,$2,$3,'provider')
       ON CONFLICT ("series","valueDate") DO UPDATE SET "valueE6" = EXCLUDED."valueE6"`,
      [series, valueDate, valueE6],
    );
  const stored = (series: "ipc" | "icl", valueDate: string) =>
    w.q<{ id: string; valueE6: string; source: string; loadedBy: string | null }>(
      `SELECT "id","valueE6"::text AS "valueE6","source","loadedBy" FROM "IndexValue"
        WHERE "series" = $1 AND "valueDate" = $2`,
      [series, valueDate],
    );
  const audits = () =>
    w.q<{
      tenantId: string | null;
      userId: string | null;
      entity: string;
      entityId: string;
      action: string;
      before: Record<string, unknown> | null;
      after: Record<string, unknown> | null;
    }>(`SELECT * FROM "AuditLog" WHERE "entity" = 'IndexValue' ORDER BY "createdAt"`);

  describe("acceso", () => {
    it("sin token 401; con el token de un tenant 403; el superadmin 200 (lectura y escritura)", async () => {
      expect((await request(w.app).get(`${INDEXES}/ipc`)).status).toBe(401);
      expect(
        (await request(w.app).put(`${INDEXES}/ipc/2026-02-01`).send({ valueE6: 1 })).status,
      ).toBe(401);
      const owner = await request(w.app)
        .post("/api/v1/auth/login")
        .send(loginBody(w.h.passwords.ownerA));
      const token = parseSetCookies(owner).sp_access!.value;
      expect((await get(`${INDEXES}/ipc`, token)).status).toBe(403);
      expect((await put(`${INDEXES}/ipc/2026-02-01`, { valueE6: 100_000_000 }, token)).status).toBe(
        403,
      );
      expect(await stored("ipc", "2026-02-01")).toEqual([]);
      expect(await audits()).toEqual([]);
      expect((await get(`${INDEXES}/ipc`)).status).toBe(200);
    });
  });

  describe("GET /admin/indexes/:series", () => {
    it("lista los valores con origen, quien los cargo y la ultima fecha del proveedor (contrato)", async () => {
      await provider("ipc", "2025-12-01", 102_500_000);
      await provider("ipc", "2026-01-01", 104_550_000);
      await provider("icl", "2026-03-10", 1_234_567);
      await put(`${INDEXES}/ipc/2026-02-01`, { valueE6: 106_118_000 }).expect(200);
      const res = await get(`${INDEXES}/ipc`).expect(200);
      const data = SeriesEnvelope.parse(res.body).data;
      expect(data.series).toBe("ipc");
      expect(data.lastProviderValueDate).toBe("2026-01-01");
      // Del mas reciente al mas viejo; el ICL no aparece.
      expect(data.values.map((v) => [v.valueDate, v.source, v.loadedBy])).toEqual([
        ["2026-02-01", "manual", rootId],
        ["2026-01-01", "provider", null],
        ["2025-12-01", "provider", null],
      ]);
      expect(data.values[0]).toMatchObject({ series: "ipc", valueE6: 106_118_000 });
      const text = JSON.stringify(res.body);
      expect(text).not.toContain("tenantId");
    });

    it("sin valores del proveedor, lastProviderValueDate es null", async () => {
      await put(`${INDEXES}/icl/2026-03-10`, { valueE6: 1_000_000 }).expect(200);
      const data = SeriesEnvelope.parse((await get(`${INDEXES}/icl`).expect(200)).body).data;
      expect(data.lastProviderValueDate).toBeNull();
      expect(data.values).toHaveLength(1);
    });

    it("filtra por rango; sin rango muestra los ultimos 24 meses; la fecha del proveedor es de todo el historial", async () => {
      await provider("ipc", "2023-06-01", 50_000_000); // fuera de la ventana por defecto
      await provider("ipc", "2024-03-01", 60_000_000); // un poco antes del limite (2024-03-15)
      await provider("ipc", "2024-04-01", 70_000_000);
      await provider("ipc", "2025-06-01", 90_000_000);
      await provider("ipc", "2026-01-01", 104_550_000);
      const byDefault = SeriesEnvelope.parse((await get(`${INDEXES}/ipc`).expect(200)).body).data;
      expect(byDefault.values.map((v) => v.valueDate)).toEqual([
        "2026-01-01",
        "2025-06-01",
        "2024-04-01",
      ]);
      const ranged = SeriesEnvelope.parse(
        (await get(`${INDEXES}/ipc?from=2023-01-01&to=2025-06-01`).expect(200)).body,
      ).data;
      expect(ranged.values.map((v) => v.valueDate)).toEqual([
        "2025-06-01",
        "2024-04-01",
        "2024-03-01",
        "2023-06-01",
      ]);
      expect(ranged.lastProviderValueDate).toBe("2026-01-01");
    });

    it("422 con una serie inexistente, fechas mal formadas o un rango invertido", async () => {
      for (const path of [
        `${INDEXES}/uva`,
        `${INDEXES}/ipc?from=2026-13-01`,
        `${INDEXES}/ipc?from=2026-03-01&to=2026-02-01`,
      ]) {
        const res = await get(path).expect(422);
        expect(ApiErrorResponseSchema.parse(res.body).code).toBe("VALIDATION_ERROR");
      }
    });
  });

  describe("PUT /admin/indexes/:series/:valueDate", () => {
    it("alta: queda manual con el superadmin en loadedBy y AuditLog sin tenant con solo IDs y valores", async () => {
      const res = await put(`${INDEXES}/ipc/2026-02-01`, { valueE6: 106_118_000 }).expect(200);
      expect(ValueEnvelope.parse(res.body).data).toMatchObject({
        series: "ipc",
        valueDate: "2026-02-01",
        valueE6: 106_118_000,
        source: "manual",
        loadedBy: rootId,
      });
      const [row] = await stored("ipc", "2026-02-01");
      expect(row).toMatchObject({ valueE6: "106118000", source: "manual", loadedBy: rootId });
      const log = await audits();
      expect(log).toHaveLength(1);
      expect(log[0]).toMatchObject({
        tenantId: null,
        userId: rootId,
        entity: "IndexValue",
        entityId: row!.id,
        action: "admin.index.value_create",
        before: null,
        after: { series: "ipc", valueDate: "2026-02-01", valueE6: 106_118_000, source: "manual" },
      });
    });

    it("corregir un valor del proveedor lo convierte en manual y audita el valor anterior y el nuevo", async () => {
      await provider("ipc", "2026-02-01", 106_000_000);
      const res = await put(`${INDEXES}/ipc/2026-02-01`, { valueE6: 106_118_000 }).expect(200);
      expect(ValueEnvelope.parse(res.body).data).toMatchObject({
        source: "manual",
        loadedBy: rootId,
        valueE6: 106_118_000,
      });
      const [row] = await stored("ipc", "2026-02-01");
      expect(row).toMatchObject({ valueE6: "106118000", source: "manual", loadedBy: rootId });
      const [log] = await audits();
      expect(log).toMatchObject({
        tenantId: null,
        action: "admin.index.value_correct",
        before: { source: "provider", valueE6: 106_000_000 },
        after: { source: "manual", valueE6: 106_118_000 },
      });
      // El superadmin ve el valor ya manual en el listado.
      const data = SeriesEnvelope.parse((await get(`${INDEXES}/ipc`).expect(200)).body).data;
      expect(data.values[0]).toMatchObject({ source: "manual", loadedBy: rootId });
      expect(data.lastProviderValueDate).toBeNull();
    });

    it("corregir un valor manual lo actualiza; repetir el mismo valor no cambia nada ni audita", async () => {
      await put(`${INDEXES}/icl/2026-03-10`, { valueE6: 1_000_000 }).expect(200);
      await put(`${INDEXES}/icl/2026-03-10`, { valueE6: 1_500_000 }).expect(200);
      expect((await stored("icl", "2026-03-10"))[0]).toMatchObject({ valueE6: "1500000" });
      expect(await audits()).toHaveLength(2);
      const again = await put(`${INDEXES}/icl/2026-03-10`, { valueE6: 1_500_000 }).expect(200);
      expect(ValueEnvelope.parse(again.body).data.valueE6).toBe(1_500_000);
      expect(await audits()).toHaveLength(2);
      expect((await audits())[1]).toMatchObject({
        action: "admin.index.value_correct",
        before: { source: "manual", valueE6: 1_000_000 },
        after: { source: "manual", valueE6: 1_500_000 },
      });
      expect(await w.q(`SELECT 1 FROM "IndexValue" WHERE "series" = 'icl'`)).toHaveLength(1);
    });

    it("el ICL admite cualquier dia pasado o el de hoy; el IPC solo el dia 1", async () => {
      await put(`${INDEXES}/icl/2026-03-15`, { valueE6: 1_000_000 }).expect(200);
      await put(`${INDEXES}/icl/2026-03-03`, { valueE6: 990_000 }).expect(200);
      await put(`${INDEXES}/ipc/2026-03-01`, { valueE6: 108_665_000 }).expect(200);
      const tooHigh = await put(`${INDEXES}/ipc/2026-03-02`, { valueE6: 108_665_000 }).expect(422);
      expect(ApiErrorResponseSchema.parse(tooHigh.body).code).toBe("INDEX_VALUE_INVALID");
    });

    it("el dia de hoy es el de Buenos Aires: a las 22:00 locales (01:00 UTC del dia siguiente) el valor de hoy se acepta", async () => {
      w.h.clock.set("2026-03-16T01:00:00Z");
      await w.signInRoot();
      await put(`${INDEXES}/icl/2026-03-15`, { valueE6: 1_000_000 }).expect(200);
      const tomorrow = await put(`${INDEXES}/icl/2026-03-16`, { valueE6: 1_000_000 }).expect(422);
      expect(tomorrow.body.code).toBe("INDEX_VALUE_INVALID");
    });

    it("422 INDEX_VALUE_INVALID: fecha futura, IPC en un dia que no es 1, valor cero, negativo, decimal o sobre el tope", async () => {
      const cases: [string, unknown][] = [
        [`${INDEXES}/icl/2026-03-16`, { valueE6: 1_000_000 }],
        [`${INDEXES}/ipc/2026-04-01`, { valueE6: 108_665_000 }],
        [`${INDEXES}/ipc/2026-02-15`, { valueE6: 108_665_000 }],
        [`${INDEXES}/icl/2026-03-10`, { valueE6: 0 }],
        [`${INDEXES}/icl/2026-03-10`, { valueE6: -5 }],
        [`${INDEXES}/icl/2026-03-10`, { valueE6: 1.5 }],
        [`${INDEXES}/icl/2026-03-10`, { valueE6: INDEX_VALUE_E6_MAX + 1 }],
      ];
      for (const [path, body] of cases) {
        const res = await put(path, body).expect(422);
        expect(ApiErrorResponseSchema.parse(res.body).code, path).toBe("INDEX_VALUE_INVALID");
      }
      expect(await w.q(`SELECT 1 FROM "IndexValue"`)).toEqual([]);
      expect(await audits()).toEqual([]);
    });

    it("422 VALIDATION_ERROR: serie inexistente, fecha que no existe, cuerpo vacio o con un tipo equivocado", async () => {
      const cases: [string, unknown][] = [
        [`${INDEXES}/uva/2026-02-01`, { valueE6: 100_000_000 }],
        [`${INDEXES}/icl/2026-02-30`, { valueE6: 100_000_000 }],
        [`${INDEXES}/icl/ayer`, { valueE6: 100_000_000 }],
        [`${INDEXES}/icl/2026-03-10`, {}],
        [`${INDEXES}/icl/2026-03-10`, { valueE6: "100" }],
      ];
      for (const [path, body] of cases) {
        const res = await put(path, body).expect(422);
        expect(ApiErrorResponseSchema.parse(res.body).code, path).toBe("VALIDATION_ERROR");
      }
      expect(await w.q(`SELECT 1 FROM "IndexValue"`)).toEqual([]);
    });

    it("ignora source, loadedBy y tenantId del cuerpo: siempre es manual y del superadmin de la sesion", async () => {
      const res = await put(`${INDEXES}/icl/2026-03-10`, {
        valueE6: 1_000_000,
        source: "provider",
        loadedBy: w.h.seed.a.ownerId,
        tenantId: w.h.seed.a.id,
      }).expect(200);
      expect(ValueEnvelope.parse(res.body).data).toMatchObject({
        source: "manual",
        loadedBy: rootId,
      });
    });

    it("dos cargas a la vez del mismo dia dejan una sola fila (gana la ultima) y una auditoria por cambio", async () => {
      const [x, y] = await Promise.all([
        put(`${INDEXES}/icl/2026-03-10`, { valueE6: 1_000_000 }),
        put(`${INDEXES}/icl/2026-03-10`, { valueE6: 2_000_000 }),
      ]);
      expect([x.status, y.status]).toEqual([200, 200]);
      const rows = await stored("icl", "2026-03-10");
      expect(rows).toHaveLength(1);
      expect(["1000000", "2000000"]).toContain(rows[0]!.valueE6);
      expect((await audits()).map((a) => a.action).sort()).toEqual([
        "admin.index.value_correct",
        "admin.index.value_create",
      ]);
    });

    it("el AuditLog del superadmin no lleva tenant ni datos de ningun tenant y no genera envios", async () => {
      const outboxBefore = await w.q(`SELECT "id" FROM "OutboxJob"`);
      await put(`${INDEXES}/ipc/2026-02-01`, { valueE6: 106_118_000 }).expect(200);
      const [log] = await audits();
      expect(JSON.stringify(log)).not.toContain(w.h.seed.a.id);
      expect(JSON.stringify(log)).not.toContain(w.h.seed.b.id);
      expect(await w.q(`SELECT "id" FROM "OutboxJob"`)).toEqual(outboxBefore);
    });
  });

  describe("efecto sobre los ajustes (L16-09)", () => {
    it("al cargar el nivel que faltaba, el ajuste pending_index pasa a proposed en la proxima corrida de adjustments-prepare", async () => {
      await enableManagement(w.h, "a");
      const contract = await seedActiveContract(w.h, {
        tenant: "a",
        startDate: "2026-01-01",
        endDate: "2027-12-31",
        baseRent: 40_000_000,
        first: "2026-01-01",
        indexType: "ipc",
        adjustEveryMonths: 3,
      });
      await provider("ipc", "2025-11-01", 100_000_000);
      const prepare = () =>
        runAdjustmentsPrepare({ sequelize: w.h.sequelize }, w.h.clock, {
          tenantIds: [w.h.seed.a.id],
        });
      const status = async () =>
        (
          await w.q<{ status: string; newAmount: string | null; endIndexE6: string | null }>(
            `SELECT "status","newAmount"::text AS "newAmount","endIndexE6"::text AS "endIndexE6"
               FROM "RentAdjustment" WHERE "contractId" = $1`,
            [contract.id],
          )
        )[0]!;

      // Falta el nivel de febrero: el ajuste del periodo 2026-04-01 espera, sin inventar un monto.
      expect((await prepare()).created).toBe(1);
      expect(await status()).toMatchObject({ status: "pending_index", newAmount: null });

      await put(`${INDEXES}/ipc/2026-02-01`, { valueE6: 106_118_000 }).expect(200);
      // Cargar el valor no dispara nada: el ajuste sigue igual hasta la proxima corrida.
      expect(await status()).toMatchObject({ status: "pending_index", newAmount: null });

      w.h.clock.advance(24 * 3_600_000);
      expect(await prepare()).toMatchObject({ created: 0, promoted: 1 });
      expect(await status()).toMatchObject({
        status: "proposed",
        newAmount: "42447200",
        endIndexE6: "106118000",
      });
    });
  });
});
