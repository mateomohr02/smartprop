import type { SessionDto } from "@smartprop/shared";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  classifyRefreshResponse,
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

const clearing = [
  "sp_access=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax",
  "sp_refresh=; Max-Age=0; Path=/api/v1/auth; HttpOnly; Secure; SameSite=Lax",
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

  it("401 CON Set-Cookie de borrado: la sesion termino y se borran todas las cookies", async () => {
    stubFetch();
    fetchMock.mockResolvedValue(
      apiResponse(401, { status: "fail", message: "x" }, { cookies: clearing }),
    );
    const outcome = await refreshSession("rechazado".padEnd(43, "z"), ctx);
    expect(outcome.kind).toBe("rejected");
    if (outcome.kind === "rejected") {
      expect(outcome.cookies.map((c) => c.name).sort()).toContain("sp_refresh");
      expect(outcome.cookies.every((c) => c.maxAge === 0)).toBe(true);
    }
  });

  it("una carrera (401 sin cookies) no se recuerda: el siguiente pedido vuelve a la API", async () => {
    stubFetch();
    const token = "carrera".padEnd(43, "c");
    fetchMock.mockResolvedValueOnce(apiResponse(401, { status: "fail", message: "x" }));
    expect((await refreshSession(token, ctx)).kind).toBe("raced");
    fetchMock.mockResolvedValueOnce(refreshOk());
    expect((await refreshSession(token, ctx)).kind).toBe("ok");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("tras una carrera relee el refresh y reintenta UNA vez, y solo con un token distinto", async () => {
    stubFetch();
    const oldToken = "viejo".padEnd(43, "v");
    const newToken = "nuevo".padEnd(43, "n");
    fetchMock.mockResolvedValueOnce(apiResponse(401, { status: "fail", message: "x" }));
    fetchMock.mockResolvedValueOnce(refreshOk());

    const outcome = await refreshSession(oldToken, ctx, {
      rereadToken: () => newToken,
      raceWaitMs: 1,
    });

    expect(outcome.kind).toBe("ok");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(new Headers((fetchMock.mock.calls[1]?.[1] as RequestInit).headers).get("cookie")).toBe(
      `sp_refresh=${newToken}`,
    );
  });

  it("si tras la carrera el refresh sigue siendo el mismo, no reintenta con el viejo ni borra nada", async () => {
    stubFetch();
    const token = "igual".padEnd(43, "i");
    fetchMock.mockResolvedValue(apiResponse(401, { status: "fail", message: "x" }));
    const outcome = await refreshSession(token, ctx, { rereadToken: () => token, raceWaitMs: 1 });
    expect(outcome).toEqual({ kind: "raced" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("timeout de la API: reintenta con el token viejo UNA vez y despues deja de usarlo", async () => {
    stubFetch();
    const token = "timeout".padEnd(43, "t");
    fetchMock.mockRejectedValue(new TypeError("timeout"));
    expect((await refreshSession(token, ctx)).kind).toBe("unavailable");
    expect((await refreshSession(token, ctx)).kind).toBe("unavailable");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // Un tercer, cuarto... pedido con el mismo token viejo ya no llega a la API (riesgo de robo de token).
    await refreshSession(token, ctx);
    await refreshSession(token, ctx);
    expect(fetchMock).toHaveBeenCalledTimes(2);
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

describe("classifyRefreshResponse: matriz respuesta de la API -> resultado", () => {
  function response(status: number, setCookies: string[] = [], body: unknown = { status: "fail" }) {
    return apiResponse(status, body, { cookies: setCookies });
  }
  async function classify(res: Response | null) {
    if (res === null) return classifyRefreshResponse(null);
    // Pasa por el mismo parseo que usa callApi.
    stubFetch();
    fetchMock.mockResolvedValueOnce(res);
    const { callApi } = await import("./transport");
    return classifyRefreshResponse(await callApi("/auth/refresh", { method: "POST" }));
  }

  it.each([
    [
      "200 con sesion",
      () =>
        apiResponse(
          200,
          { status: "success", data: { session: owner } },
          { cookies: sessionCookies },
        ),
      "ok",
    ],
    [
      "200 con cuerpo raro",
      () => response(200, [], { status: "success", data: { hola: 1 } }),
      "unavailable",
    ],
    ["401 con borrado de sp_refresh y sp_access", () => response(401, clearing), "rejected"],
    ["401 solo con borrado de sp_refresh", () => response(401, [clearing[1] ?? ""]), "rejected"],
    ["401 sin Set-Cookie (carrera)", () => response(401), "raced"],
    [
      "401 con una cookie que NO borra",
      () => response(401, [sessionCookies[0] ?? ""]),
      "unavailable",
    ],
    ["400", () => response(400), "unavailable"],
    ["403", () => response(403, clearing), "unavailable"],
    ["404", () => response(404), "unavailable"],
    ["429", () => response(429), "unavailable"],
    ["500", () => response(500), "unavailable"],
    ["503", () => response(503), "unavailable"],
  ] as const)("%s -> %s", async (_name, build, kind) => {
    expect((await classify(build())).kind).toBe(kind);
  });

  it("error de red -> unavailable", () => {
    expect(classifyRefreshResponse(null).kind).toBe("unavailable");
  });

  it("solo 'rejected' lleva cookies de borrado; 'raced' y 'unavailable' no llevan ninguna", async () => {
    const raced = await classify(response(401));
    const unavailable = await classify(response(503));
    expect("cookies" in raced).toBe(false);
    expect("cookies" in unavailable).toBe(false);
    const rejected = await classify(response(401, clearing));
    expect(rejected.kind === "rejected" && rejected.cookies.every((c) => c.maxAge === 0)).toBe(
      true,
    );
  });
});

describe("failure de postAuth lleva los Set-Cookie del error (2FA)", () => {
  it("401 con sp_2fa nuevo: la falla trae esa cookie de reintento", async () => {
    stubFetch();
    fetchMock.mockResolvedValue(
      apiResponse(
        401,
        { status: "fail", message: "x" },
        {
          cookies: [`sp_2fa=${refreshValue}; Max-Age=300; Path=/api/v1/auth/login/2fa; HttpOnly`],
        },
      ),
    );
    const result = await verifyTwoFactorRequest("123456", "viejo".padEnd(43, "o"), ctx);
    expect(result).toEqual({
      ok: false,
      failure: {
        kind: "invalid",
        cookies: [{ name: "sp_2fa", value: refreshValue, maxAge: 300 }],
      },
    });
  });

  it("429 trae la espera", async () => {
    stubFetch();
    fetchMock.mockResolvedValue(
      apiResponse(
        429,
        { status: "fail", code: "RATE_LIMITED", message: "x" },
        { headers: { "Retry-After": "3600" } },
      ),
    );
    const result = await verifyTwoFactorRequest("123456", refreshValue, ctx);
    expect(result).toEqual({ ok: false, failure: { kind: "locked", retryAfterSeconds: 3600 } });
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
