import type { UserRole } from "@smartprop/shared";
import { describe, expect, it } from "vitest";
import { decodeAccessClaims, type AccessClaims } from "./claims";
import { decideAccess, homeForRole, loginRedirect } from "./guard";

const NOW = 1_700_000_000;

function claims(role: UserRole, overrides: Partial<AccessClaims> = {}): AccessClaims {
  const superadmin = role === "superadmin";
  return {
    role,
    aud: superadmin ? "admin" : "panel",
    mfa: superadmin,
    exp: NOW + 600,
    ...overrides,
  };
}

function decide(pathname: string, c: AccessClaims | null, hasRefreshToken = false) {
  return decideAccess({ pathname, search: "", claims: c, hasRefreshToken, nowSeconds: NOW });
}

describe("decideAccess: rutas publicas", () => {
  it("deja pasar lo que no es panel ni admin", () => {
    expect(decide("/", null)).toEqual({ type: "allow" });
    expect(decide("/ingresar", null)).toEqual({ type: "allow" });
    expect(decide("/panelista", null)).toEqual({ type: "allow" });
  });
});

describe("decideAccess: sin sesion", () => {
  it.each(["/panel", "/panel/leads", "/admin", "/admin/x"])(
    "%s sin cookies va al login con next",
    (path) => {
      expect(decide(path, null)).toEqual({
        type: "redirect",
        to: `/ingresar?next=${encodeURIComponent(path)}`,
      });
    },
  );

  it("conserva la query en next", () => {
    const result = decideAccess({
      pathname: "/panel/leads",
      search: "?estado=nuevo",
      claims: null,
      hasRefreshToken: false,
      nowSeconds: NOW,
    });
    expect(result).toEqual({
      type: "redirect",
      to: `/ingresar?next=${encodeURIComponent("/panel/leads?estado=nuevo")}`,
    });
  });

  it("con refresh token pero sin access vigente pide renovar", () => {
    expect(decide("/panel", null, true)).toEqual({ type: "refresh" });
    expect(decide("/admin", claims("superadmin", { exp: NOW - 1 }), true)).toEqual({
      type: "refresh",
    });
  });

  it("un access que vence en menos del margen se renueva antes", () => {
    expect(decide("/panel", claims("owner", { exp: NOW + 5 }), true)).toEqual({ type: "refresh" });
  });

  it("access vencido y sin refresh va al login", () => {
    expect(decide("/panel", claims("owner", { exp: NOW - 1 }))).toMatchObject({ type: "redirect" });
  });
});

describe("decideAccess: rol y prefijo", () => {
  it.each(["owner", "admin", "agent"] as const)("%s entra a /panel", (role) => {
    expect(decide("/panel/propiedades", claims(role))).toEqual({ type: "allow" });
  });

  it.each(["owner", "admin", "agent"] as const)("%s en /admin va a su area", (role) => {
    expect(decide("/admin", claims(role))).toEqual({ type: "redirect", to: "/panel" });
  });

  it("el superadmin con 2FA entra a /admin", () => {
    expect(decide("/admin/tenants", claims("superadmin"))).toEqual({ type: "allow" });
  });

  it("el superadmin en /panel va a /admin", () => {
    expect(decide("/panel", claims("superadmin"))).toEqual({ type: "redirect", to: "/admin" });
  });

  it("el superadmin sin 2FA completo no entra a /admin: vuelve al login", () => {
    const result = decide("/admin", claims("superadmin", { mfa: false }));
    expect(result).toEqual({
      type: "redirect",
      to: `/ingresar?next=${encodeURIComponent("/admin")}`,
    });
  });

  it("un token de otra superficie no sirve", () => {
    expect(decide("/panel", claims("owner", { aud: "admin" }))).toEqual({
      type: "redirect",
      to: "/admin",
    });
  });
});

describe("loginRedirect / homeForRole", () => {
  it("no filtra next fuera de las areas protegidas", () => {
    expect(loginRedirect("/otra")).toBe("/ingresar");
  });

  it("aterriza por rol (L12)", () => {
    expect(homeForRole("superadmin")).toBe("/admin");
    expect(homeForRole("owner")).toBe("/panel");
    expect(homeForRole("agent")).toBe("/panel");
  });
});

describe("decodeAccessClaims", () => {
  function token(payload: unknown): string {
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    return `${encode({ alg: "HS256", typ: "JWT" })}.${encode(payload)}.firma`;
  }

  it("lee rol, superficie, mfa y vencimiento", () => {
    expect(
      decodeAccessClaims(token({ role: "superadmin", aud: "admin", mfa: true, exp: NOW })),
    ).toEqual({ role: "superadmin", aud: "admin", mfa: true, exp: NOW });
    expect(decodeAccessClaims(token({ role: "owner", aud: "panel", exp: NOW }))).toEqual({
      role: "owner",
      aud: "panel",
      mfa: false,
      exp: NOW,
    });
  });

  it("devuelve null ante basura", () => {
    expect(decodeAccessClaims(undefined)).toBeNull();
    expect(decodeAccessClaims("")).toBeNull();
    expect(decodeAccessClaims("a.b")).toBeNull();
    expect(decodeAccessClaims("a.%%%.c")).toBeNull();
    expect(decodeAccessClaims(token({ role: "root", aud: "panel", exp: NOW }))).toBeNull();
    expect(decodeAccessClaims(token({ role: "owner", aud: "panel" }))).toBeNull();
    expect(decodeAccessClaims(`a.${"x".repeat(3000)}.c`)).toBeNull();
  });
});

describe("decideAccess: rutas del backoffice (B1, B2, B3)", () => {
  const ID = "00000000-0000-4000-8000-000000000001";
  const paths = [
    "/admin/inmobiliarias",
    `/admin/inmobiliarias/${ID}`,
    `/admin/inmobiliarias/${ID}/sitio`,
    `/admin/inmobiliarias/${ID}/onboarding`,
    "/admin/revision",
    `/admin/revision/errores/${ID}`,
  ];

  it.each(paths)("%s: solo el superadmin con 2FA entra", (path) => {
    expect(decide(path, claims("superadmin"))).toEqual({ type: "allow" });
    expect(decide(path, claims("superadmin", { mfa: false })).type).toBe("redirect");
    for (const role of ["owner", "admin", "agent"] as const) {
      expect(decide(path, claims(role))).toEqual({ type: "redirect", to: "/panel" });
    }
    expect(decide(path, null)).toEqual({
      type: "redirect",
      to: `/ingresar?next=${encodeURIComponent(path)}`,
    });
  });

  it("un token del panel con rol superadmin (aud distinta) no abre el backoffice", () => {
    expect(decide("/admin/revision", claims("superadmin", { aud: "panel" }))).toEqual({
      type: "redirect",
      to: `/ingresar?next=${encodeURIComponent("/admin/revision")}`,
    });
  });

  it("no confunde un prefijo parecido con el backoffice", () => {
    expect(decide("/administracion", null)).toEqual({ type: "allow" });
  });
});
