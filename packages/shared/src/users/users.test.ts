import { describe, expect, it } from "vitest";
import {
  InvitationDtoSchema,
  InvitationListResponseSchema,
  InviteUserResponseSchema,
  InviteUserSchema,
  UpdateUserSchema,
  UserDtoSchema,
} from "./index.js";

const USER_ID = "7d1c5f0e-2a3b-4c4d-8e9f-0a1b2c3d4e5f";
const TENANT_ID = "3f2b8a2e-6c1d-4f0a-9b7e-1a2b3c4d5e6f";

describe("UserDtoSchema", () => {
  const agent = {
    id: USER_ID,
    tenantId: TENANT_ID,
    role: "agent",
    email: "ana@mohr.com.ar",
    name: "Ana Pérez",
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

  it("exige el nombre", () => {
    const { name: _name, ...sinNombre } = agent;
    expect(UserDtoSchema.safeParse(sinNombre).success).toBe(false);
    expect(UserDtoSchema.safeParse({ ...agent, name: "" }).success).toBe(false);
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
  const base = { email: "a@b.com", name: "Nuevo Agente", role: "agent" };

  it("acepta admin o agent, normaliza el email y recorta el nombre", () => {
    const r = InviteUserSchema.parse({
      email: "  Nuevo@Mohr.com.ar ",
      name: "  Nuevo Agente ",
      role: "agent",
    });
    expect(r).toEqual({ email: "nuevo@mohr.com.ar", name: "Nuevo Agente", role: "agent" });
    expect(InviteUserSchema.safeParse({ ...base, role: "admin" }).success).toBe(true);
  });

  it("rechaza owner, superadmin, rol desconocido y email inválido", () => {
    expect(InviteUserSchema.safeParse({ ...base, role: "owner" }).success).toBe(false);
    expect(InviteUserSchema.safeParse({ ...base, role: "superadmin" }).success).toBe(false);
    expect(InviteUserSchema.safeParse({ ...base, role: "dios" }).success).toBe(false);
    expect(InviteUserSchema.safeParse({ ...base, email: "no-es-email" }).success).toBe(false);
  });

  it("exige el nombre", () => {
    const { name: _name, ...sinNombre } = base;
    const r = InviteUserSchema.safeParse(sinNombre);
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe("El nombre es obligatorio");
    expect(InviteUserSchema.safeParse({ ...base, name: "   " }).success).toBe(false);
  });
});

describe("UpdateUserSchema", () => {
  it("acepta un cambio de rol permitido, de nombre, o ambos", () => {
    expect(UpdateUserSchema.safeParse({ role: "admin" }).success).toBe(true);
    expect(UpdateUserSchema.safeParse({ name: "Ana María Núñez" }).success).toBe(true);
    expect(UpdateUserSchema.safeParse({ role: "agent", name: "Ana" }).success).toBe(true);
  });

  it("rechaza un body vacío y un rol no asignable", () => {
    const empty = UpdateUserSchema.safeParse({});
    expect(empty.success).toBe(false);
    if (!empty.success) expect(empty.error.issues[0]?.message).toBe("No hay nada para actualizar");
    expect(UpdateUserSchema.safeParse({ role: "owner" }).success).toBe(false);
  });

  it("rechaza un nombre inválido aunque venga con rol válido", () => {
    expect(UpdateUserSchema.safeParse({ role: "admin", name: "" }).success).toBe(false);
    expect(UpdateUserSchema.safeParse({ name: "x".repeat(121) }).success).toBe(false);
  });
});

describe("InvitationDtoSchema", () => {
  const invitation = {
    id: USER_ID,
    email: "nuevo@mohr.com.ar",
    name: "Nuevo Agente",
    role: "agent",
    status: "pending",
    expiresAt: "2026-11-19T12:00:00.000Z",
  };

  it("acepta una invitación pendiente de admin o agent", () => {
    expect(InvitationDtoSchema.safeParse(invitation).success).toBe(true);
    expect(InvitationDtoSchema.safeParse({ ...invitation, role: "admin" }).success).toBe(true);
  });

  it("rechaza el rol owner, el email inválido y un estado distinto de pending", () => {
    expect(InvitationDtoSchema.safeParse({ ...invitation, role: "owner" }).success).toBe(false);
    expect(InvitationDtoSchema.safeParse({ ...invitation, email: "no-es-email" }).success).toBe(
      false,
    );
    expect(InvitationDtoSchema.safeParse({ ...invitation, status: "accepted" }).success).toBe(
      false,
    );
  });

  it("rechaza id no uuid y vencimiento no ISO", () => {
    expect(InvitationDtoSchema.safeParse({ ...invitation, id: "1" }).success).toBe(false);
    expect(InvitationDtoSchema.safeParse({ ...invitation, expiresAt: "mañana" }).success).toBe(
      false,
    );
  });

  it("descarta token, tokenHash y tenantId", () => {
    const parsed = InvitationDtoSchema.parse({
      ...invitation,
      token: "t",
      tokenHash: "h",
      tenantId: TENANT_ID,
    });
    expect(parsed).toEqual(invitation);
  });

  it("la lista y la respuesta de POST /users usan el mismo DTO", () => {
    expect(InvitationListResponseSchema.safeParse([invitation, invitation]).success).toBe(true);
    expect(InvitationListResponseSchema.safeParse([{ ...invitation, role: "owner" }]).success).toBe(
      false,
    );
    expect(InviteUserResponseSchema.safeParse(invitation).success).toBe(true);
  });
});
