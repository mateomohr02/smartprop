import { createHash } from "node:crypto";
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

const providers = (google: boolean) =>
  new Response(JSON.stringify({ status: "success", data: { google } }), { status: 200 });

describe("GET /sesion/google/inicio (D28, anti login CSRF)", () => {
  it("fija el binding en una cookie httpOnly y manda a la API solo su hash (bh)", async () => {
    fetchMock.mockResolvedValue(providers(true));
    vi.stubGlobal("fetch", fetchMock);
    const response = await GET();
    expect(response.status).toBe(307);
    const cookie = response.headers.getSetCookie().find((c) => c.startsWith("sp_google_bind="))!;
    const binding = /^sp_google_bind=([^;]+)/.exec(cookie)![1]!;
    expect(binding).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/SameSite=lax/i);
    expect(cookie).toMatch(/Path=\/smartprop\/sesion\/google(;|$)/);
    expect(cookie).toMatch(/Max-Age=600/i);

    const target = new URL(response.headers.get("location")!);
    expect(target.origin + target.pathname).toBe(
      "https://api.example.test/api/v1/auth/google/start",
    );
    const bh = target.searchParams.get("bh")!;
    expect(bh).toBe(createHash("sha256").update(binding).digest("base64url"));
    // El binding NUNCA viaja en la URL.
    expect(response.headers.get("location")).not.toContain(binding);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("cada inicio genera un binding distinto", async () => {
    fetchMock.mockImplementation(async () => providers(true));
    vi.stubGlobal("fetch", fetchMock);
    const first = (await GET()).headers.getSetCookie().join();
    const second = (await GET()).headers.getSetCookie().join();
    expect(first).not.toBe(second);
  });

  it("con Google apagado (la API dice false) vuelve al login sin fijar cookie ni ir a la API de Google", async () => {
    fetchMock.mockResolvedValue(providers(false));
    vi.stubGlobal("fetch", fetchMock);
    const response = await GET();
    expect(response.headers.get("location")).toBe(
      "https://example.test/smartprop/ingresar?error=google",
    );
    expect(response.headers.getSetCookie().join("")).not.toContain("sp_google_bind=");
  });
});
