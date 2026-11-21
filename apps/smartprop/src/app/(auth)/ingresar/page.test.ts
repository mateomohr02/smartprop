import { afterEach, describe, expect, it, vi } from "vitest";
import type { AccessClaims } from "@/lib/auth/claims";

const state = vi.hoisted(() => ({ claims: null as AccessClaims | null, google: false }));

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
vi.mock("@/lib/api/server/context", () => ({ authCallContext: async () => ({ clientIp: {} }) }));
vi.mock("@/lib/api/server/auth-api", () => ({ googleLoginEnabled: async () => state.google }));
vi.mock("@/config/env", () => ({
  getEnv: () => ({ NEXT_PUBLIC_API_URL: "https://api.example.test/api/v1/" }),
}));

import LoginPage from "./page";

const soon = () => Math.floor(Date.now() / 1000) + 600;

afterEach(() => {
  state.claims = null;
  state.google = false;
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

  // D28: el boton solo existe si la API confirma que Google esta habilitado.
  type FormProps = { googleHref: string | null; notice: string | null };
  const formProps = (tree: unknown): FormProps | undefined =>
    (tree as { props: { children: { props: FormProps }[] } }).props.children[1]?.props;

  it("sin Google habilitado no pasa el enlace de Google al formulario", async () => {
    expect(formProps(await render())?.googleHref).toBeNull();
  });

  it("con Google habilitado pasa la URL de inicio de la API (sin barras dobles) y el aviso del rechazo", async () => {
    state.google = true;
    const props = formProps(await render({ error: "google" }));
    expect(props?.googleHref).toBe("https://api.example.test/api/v1/auth/google/start");
    expect(props?.notice).toBe("google");
  });
});
