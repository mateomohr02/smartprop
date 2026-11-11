import { describe, expect, it } from "vitest";
import {
  AcceptInvitationSchema,
  ForgotPasswordResponseSchema,
  ForgotPasswordSchema,
  LoginResponseSchema,
  LoginSchema,
  PasswordResetSchema,
  RefreshResponseSchema,
  SessionDtoSchema,
  TotpVerifySchema,
} from "./index.js";

const TENANT_ID = "3f2b8a2e-6c1d-4f0a-9b7e-1a2b3c4d5e6f";
const OTHER_TENANT_ID = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const USER_ID = "7d1c5f0e-2a3b-4c4d-8e9f-0a1b2c3d4e5f";

const tenant = {
  id: TENANT_ID,
  slug: "mohr",
  timezone: "America/Argentina/Cordoba",
  status: "active",
};
const ownerSession = {
  user: {
    id: USER_ID,
    tenantId: TENANT_ID,
    role: "owner",
    email: "o@mohr.com.ar",
    name: "Ana Pérez",
    isActive: true,
  },
  tenant,
  role: "owner",
};
const superSession = {
  user: {
    id: USER_ID,
    tenantId: null,
    role: "superadmin",
    email: "s@sb.ar",
    name: "Sofía Núñez",
    isActive: true,
  },
  tenant: null,
  role: "superadmin",
};

describe("LoginSchema", () => {
  it("normaliza el email a minúsculas y sin espacios", () => {
    const r = LoginSchema.parse({ email: "  Ana@Mohr.COM.ar ", password: "x" });
    expect(r.email).toBe("ana@mohr.com.ar");
  });

  it("no impone largo mínimo a la contraseña (error de credenciales genérico)", () => {
    expect(LoginSchema.safeParse({ email: "a@b.com", password: "123" }).success).toBe(true);
  });

  it("rechaza contraseña ausente o vacía, email inválido y contraseña gigante", () => {
    expect(LoginSchema.safeParse({ email: "a@b.com" }).success).toBe(false);
    expect(LoginSchema.safeParse({ email: "a@b.com", password: "" }).success).toBe(false);
    expect(LoginSchema.safeParse({ email: "a@b", password: "x" }).success).toBe(false);
    expect(LoginSchema.safeParse({ email: "a@b.com", password: "x".repeat(129) }).success).toBe(
      false,
    );
  });
});

describe("TotpVerifySchema", () => {
  it("acepta 6 dígitos", () => {
    expect(TotpVerifySchema.safeParse({ code: "012345" }).success).toBe(true);
  });

  it.each(["12345", "1234567", "12345a", "123 456", ""])("rechaza %j", (code) => {
    expect(TotpVerifySchema.safeParse({ code }).success).toBe(false);
  });
});

describe("SessionDtoSchema", () => {
  it("acepta sesión de tenant y de superadmin", () => {
    expect(SessionDtoSchema.safeParse(ownerSession).success).toBe(true);
    expect(SessionDtoSchema.safeParse(superSession).success).toBe(true);
  });

  it("rechaza rol que no coincide, tenant ausente para un rol de tenant y tenant ajeno", () => {
    expect(SessionDtoSchema.safeParse({ ...ownerSession, role: "agent" }).success).toBe(false);
    expect(SessionDtoSchema.safeParse({ ...ownerSession, tenant: null }).success).toBe(false);
    expect(
      SessionDtoSchema.safeParse({ ...ownerSession, tenant: { ...tenant, id: OTHER_TENANT_ID } })
        .success,
    ).toBe(false);
    expect(SessionDtoSchema.safeParse({ ...superSession, tenant }).success).toBe(false);
    expect(
      SessionDtoSchema.safeParse({ ...ownerSession, user: { ...ownerSession.user, name: "" } })
        .success,
    ).toBe(false);
  });

  it("descarta secretos anidados en user y tenant", () => {
    const parsed = SessionDtoSchema.parse({
      ...ownerSession,
      user: { ...ownerSession.user, passwordHash: "h", totpSecretEnc: "t" },
      tenant: { ...tenant, revalidateSecretEnc: "s" },
    });
    expect(parsed.user).not.toHaveProperty("passwordHash");
    expect(parsed.user).not.toHaveProperty("totpSecretEnc");
    expect(parsed.tenant).not.toHaveProperty("revalidateSecretEnc");
  });
});

