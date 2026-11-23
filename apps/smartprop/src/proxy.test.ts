import { NextRequest } from "next/server";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { proxy } from "./proxy";

const fetchMock = vi.fn<typeof fetch>();

beforeAll(() => {
  process.env.NEXT_PUBLIC_API_URL = "https://api.example.test/api/v1";
  process.env.NEXT_PUBLIC_APP_URL = "https://example.test/smartprop";
  // Armado en runtime: los literales con forma de secreto los marca gitleaks.
  process.env.SMARTPROP_SERVER_SECRET = "p".repeat(40);
});

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

function jwt(claims: Record<string, unknown>): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "HS256", typ: "JWT" })}.${encode(claims)}.sig`;
}

const inMinutes = (minutes: number) => Math.floor(Date.now() / 1000) + minutes * 60;
const ownerToken = (exp = inMinutes(10)) => jwt({ role: "owner", aud: "panel", exp });
const adminToken = () => jwt({ role: "superadmin", aud: "admin", mfa: true, exp: inMinutes(10) });

function request(path: string, cookies: Record<string, string> = {}) {
  const cookie = Object.entries(cookies)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
  return new NextRequest(`http://localhost:3001/smartprop${path}`, {
    headers: {
      ...(cookie ? { cookie } : {}),
      "x-vercel-forwarded-for": "203.0.113.7",
    },
    nextConfig: { basePath: "/smartprop" },
  });
}

function location(response: Response): string | null {
  return response.headers.get("location");
}

describe("proxy: guard por prefijo y rol", () => {
  it("sin sesion lleva al login con next seguro", async () => {
    const response = await proxy(request("/panel/leads?estado=nuevo"));
    expect(response.status).toBe(307);
    expect(location(response)).toBe(
      `http://localhost:3001/smartprop/ingresar?next=${encodeURIComponent("/panel/leads?estado=nuevo")}`,
    );
  });

  it("un usuario del panel entra a /panel", async () => {
    const response = await proxy(request("/panel", { sp_access: ownerToken() }));
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(location(response)).toBeNull();
  });

  it("un usuario del panel en /admin vuelve a su area y no ve nada del backoffice", async () => {
    const response = await proxy(request("/admin/tenants", { sp_access: ownerToken() }));
    expect(location(response)).toBe("http://localhost:3001/smartprop/panel");
  });

  it("el superadmin con 2FA entra a /admin y en /panel va a /admin", async () => {
    const ok = await proxy(request("/admin", { sp_access: adminToken() }));
    expect(ok.headers.get("x-middleware-next")).toBe("1");
    const wrong = await proxy(request("/panel", { sp_access: adminToken() }));
    expect(location(wrong)).toBe("http://localhost:3001/smartprop/admin");
  });

  it("un access sin la superficie correcta no entra", async () => {
    const forged = jwt({ role: "superadmin", aud: "admin", exp: inMinutes(10) }); // sin mfa
    const response = await proxy(request("/admin", { sp_access: forged }));
    expect(location(response)).toContain("/smartprop/ingresar?next=");
  });
});

