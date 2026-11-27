import { describe, expect, it } from "vitest";
import { PanelSessionDtoSchema, PanelSessionResponseSchema } from "./index.js";

const TENANT_ID = "3f2b8a2e-6c1d-4f0a-9b7e-1a2b3c4d5e6f";
const USER_ID = "7d1c5f0e-2a3b-4c4d-8e9f-0a1b2c3d4e5f";

describe("PanelSessionDtoSchema (GET /session)", () => {
  const owner = {
    userId: USER_ID,
    role: "owner",
    tenantId: TENANT_ID,
    tenant: { timezone: "America/Argentina/Cordoba" },
  };

  it("acepta la sesión de un usuario de tenant y la del superadmin sin tenant", () => {
    expect(PanelSessionDtoSchema.safeParse(owner).success).toBe(true);
    expect(PanelSessionResponseSchema.safeParse({ status: "success", data: owner }).success).toBe(
      true,
    );
    expect(
      PanelSessionDtoSchema.safeParse({ userId: USER_ID, role: "superadmin", tenant: null })
        .success,
    ).toBe(true);
  });

  it("descarta campos extra (sin PII)", () => {
    const parsed = PanelSessionDtoSchema.parse({ ...owner, email: "o@x.com", name: "Ana" });
    expect(Object.keys(parsed).sort()).toEqual(["role", "tenant", "tenantId", "userId"]);
  });

  it("rechaza rol, id, zona horaria y combinaciones de tenant inválidos", () => {
    expect(PanelSessionDtoSchema.safeParse({ ...owner, role: "root" }).success).toBe(false);
    expect(PanelSessionDtoSchema.safeParse({ ...owner, userId: "x" }).success).toBe(false);
    expect(PanelSessionDtoSchema.safeParse({ ...owner, tenant: null }).success).toBe(false);
    expect(PanelSessionDtoSchema.safeParse({ ...owner, tenantId: undefined }).success).toBe(false);
    expect(
      PanelSessionDtoSchema.safeParse({ ...owner, tenant: { timezone: "Cordoba" } }).success,
    ).toBe(false);
    expect(
      PanelSessionDtoSchema.safeParse({
        userId: USER_ID,
        role: "superadmin",
        tenantId: TENANT_ID,
        tenant: null,
      }).success,
    ).toBe(false);
  });

  it("acepta tenant.features opcional y valida cada clave", () => {
    const withFeatures = {
      ...owner,
      tenant: { ...owner.tenant, features: ["management", "blog"] },
    };
    expect(PanelSessionDtoSchema.parse(withFeatures).tenant?.features).toEqual([
      "management",
      "blog",
    ]);
    expect(
      PanelSessionDtoSchema.safeParse({ ...owner, tenant: { ...owner.tenant, features: [] } })
        .success,
    ).toBe(true);
    expect(PanelSessionDtoSchema.safeParse(owner).success).toBe(true);
    expect(
      PanelSessionDtoSchema.safeParse({ ...owner, tenant: { ...owner.tenant, features: ["nope"] } })
        .success,
    ).toBe(false);
  });
});
