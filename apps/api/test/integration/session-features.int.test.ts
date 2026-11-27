import {
  FEATURE_KEYS,
  PLAN_FEATURES,
  PanelSessionDtoSchema,
  PanelSessionResponseSchema,
  type FeatureKey,
} from "@smartprop/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startAdminWorld, type AdminWorld } from "../../test-utils/admin-world.js";
import { loginBody, parseSetCookies, type Credentials } from "../../test-utils/auth-harness.js";

/**
 * `GET /session` con `tenant.features` (GM2, D47): las features EFECTIVAS del tenant, calculadas por la misma compuerta
 * que `requireFeature` (snapshot del plan + `TenantFeature`). Postgres real con RLS y dos tenants. Valida contra el schema
 * de `packages/shared` y que el resto de la respuesta no cambie.
 */
describe("GET /session: tenant.features (GM2)", () => {
  let w: AdminWorld;

  beforeAll(async () => {
    w = await startAdminWorld();
  }, 240_000);
  afterAll(async () => {
    await w?.close();
  });
  beforeEach(async () => {
    await w.reset();
    await w.h.migrator.query(`DELETE FROM "TenantFeature"`);
  });

  const setSnapshot = (tenant: "a" | "b", features: readonly FeatureKey[]) =>
    w.h.migrator.query(
      `UPDATE "Subscription" SET "featuresSnapshot" = $2::jsonb WHERE "tenantId" = $1`,
      [w.h.seed[tenant].id, JSON.stringify({ version: 1, planSlug: "custom", features })],
    );

  async function session(credential: Credentials): Promise<request.Response> {
    const login = await request(w.app).post("/api/v1/auth/login").send(loginBody(credential));
    expect(login.status).toBe(200);
    const token = parseSetCookies(login).sp_access!.value;
    return request(w.app).get("/api/v1/session").set(w.as(token));
  }
  const featuresOf = (res: request.Response): FeatureKey[] =>
    PanelSessionResponseSchema.parse(res.body).data!.tenant!.features!;

  it("owner con management en el plan: la lista lo incluye y valida contra el schema", async () => {
    await setSnapshot("a", [...PLAN_FEATURES.premium, "management"]);
    const res = await session(w.h.passwords.ownerA);
    expect(res.status).toBe(200);
    const dto = PanelSessionResponseSchema.parse(res.body).data!;
    expect(PanelSessionDtoSchema.safeParse(dto).success).toBe(true);
    expect([...dto.tenant!.features!].sort()).toEqual(
      [...new Set<FeatureKey>([...PLAN_FEATURES.premium, "management"])].sort(),
    );
  });

  it("owner sin management: no figura (aunque tenga otras features)", async () => {
    await setSnapshot("a", PLAN_FEATURES.base);
    const features = featuresOf(await session(w.h.passwords.ownerA));
    expect(features).not.toContain("management");
    expect([...features].sort()).toEqual([...PLAN_FEATURES.base].sort());
  });

  it("management habilitada por el superadmin como add-on (TenantFeature): figura", async () => {
    await setSnapshot("a", PLAN_FEATURES.base);
    await w.h.migrator.query(
      `INSERT INTO "TenantFeature" ("tenantId","featureKey","enabled","source") VALUES ($1,'management',true,'addon')`,
      [w.h.seed.a.id],
    );
    expect(featuresOf(await session(w.h.passwords.ownerA))).toContain("management");
    // Una fila apagada no suma (D24).
    await w.h.migrator.query(`UPDATE "TenantFeature" SET "enabled" = false WHERE "tenantId" = $1`, [
      w.h.seed.a.id,
    ]);
    expect(featuresOf(await session(w.h.passwords.ownerA))).not.toContain("management");
  });

  it("agente: recibe las features efectivas de SU tenant, no las de otro", async () => {
    await setSnapshot("a", [...PLAN_FEATURES.base, "management"]);
    await setSnapshot("b", PLAN_FEATURES.base);
    expect(featuresOf(await session(w.h.passwords.agentA))).toContain("management");
    expect(featuresOf(await session(w.h.passwords.agentB))).not.toContain("management");
    expect(featuresOf(await session(w.h.passwords.ownerB))).not.toContain("management");
  });

  it("snapshot hostil: lista vacia, no 500", async () => {
    await w.h.migrator.query(
      `UPDATE "Subscription" SET "featuresSnapshot" = '{"features":"management"}'::jsonb WHERE "tenantId" = $1`,
      [w.h.seed.a.id],
    );
    const res = await session(w.h.passwords.ownerA);
    expect(res.status).toBe(200);
    expect(featuresOf(res)).toEqual([]);
  });

  it("solo claves del catalogo y no cambia nada mas de la respuesta", async () => {
    await setSnapshot("a", PLAN_FEATURES.full);
    const res = await session(w.h.passwords.ownerA);
    const dto = PanelSessionResponseSchema.parse(res.body).data!;
    for (const key of dto.tenant!.features!) expect(FEATURE_KEYS).toContain(key);
    expect(Object.keys(dto).sort()).toEqual(["role", "tenant", "tenantId", "userId"]);
    expect(Object.keys(dto.tenant!).sort()).toEqual(["features", "timezone"]);
    expect(dto).toMatchObject({
      userId: w.h.seed.a.ownerId,
      role: "owner",
      tenantId: w.h.seed.a.id,
    });
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.text).not.toMatch(/@example\.com|passwordHash/);
  });

  it("superadmin: la ruta del panel no lo admite (sin tenant no hay features que leer)", async () => {
    const token = await w.signInRoot();
    const res = await request(w.app).get("/api/v1/session").set(w.as(token));
    expect(res.status).toBeGreaterThanOrEqual(401);
    expect(res.status).toBeLessThan(500);
    expect(JSON.stringify(res.body)).not.toContain("management");
  });
});
