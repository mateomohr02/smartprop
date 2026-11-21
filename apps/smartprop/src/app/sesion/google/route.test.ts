import { NextRequest } from "next/server";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-vercel-forwarded-for": "203.0.113.7" }),
}));

import { GET } from "./route";

const fetchMock = vi.fn<typeof fetch>();

beforeAll(() => {
  process.env.NEXT_PUBLIC_API_URL = "https://api.example.test/api/v1";
  process.env.NEXT_PUBLIC_APP_URL = "https://example.test/smartprop";
  process.env.SMARTPROP_SERVER_SECRET = "p".repeat(40);
});

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

function call(query: string) {
  return GET(
    new NextRequest(`http://localhost:3001/smartprop/sesion/google${query}`, {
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

describe("GET /sesion/google (D28)", () => {
  it("sin ticket vuelve al login con el error generico y no llama a la API", async () => {
    vi.stubGlobal("fetch", fetchMock);
    const response = await call("");
    expect(response.headers.get("location")).toContain("/smartprop/ingresar?error=google");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("canjea el ticket, fija las cookies en el dominio del panel y va a /panel", async () => {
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
    expect(response.headers.get("location")).toBe("https://example.test/smartprop/panel");
    const set = response.headers.getSetCookie().join("\n");
    expect(set).toContain("sp_access=acc.token-1");
    expect(set).toContain("sp_refresh=ref-token-1");
    expect(set).toContain("sp_profile=");
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(url)).toBe("https://api.example.test/api/v1/auth/google/exchange");
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({ ticket: "t".repeat(40) });
  });

  it("un 401 de la API es el mismo error generico, sin cookies de sesion", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ status: "error", message: "Credenciales invalidas" }), {
        status: 401,
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const response = await call(`?ticket=${"t".repeat(40)}`);
    expect(response.headers.get("location")).toContain("/smartprop/ingresar?error=google");
    expect(response.headers.getSetCookie().join("")).not.toContain("sp_access");
  });

  it("un ticket demasiado largo ni se envia", async () => {
    vi.stubGlobal("fetch", fetchMock);
    const response = await call(`?ticket=${"t".repeat(400)}`);
    expect(response.headers.get("location")).toContain("error=google");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
