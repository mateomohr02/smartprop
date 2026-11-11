import { describe, expect, it } from "vitest";
import { SUPERADMIN, TENANT_A, TENANT_B, TENANTS } from "./index.js";

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("seed de prueba", () => {
  it("los tenants A y B son distintos en id, slug y claves", () => {
    expect(TENANT_A.id).not.toBe(TENANT_B.id);
    expect(TENANT_A.slug).not.toBe(TENANT_B.slug);
    expect(TENANT_A.siteApiKey).not.toBe(TENANT_B.siteApiKey);
  });

  it("los ids son UUID validos y las claves HMAC cumplen el minimo de 32 caracteres", () => {
    for (const tenant of TENANTS) {
      expect(tenant.id).toMatch(UUID_V4);
      expect(tenant.siteApiKey.length).toBeGreaterThanOrEqual(32);
    }
  });

  it("respeta el seed documentado: zona horaria, plan e idiomas", () => {
    expect(TENANT_A).toMatchObject({
      timezone: "America/Argentina/Cordoba",
      plan: "premium",
      locales: ["es", "pt"],
    });
    expect(TENANT_B).toMatchObject({
      timezone: "America/Sao_Paulo",
      plan: "base",
      locales: ["es"],
    });
  });

  it("todo email es de un dominio reservado y es unico", () => {
    const emails = [
      SUPERADMIN.email,
      ...TENANTS.flatMap((t) => [t.users.owner, t.users.admin, t.users.agent].map((u) => u.email)),
    ];
    for (const email of emails) expect(email).toMatch(/@example\.com$/);
    expect(new Set(emails).size).toBe(emails.length);
  });
});