describe("proxy: renovacion de sesion", () => {
  const refresh = "proxy-refresh".padEnd(43, "r");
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

  function refreshResponse(newAccess: string) {
    const headers = new Headers({ "content-type": "application/json" });
    headers.append(
      "set-cookie",
      `sp_access=${newAccess.replace(/=/g, "")}; Max-Age=900; Path=/; HttpOnly`,
    );
    headers.append(
      "set-cookie",
      `sp_refresh=${"n".repeat(43)}; Max-Age=2592000; Path=/api/v1/auth; HttpOnly`,
    );
    return new Response(JSON.stringify({ status: "success", data: { session } }), {
      status: 200,
      headers,
    });
  }

  it("con el access vencido y un refresh valido renueva, fija cookies y deja pasar con la sesion nueva", async () => {
    vi.stubGlobal("fetch", fetchMock);
    const renewed = ownerToken();
    fetchMock.mockResolvedValue(refreshResponse(renewed));

    const response = await proxy(
      request("/panel", { sp_access: ownerToken(inMinutes(-5)), sp_refresh: refresh }),
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(url)).toBe("https://api.example.test/api/v1/auth/refresh");
    const headers = new Headers((init as RequestInit).headers);
    expect(headers.get("cookie")).toBe(`sp_refresh=${refresh}`);
    expect(headers.get("x-sp-client-ip")).toBe("203.0.113.7");
    expect(headers.get("x-sp-client-sig")).toMatch(/^[0-9a-f]{64}$/);

    expect(response.headers.get("x-middleware-next")).toBe("1");
    const setCookies = response.headers.getSetCookie();
    expect(
      setCookies.some(
        (c) => c.startsWith("sp_access=") && /HttpOnly/i.test(c) && /Secure/i.test(c),
      ),
    ).toBe(true);
    expect(setCookies.every((c) => /Path=\/smartprop/.test(c))).toBe(true);
    // El render que sigue ve las cookies nuevas aunque el navegador todavia no las tenga.
    expect(response.headers.get("x-middleware-request-cookie")).toContain(`sp_access=${renewed}`);
  });

  it("si la API rechaza el refresh (401 con cookies de borrado) borra las cookies y va al login", async () => {
    vi.stubGlobal("fetch", fetchMock);
    const rejected = new Response(JSON.stringify({ status: "fail", message: "x" }), {
      status: 401,
      headers: new Headers(),
    });
    rejected.headers.append("set-cookie", "sp_access=; Max-Age=0; Path=/; HttpOnly");
    rejected.headers.append("set-cookie", "sp_refresh=; Max-Age=0; Path=/api/v1/auth; HttpOnly");
    fetchMock.mockResolvedValue(rejected);
    const response = await proxy(request("/panel", { sp_refresh: "rechazado".padEnd(43, "q") }));

    expect(location(response)).toContain("/smartprop/ingresar?next=");
    const cleared = response.headers.getSetCookie();
    expect(cleared.some((c) => c.startsWith("sp_refresh=;") && /Max-Age=0/.test(c))).toBe(true);
  });

  it("carrera (401 sin Set-Cookie): NO borra cookies y va al login", async () => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ status: "fail", message: "x" }), { status: 401 }),
    );
    const response = await proxy(request("/panel", { sp_refresh: "carrera-p".padEnd(43, "q") }));
    expect(location(response)).toContain("/smartprop/ingresar?next=");
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it.each([400, 403, 404, 429, 500])(
    "la API responde %i: unavailable, no borra cookies",
    async (status) => {
      vi.stubGlobal("fetch", fetchMock);
      fetchMock.mockResolvedValue(new Response("{}", { status }));
      const response = await proxy(
        request("/panel", { sp_refresh: `status-${status}`.padEnd(43, "s") }),
      );
      expect(location(response)).toBe("http://localhost:3001/smartprop/ingresar?error=unavailable");
      expect(response.headers.getSetCookie()).toEqual([]);
    },
  );

  it("si la API no responde no borra las cookies", async () => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockRejectedValue(new TypeError("caida"));
    const response = await proxy(request("/panel", { sp_refresh: "sin-api".padEnd(43, "s") }));

    expect(location(response)).toBe("http://localhost:3001/smartprop/ingresar?error=unavailable");
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it("peticiones paralelas con la misma sesion hacen una sola renovacion", async () => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockImplementation(async () => refreshResponse(ownerToken()));
    const shared = "paralelo".padEnd(43, "p");
    const responses = await Promise.all(
      Array.from({ length: 6 }, () => proxy(request("/panel", { sp_refresh: shared }))),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    for (const response of responses) expect(response.headers.get("x-middleware-next")).toBe("1");
  });
});
