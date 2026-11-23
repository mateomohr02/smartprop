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

function call(options: { site?: string | null; cookies?: Record<string, string>; next?: string }) {
  const cookie = Object.entries(options.cookies ?? {})
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  if (options.site !== null) headers["sec-fetch-site"] = options.site ?? "same-origin";
  const next = encodeURIComponent(options.next ?? "/panel/leads");
  return GET(
    new NextRequest(`http://localhost:3001/smartprop/sesion/renovar?next=${next}`, {
      headers,
      nextConfig: { basePath: "/smartprop" },
    }),
  );
}

const refresh = "renovar".padEnd(43, "r");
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

function okResponse() {
  const response = new Response(JSON.stringify({ status: "success", data: { session } }), {
    status: 200,
  });
  response.headers.append("set-cookie", `sp_access=${"a".repeat(20)}; Max-Age=900; Path=/`);
  response.headers.append(
    "set-cookie",
    `sp_refresh=${"n".repeat(43)}; Max-Age=2592000; Path=/api/v1/auth`,
  );
  return response;
}

describe("GET /sesion/renovar: Sec-Fetch-Site", () => {
  it.each(["cross-site", "same-site", "bogus", null] as const)(
    "Sec-Fetch-Site=%s: redireccion inocua al login, sin llamar a la API ni tocar cookies",
    async (site) => {
      vi.stubGlobal("fetch", fetchMock);
      const response = await call({ site, cookies: { sp_refresh: refresh } });
      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toBe(
        `https://example.test/smartprop/ingresar?next=${encodeURIComponent("/panel/leads")}&error=session`,
      );
      // El login no debe rebotar al panel con `error=session` (evita el bucle de redirecciones).
      expect(response.headers.get("location")).toContain("error=session");
      expect(response.headers.getSetCookie()).toEqual([]);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it.each(["same-origin", "none"])("Sec-Fetch-Site=%s: renueva", async (site) => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockResolvedValue(okResponse());
    const response = await call({ site, cookies: { sp_refresh: refresh } });
    expect(response.headers.get("location")).toBe("https://example.test/smartprop/panel/leads");
    const cookies = response.headers.getSetCookie();
    expect(cookies.some((c) => c.startsWith("sp_access="))).toBe(true);
    expect(cookies.some((c) => c.startsWith("sp_renewed=1"))).toBe(true);
  });
});

describe("GET /sesion/renovar: ramas", () => {
  it("alreadyRenewed: va al login SIN borrar cookies ni llamar a la API, y marca el fin de sesion", async () => {
    vi.stubGlobal("fetch", fetchMock);
    const response = await call({ cookies: { sp_refresh: refresh, sp_renewed: "1" } });
    expect(response.headers.get("location")).toBe(
      `https://example.test/smartprop/ingresar?next=${encodeURIComponent("/panel/leads")}&error=session`,
    );
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rechazo real de la API (401 con borrado): borra las cookies y va al login", async () => {
    vi.stubGlobal("fetch", fetchMock);
    const rejected = new Response("{}", { status: 401 });
    rejected.headers.append("set-cookie", "sp_access=; Max-Age=0; Path=/");
    rejected.headers.append("set-cookie", "sp_refresh=; Max-Age=0; Path=/api/v1/auth");
    fetchMock.mockResolvedValue(rejected);
    const response = await call({ cookies: { sp_refresh: "rechazo".padEnd(43, "x") } });
    expect(response.headers.get("location")).toContain(
      "https://example.test/smartprop/ingresar?next=",
    );
    expect(
      response.headers
        .getSetCookie()
        .some((c) => c.startsWith("sp_refresh=;") && /Max-Age=0/.test(c)),
    ).toBe(true);
  });

  it("carrera (401 sin cookies): no borra la sesion", async () => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockResolvedValue(new Response("{}", { status: 401 }));
    const response = await call({ cookies: { sp_refresh: "carrera".padEnd(43, "x") } });
    expect(response.headers.get("location")).toContain(
      "https://example.test/smartprop/ingresar?next=",
    );
    const cookies = response.headers.getSetCookie();
    expect(cookies.some((c) => /^sp_(access|refresh|profile)=;/.test(c))).toBe(false);
    expect(cookies.some((c) => c.startsWith("sp_renewed=1"))).toBe(true);
  });

  it("API caida: unavailable sin borrar nada", async () => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockRejectedValue(new TypeError("caida"));
    const response = await call({ cookies: { sp_refresh: "caida-r".padEnd(43, "x") } });
    expect(response.headers.get("location")).toBe(
      "https://example.test/smartprop/ingresar?error=unavailable",
    );
    expect(response.headers.getSetCookie()).toEqual([]);
  });
});

describe("GET /sesion/renovar · pedido como lo entrega Next a un Route Handler", () => {
  it("sin basePath en nextUrl y con el host interno: el destino igual lleva /smartprop y no expone el host", async () => {
    const response = await GET(
      new NextRequest("http://localhost:7103/sesion/renovar?next=%2Fpanel", {
        headers: { "sec-fetch-site": "same-origin" },
      }),
    );
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://example.test/smartprop/ingresar?next=%2Fpanel",
    );
  });
});
