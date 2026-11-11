import { describe, expect, it } from "vitest";
import { InviteUserSchema, UpdateUserSchema, UserDtoSchema } from "./index.js";

const USER_ID = "7d1c5f0e-2a3b-4c4d-8e9f-0a1b2c3d4e5f";
const TENANT_ID = "3f2b8a2e-6c1d-4f0a-9b7e-1a2b3c4d5e6f";

describe("UserDtoSchema", () => {
  const agent = {
    id: USER_ID,
    tenantId: TENANT_ID,
    role: "agent",
    email: "ana@mohr.com.ar",
    isActive: true,
  };

  it("acepta un usuario de tenant y un superadmin sin tenant", () => {
    expect(UserDtoSchema.safeParse(agent).success).toBe(true);
    expect(UserDtoSchema.safeParse({ ...agent, role: "superadmin", tenantId: null }).success).toBe(
      true,
    );
  });

  it("rechaza rol desconocido, superadmin con tenant y usuario de tenant sin tenant", () => {
    expect(UserDtoSchema.safeParse({ ...agent, role: "root" }).success).toBe(false);
    expect(UserDtoSchema.safeParse({ ...agent, role: "superadmin" }).success).toBe(false);
    expect(UserDtoSchema.safeParse({ ...agent, tenantId: null }).success).toBe(false);
  });

  it("descarta passwordHash y totpSecretEnc", () => {
    const parsed = UserDtoSchema.parse({
      ...agent,
      passwordHash: "$2b$12$abc",
      totpSecretEnc: "cifrado",
    });
    expect(parsed).toEqual(agent);
    expect(parsed).not.toHaveProperty("passwordHash");
    expect(parsed).not.toHaveProperty("totpSecretEnc");
  });
});

describe("InviteUserSchema", () => {
  it("acepta admin o agent y normaliza el email", () => {
    const r = InviteUserSchema.parse({ email: "  Nuevo@Mohr.com.ar ", role: "agent" });
    expect(r).toEqual({ email: "nuevo@mohr.com.ar", role: "agent" });
    expect(InviteUserSchema.safeParse({ email: "a@b.com", role: "admin" }).success).toBe(true);
  });

  it("rechaza owner, superadmin, rol desconocido y email inválido", () => {
    expect(InviteUserSchema.safeParse({ email: "a@b.com", role: "owner" }).success).toBe(false);
    expect(InviteUserSchema.safeParse({ email: "a@b.com", role: "superadmin" }).success).toBe(
      false,
    );
    expect(InviteUserSchema.safeParse({ email: "a@b.com", role: "dios" }).success).toBe(false);
    expect(InviteUserSchema.safeParse({ email: "no-es-email", role: "agent" }).success).toBe(false);
  });
});

describe("UpdateUserSchema", () => {
  it("acepta un cambio de rol permitido", () => {
    expect(UpdateUserSchema.safeParse({ role: "admin" }).success).toBe(true);
  });

  it("rechaza un body vacío y un rol no asignable", () => {
    const empty = UpdateUserSchema.safeParse({});
    expect(empty.success).toBe(false);
    if (!empty.success) expect(empty.error.issues[0]?.message).toBe("No hay nada para actualizar");
    expect(UpdateUserSchema.safeParse({ role: "owner" }).success).toBe(false);
  });
});
