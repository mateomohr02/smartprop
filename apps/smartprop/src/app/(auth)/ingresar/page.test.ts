import { afterEach, describe, expect, it, vi } from "vitest";
import type { AccessClaims } from "@/lib/auth/claims";

const state = vi.hoisted(() => ({ claims: null as AccessClaims | null }));

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));
vi.mock("@/lib/auth/session", () => ({
  getSessionView: async () =>
    state.claims
      ? { claims: state.claims, profile: { name: "", role: state.claims.role, tenant: null } }
      : null,
}));
vi.mock("@/modules/auth/actions/login.action", () => ({ loginAction: vi.fn() }));
vi.mock("@/modules/auth/components/login-form", () => ({ LoginForm: () => null }));

import LoginPage from "./page";

const soon = () => Math.floor(Date.now() / 1000) + 600;

afterEach(() => {
  state.claims = null;
});

function render(params: Record<string, string> = {}) {
  return LoginPage({ searchParams: Promise.resolve(params) });
}

describe("/ingresar usa la misma decision que el guard", () => {
  it("owner con sesion vigente va al panel", async () => {
    state.claims = { role: "owner", aud: "panel", mfa: false, exp: soon() };
    await expect(render()).rejects.toThrow("REDIRECT:/panel");
  });

  it("superadmin con 2FA va a /admin", async () => {
    state.claims = { role: "superadmin", aud: "admin", mfa: true, exp: soon() };
    await expect(render()).rejects.toThrow("REDIRECT:/admin");
  });

  it("superadmin SIN mfa NO rebota a /admin (evita el bucle login <-> admin): muestra el formulario", async () => {
    state.claims = { role: "superadmin", aud: "admin", mfa: false, exp: soon() };
    await expect(render()).resolves.toBeTruthy();
  });

  it("claims de panel con rol superadmin (aud inconsistente) tampoco rebotan", async () => {
    state.claims = { role: "superadmin", aud: "panel", mfa: true, exp: soon() };
    await expect(render()).resolves.toBeTruthy();
  });

  it("con ?error= (sesion terminada o API caida) no rebota aunque haya claims validos", async () => {
    state.claims = { role: "owner", aud: "panel", mfa: false, exp: soon() };
    await expect(render({ error: "session" })).resolves.toBeTruthy();
  });

  it("sin sesion muestra el formulario", async () => {
    await expect(render()).resolves.toBeTruthy();
  });
});
