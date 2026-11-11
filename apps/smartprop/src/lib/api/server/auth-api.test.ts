import type { SessionDto } from "@smartprop/shared";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  forgotPasswordRequest,
  loginRequest,
  logoutRequest,
  refreshSession,
  verifyTwoFactorRequest,
} from "./auth-api";
import { parseRetryAfter } from "./transport";

const ctx = {
  clientIp: { "X-SP-Client-Ip": "203.0.113.7", "X-SP-Client-Ts": "1", "X-SP-Client-Sig": "s" },
};

const owner: SessionDto = {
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

const refreshValue = "r".repeat(43);
const accessValue = "a".repeat(20);

function apiResponse(
  status: number,
  body: unknown,
  extra: { cookies?: string[]; headers?: Record<string, string> } = {},
): Response {
  const headers = new Headers({ "content-type": "application/json", ...extra.headers });
  for (const cookie of extra.cookies ?? []) headers.append("set-cookie", cookie);
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers });
}

const sessionCookies = [
  `sp_access=${accessValue}; Max-Age=900; Path=/; HttpOnly; Secure; SameSite=Lax`,
  `sp_refresh=${refreshValue}; Max-Age=2592000; Path=/api/v1/auth; HttpOnly; Secure; SameSite=Lax`,
];

const fetchMock = vi.fn<typeof fetch>();

beforeAll(() => {
  process.env.NEXT_PUBLIC_API_URL = "https://api.example.test/api/v1";
  process.env.NEXT_PUBLIC_APP_URL = "https://example.test/smartprop";
});

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

function stubFetch() {
  vi.stubGlobal("fetch", fetchMock);
}

function lastCall() {
  const [url, init] = fetchMock.mock.calls.at(-1) ?? [];
  const headers = new Headers((init as RequestInit | undefined)?.headers);
  return { url: String(url), init: init as RequestInit, headers };
}

describe("loginRequest", () => {
  it("manda el cuerpo, la IP firmada y ningun Origin ni Authorization; devuelve cookies + perfil", async () => {
    stubFetch();
    fetchMock.mockResolvedValue(
      apiResponse(
        200,
        {
          status: "success",
          data: { requiresTwoFactor: false, redirectTo: "/panel", session: owner },
        },
        { cookies: sessionCookies },
      ),
    );

    const result = await loginRequest({ email: "ana@example.test", password: "x" }, ctx);

    const { url, init, headers } = lastCall();
    expect(url).toBe("https://api.example.test/api/v1/auth/login");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ email: "ana@example.test", password: "x" });
    expect(headers.get("x-sp-client-ip")).toBe("203.0.113.7");
    expect(headers.get("x-sp-client-sig")).toBe("s");
    expect(headers.has("origin")).toBe(false);
    expect(headers.has("authorization")).toBe(false);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.cookies.map((c) => c.name)).toEqual(["sp_access", "sp_refresh", "sp_profile"]);
    // El perfil vive tanto como el refresh.
    expect(result.cookies.find((c) => c.name === "sp_profile")?.maxAge).toBe(2592000);
  });

  it("el superadmin con contraseña correcta recibe solo el desafio 2FA, sin perfil", async () => {
    stubFetch();
    fetchMock.mockResolvedValue(
      apiResponse(
        200,
        { status: "success", data: { requiresTwoFactor: true } },
        { cookies: [`sp_2fa=${refreshValue}; Max-Age=300; Path=/api/v1/auth/login/2fa; HttpOnly`] },
      ),
    );
    const result = await loginRequest({ email: "root@example.test", password: "x" }, ctx);
    expect(result.ok && result.data.requiresTwoFactor).toBe(true);
    expect(result.ok && result.cookies.map((c) => c.name)).toEqual(["sp_2fa"]);
  });

  it.each([
    [401, "invalid"],
    [403, "invalid"],
    [422, "validation"],
    [500, "unavailable"],
    [503, "unavailable"],
  ] as const)("mapea %i a %s", async (status, kind) => {
    stubFetch();
    fetchMock.mockResolvedValue(
      apiResponse(status, { status: "fail", message: "texto de la API" }),
    );
    const result = await loginRequest({ email: "a@example.test", password: "x" }, ctx);
    expect(result).toEqual({ ok: false, failure: { kind } });
  });

  it("429 trae el Retry-After", async () => {
    stubFetch();
    fetchMock.mockResolvedValue(
      apiResponse(
        429,
        { status: "fail", code: "RATE_LIMITED", message: "x" },
        { headers: { "Retry-After": "420" } },
      ),
    );
    const result = await loginRequest({ email: "a@example.test", password: "x" }, ctx);
    expect(result).toEqual({ ok: false, failure: { kind: "locked", retryAfterSeconds: 420 } });
  });

  it("un error de red es 'unavailable' (no se filtra el detalle)", async () => {
    stubFetch();
    fetchMock.mockRejectedValue(new TypeError("fetch failed: ECONNREFUSED 10.0.0.5"));
    const result = await loginRequest({ email: "a@example.test", password: "x" }, ctx);
    expect(result).toEqual({ ok: false, failure: { kind: "unavailable" } });
  });

  it("una respuesta con forma inesperada es 'unavailable'", async () => {
    stubFetch();
    fetchMock.mockResolvedValue(apiResponse(200, { status: "success", data: { hola: 1 } }));
    const result = await loginRequest({ email: "a@example.test", password: "x" }, ctx);
    expect(result).toEqual({ ok: false, failure: { kind: "unavailable" } });
  });
});

