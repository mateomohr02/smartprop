import { describe, expect, it } from "vitest";
import { TenantDtoSchema, TenantSlugSchema, TenantTimezoneSchema } from "./index.js";

const TENANT_ID = "3f2b8a2e-6c1d-4f0a-9b7e-1a2b3c4d5e6f";

describe("TenantSlugSchema", () => {
  it.each(["mohr", "inmobiliaria-mohr", "abc", "a".repeat(40), "inmo-123"])("acepta %s", (slug) => {
    expect(TenantSlugSchema.safeParse(slug).success).toBe(true);
  });

  it.each([
    ["muy corto", "ab"],
    ["muy largo", "a".repeat(41)],
    ["mayúsculas", "Mohr"],
    ["guion bajo", "inmo_mohr"],
    ["espacio", "inmo mohr"],
    ["acento", "córdoba"],
    ["vacío", ""],
  ])("rechaza %s", (_caso, slug) => {
    const r = TenantSlugSchema.safeParse(slug);
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toMatch(/3 a 40 caracteres/);
  });
});

describe("TenantTimezoneSchema", () => {
  it.each([
    "America/Argentina/Cordoba",
    "America/Argentina/Buenos_Aires",
    "America/Sao_Paulo",
    "Europe/Madrid",
  ])("acepta %s", (tz) => {
    expect(TenantTimezoneSchema.safeParse(tz).success).toBe(true);
  });

  it.each([
    ["inexistente", "America/Atlantida"],
    ["sin área", "Cordoba"],
    ["offset", "UTC-3"],
    ["minúsculas", "america/argentina/cordoba"],
    ["vacío", ""],
  ])("rechaza %s", (_caso, tz) => {
    const r = TenantTimezoneSchema.safeParse(tz);
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toMatch(/zona horaria/);
  });

  it("rechaza un valor que no es string", () => {
    expect(TenantTimezoneSchema.safeParse(undefined).success).toBe(false);
  });
});

describe("TenantDtoSchema", () => {
  const valid = {
    id: TENANT_ID,
    slug: "mohr",
    timezone: "America/Argentina/Cordoba",
    status: "active",
  };

  it("acepta un tenant válido", () => {
    expect(TenantDtoSchema.safeParse(valid).success).toBe(true);
  });

  it("rechaza estado, id o slug inválidos", () => {
    expect(TenantDtoSchema.safeParse({ ...valid, status: "suspended" }).success).toBe(false);
    expect(TenantDtoSchema.safeParse({ ...valid, id: "123" }).success).toBe(false);
    expect(TenantDtoSchema.safeParse({ ...valid, slug: "X" }).success).toBe(false);
  });

  it("descarta campos secretos o internos", () => {
    const parsed = TenantDtoSchema.parse({
      ...valid,
      revalidateSecretEnc: "cifrado",
      vercelProjectId: "prj_1",
    });
    expect(parsed).toEqual(valid);
    expect(parsed).not.toHaveProperty("revalidateSecretEnc");
  });
});