describe("LoginResponseSchema (L12)", () => {
  it("superadmin con contraseña correcta: falta el segundo factor", () => {
    expect(LoginResponseSchema.safeParse({ requiresTwoFactor: true }).success).toBe(true);
  });

  it("superadmin va a /admin y los roles de tenant a /panel", () => {
    expect(
      LoginResponseSchema.safeParse({
        requiresTwoFactor: false,
        redirectTo: "/admin",
        session: superSession,
      }).success,
    ).toBe(true);
    for (const role of ["owner", "admin", "agent"] as const) {
      const session = { ...ownerSession, role, user: { ...ownerSession.user, role } };
      expect(
        LoginResponseSchema.safeParse({ requiresTwoFactor: false, redirectTo: "/panel", session })
          .success,
      ).toBe(true);
    }
  });

  it("rechaza una redirección que no corresponde al rol o una ruta desconocida", () => {
    expect(
      LoginResponseSchema.safeParse({
        requiresTwoFactor: false,
        redirectTo: "/panel",
        session: superSession,
      }).success,
    ).toBe(false);
    expect(
      LoginResponseSchema.safeParse({
        requiresTwoFactor: false,
        redirectTo: "/admin",
        session: ownerSession,
      }).success,
    ).toBe(false);
    expect(
      LoginResponseSchema.safeParse({
        requiresTwoFactor: false,
        redirectTo: "/otra",
        session: ownerSession,
      }).success,
    ).toBe(false);
  });

  it("rechaza un login completo sin sesión", () => {
    expect(
      LoginResponseSchema.safeParse({ requiresTwoFactor: false, redirectTo: "/panel" }).success,
    ).toBe(false);
  });
});

describe("RefreshResponseSchema", () => {
  it("devuelve la sesión", () => {
    expect(RefreshResponseSchema.safeParse({ session: ownerSession }).success).toBe(true);
    expect(RefreshResponseSchema.safeParse({}).success).toBe(false);
  });
});

describe("contraseña nueva: 9 vs 10 caracteres", () => {
  const nine = "a".repeat(9);
  const ten = "a".repeat(10);

  it("AcceptInvitationSchema", () => {
    expect(AcceptInvitationSchema.safeParse({ token: "tok", password: ten }).success).toBe(true);
    const bad = AcceptInvitationSchema.safeParse({ token: "tok", password: nine });
    expect(bad.success).toBe(false);
    if (!bad.success) expect(bad.error.issues[0]?.message).toMatch(/al menos 10 caracteres/);
    expect(AcceptInvitationSchema.safeParse({ token: "", password: ten }).success).toBe(false);
    // El nombre llega en la invitación: no se pide ni se acepta al aceptar.
    expect(
      AcceptInvitationSchema.parse({ token: "tok", password: ten, name: "Otro" }),
    ).not.toHaveProperty("name");
  });

  it("PasswordResetSchema", () => {
    expect(PasswordResetSchema.safeParse({ token: "tok", password: ten }).success).toBe(true);
    expect(PasswordResetSchema.safeParse({ token: "tok", password: nine }).success).toBe(false);
    expect(PasswordResetSchema.safeParse({ password: ten }).success).toBe(false);
  });
});

describe("ForgotPassword", () => {
  it("normaliza el email y rechaza uno inválido", () => {
    expect(ForgotPasswordSchema.parse({ email: "ANA@Mohr.com.ar" }).email).toBe("ana@mohr.com.ar");
    expect(ForgotPasswordSchema.safeParse({ email: "ana" }).success).toBe(false);
  });

  it("la respuesta es siempre la misma, exista o no la cuenta", () => {
    expect(ForgotPasswordResponseSchema.safeParse({ accepted: true }).success).toBe(true);
    expect(ForgotPasswordResponseSchema.safeParse({ accepted: false }).success).toBe(false);
  });
});
