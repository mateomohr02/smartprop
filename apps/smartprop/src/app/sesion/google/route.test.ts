import { NextRequest } from "next/server";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-vercel-forwarded-for": "203.0.113.7" }),
}));

import { GET } from "./route";

const fetchMock = vi.fn<typeof fetch>();
const BINDING = "B".repeat(43);

beforeAll(() => {
  process.env.NEXT_PUBLIC_API_URL = "https://api.example.test/api/v1";
  process.env.NEXT_PUBLIC_APP_URL = "https://example.test/smartprop";
  process.env.SMARTPROP_SERVER_SECRET = "p".repeat(40);
});

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

function call(query: string, cookie: string | null = `sp_google_bind=${BINDING}`) {
  return GET(
    new NextRequest(`http://localhost:3001/smartprop/sesion/google${query}`, {
      headers: cookie ? { cookie } : {},
      nextConfig: { basePath: "/smartprop" },
    }),
  );
}

const session = {
  user: {
    id: "11111111-1111-4111-8111-111111111111",
    tenantId: "22222222-2222-4222-8222-222222222222",
    role: "owner",
    email: "ana@example.test",
    name: "Ana Pérez",
    isActive: true,
  },
  tenant: {
    id: "22222222-2222-4222-8222-222222222222",
    slug: "inmobiliaria-mohr",
    timezone: "America/Argentina/Buenos_Aires",
    status: "active",
  },
  role: "owner",
};

/** La cookie del binding se borra siempre (de un solo uso). */
const clearsBinding = (response: Response) =>
  response.headers
    .getSetCookie()
    .some((c) => c.startsWith("sp_google_bind=;") && /Max-Age=0/i.test(c));

describe("GET /sesion/google (D28)", () => {
  it("sin ticket vuelve al login con el error generico y no llama a la API", async () => {
    vi.stubGlobal("fetch", fetchMock);
    const response = await call("");
    expect(response.headers.get("location")).toContain("/smartprop/ingresar?error=google");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(clearsBinding(response)).toBe(true);
  });

  it("sin la cookie del binding (otro navegador) falla SIN llamar a la API", async () => {
    vi.stubGlobal("fetch", fetchMock);
    const response = await call(`?ticket=${"t".repeat(40)}`, null);
    expect(response.headers.get("location")).toContain("/smartprop/ingresar?error=google");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(response.headers.getSetCookie().join("")).not.toContain("sp_access");
  });

  it("con un binding mal formado en la cookie tampoco llama a la API", async () => {
    vi.stubGlobal("fetch", fetchMock);
    const response = await call(`?ticket=${"t".repeat(40)}`, "sp_google_bind=corto");
    expect(response.headers.get("location")).toContain("error=google");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("canjea el ticket con el binding, fija las cookies en el dominio del panel, borra el binding y navega a /panel con una pagina de carga", async () => {
    const headers = new Headers({ "Content-Type": "application/json" });
    headers.append("Set-Cookie", "sp_access=acc.token-1; Max-Age=900; Path=/; HttpOnly; Secure");
    headers.append("Set-Cookie", "sp_refresh=ref-token-1; Max-Age=2592000; Path=/api/v1/auth");
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          status: "success",
          data: { requiresTwoFactor: false, redirectTo: "/panel", session },
        }),
        { status: 200, headers },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const response = await call(`?ticket=${"t".repeat(40)}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    const html = await response.text();
    expect(html).toContain(
      '<meta http-equiv="refresh" content="0;url=https://example.test/smartprop/panel">',
    );
    expect(html).toContain("Ingresando a tu panel…");
    expect(html).toContain('<a href="https://example.test/smartprop/panel">Continuar</a>');
    const set = response.headers.getSetCookie().join("\n");
    expect(set).toContain("sp_access=acc.token-1");
    expect(set).toContain("sp_refresh=ref-token-1");
    expect(set).toContain("sp_profile=");
    expect(clearsBinding(response)).toBe(true);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(url)).toBe("https://api.example.test/api/v1/auth/google/exchange");
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({
      ticket: "t".repeat(40),
      binding: BINDING,
    });
  });

  it("un 401 de la API es el mismo error generico, sin cookies de sesion y con el binding borrado", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ status: "error", message: "Credenciales invalidas" }), {
        status: 401,
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const response = await call(`?ticket=${"t".repeat(40)}`);
    expect(response.headers.get("location")).toContain("/smartprop/ingresar?error=google");
    expect(response.headers.getSetCookie().join("")).not.toContain("sp_access");
    expect(clearsBinding(response)).toBe(true);
  });

  it("un ticket demasiado largo ni se envia", async () => {
    vi.stubGlobal("fetch", fetchMock);
    const response = await call(`?ticket=${"t".repeat(500)}`);
    expect(response.headers.get("location")).toContain("error=google");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