describe("verifyTwoFactorRequest", () => {
  it("reenvia el desafio como cookie sp_2fa y el codigo en el cuerpo", async () => {
    stubFetch();
    fetchMock.mockResolvedValue(apiResponse(401, { status: "fail", message: "x" }));
    const result = await verifyTwoFactorRequest("123456", refreshValue, ctx);
    const { url, init, headers } = lastCall();
    expect(url).toBe("https://api.example.test/api/v1/auth/login/2fa");
    expect(headers.get("cookie")).toBe(`sp_2fa=${refreshValue}`);
    expect(JSON.parse(String(init.body))).toEqual({ code: "123456" });
    expect(result).toEqual({ ok: false, failure: { kind: "invalid" } });
  });
});

describe("forgotPasswordRequest", () => {
  it("devuelve ok sin datos", async () => {
    stubFetch();
    fetchMock.mockResolvedValue(apiResponse(200, { status: "success", data: { accepted: true } }));
    const result = await forgotPasswordRequest("a@example.test", ctx);
    expect(result).toMatchObject({ ok: true });
  });
});

describe("logoutRequest", () => {
  it("llama a la API con el refresh y siempre devuelve las cookies de borrado", async () => {
    stubFetch();
    fetchMock.mockRejectedValue(new TypeError("red caida"));
    const cleared = await logoutRequest(refreshValue, ctx);
    expect(lastCall().headers.get("cookie")).toBe(`sp_refresh=${refreshValue}`);
    expect(cleared.every((c) => c.maxAge === 0)).toBe(true);
  });

  it("sin refresh no llama a la API", async () => {
    stubFetch();
    await logoutRequest(undefined, ctx);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("refreshSession", () => {
  function refreshOk() {
    return apiResponse(
      200,
      { status: "success", data: { session: owner } },
      { cookies: sessionCookies },
    );
  }

  it("serializa por sesion: peticiones concurrentes hacen UNA sola renovacion", async () => {
    stubFetch();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    fetchMock.mockImplementation(async () => {
      await gate;
      return refreshOk();
    });

    const token = "serializado".padEnd(43, "x");
    const calls = Array.from({ length: 8 }, () => refreshSession(token, ctx));
    release();
    const outcomes = await Promise.all(calls);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    for (const outcome of outcomes) expect(outcome.kind).toBe("ok");
    expect(new Set(outcomes).size).toBe(1);
    expect(lastCall().headers.get("cookie")).toBe(`sp_refresh=${token}`);
    expect(lastCall().headers.has("authorization")).toBe(false);
  });

  it("un pedido que llega despues con el MISMO refresh viejo reutiliza el resultado (no dispara la deteccion de robo)", async () => {
    stubFetch();
    fetchMock.mockResolvedValue(refreshOk());
    const token = "reutilizado".padEnd(43, "y");
    await refreshSession(token, ctx);
    await refreshSession(token, ctx);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sesiones distintas se renuevan por separado", async () => {
    stubFetch();
    fetchMock.mockImplementation(async () => refreshOk());
    await Promise.all([
      refreshSession("sesion-uno".padEnd(43, "1"), ctx),
      refreshSession("sesion-dos".padEnd(43, "2"), ctx),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("401 de la API: la sesion termino y se borran todas las cookies", async () => {
    stubFetch();
    fetchMock.mockResolvedValue(apiResponse(401, { status: "fail", message: "x" }));
    const outcome = await refreshSession("rechazado".padEnd(43, "z"), ctx);
    expect(outcome.kind).toBe("rejected");
    if (outcome.kind === "rejected") {
      expect(outcome.cookies.map((c) => c.name).sort()).toContain("sp_refresh");
      expect(outcome.cookies.every((c) => c.maxAge === 0)).toBe(true);
    }
  });

  it("API caida: 'unavailable', no se borra nada y se puede reintentar enseguida", async () => {
    stubFetch();
    const token = "caida".padEnd(43, "w");
    fetchMock.mockRejectedValueOnce(new TypeError("caida"));
    expect((await refreshSession(token, ctx)).kind).toBe("unavailable");
    fetchMock.mockResolvedValueOnce(refreshOk());
    expect((await refreshSession(token, ctx)).kind).toBe("ok");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("parseRetryAfter", () => {
  it("acota y tolera valores raros", () => {
    expect(parseRetryAfter("60")).toBe(60);
    expect(parseRetryAfter("0")).toBe(1);
    expect(parseRetryAfter("99999999")).toBe(86400);
    expect(parseRetryAfter("mañana")).toBe(900);
    expect(parseRetryAfter(null)).toBe(900);
  });
});
