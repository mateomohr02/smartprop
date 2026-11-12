import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => ({
  values: new Map<string, string>(),
  sets: [] as { name: string; value: string; maxAge: number; path: string }[],
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.values.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (init: { name: string; value: string; maxAge: number; path: string }) => {
      jar.sets.push({ name: init.name, value: init.value, maxAge: init.maxAge, path: init.path });
    },
  }),
  headers: async () => new Headers({ "x-vercel-forwarded-for": "203.0.113.7" }),
}));

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));

import { verifyTwoFactorAction } from "./two-factor.action";

const fetchMock = vi.fn<typeof fetch>();
const challenge = "desafio-actual".padEnd(43, "d");
const retryChallenge = "desafio-nuevo".padEnd(43, "n");

beforeAll(() => {
  process.env.NEXT_PUBLIC_API_URL = "https://api.example.test/api/v1";
  process.env.NEXT_PUBLIC_APP_URL = "https://example.test/smartprop";
  process.env.SMARTPROP_SERVER_SECRET = "p".repeat(40);
});

afterEach(() => {
  fetchMock.mockReset();
  jar.values.clear();
  jar.sets.length = 0;
  vi.unstubAllGlobals();
});

function api(status: number, cookies: string[] = [], headers: Record<string, string> = {}) {
  const response = new Response(JSON.stringify({ status: "fail", message: "texto de la API" }), {
    status,
    headers: new Headers(headers),
  });
  for (const cookie of cookies) response.headers.append("set-cookie", cookie);
  return response;
}

function arrange(response: Response) {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockResolvedValue(response);
  jar.values.set("sp_2fa", challenge);
}

describe("verifyTwoFactorAction: errores del 2FA", () => {
  it("401 con sp_2fa nuevo: aplica la cookie de reintento y devuelve 'invalid'", async () => {
    arrange(
      api(401, [`sp_2fa=${retryChallenge}; Max-Age=300; Path=/api/v1/auth/login/2fa; HttpOnly`]),
    );
    const result = await verifyTwoFactorAction({ code: "123456" }, null);

    expect(result).toMatchObject({ ok: false, kind: "invalid" });
    expect(jar.sets).toEqual([
      { name: "sp_2fa", value: retryChallenge, maxAge: 300, path: "/smartprop/ingresar" },
    ]);
  });

  it("el reintento usa el desafio NUEVO (el siguiente pedido manda el que dejo la cookie)", async () => {
    arrange(
      api(401, [`sp_2fa=${retryChallenge}; Max-Age=300; Path=/api/v1/auth/login/2fa; HttpOnly`]),
    );
    await verifyTwoFactorAction({ code: "123456" }, null);
    // El navegador devuelve la cookie nueva en el pedido siguiente.
    jar.values.set("sp_2fa", jar.sets[0]?.value ?? "");
    fetchMock.mockResolvedValue(api(401));
    await verifyTwoFactorAction({ code: "654321" }, null);
    const sent = new Headers((fetchMock.mock.calls[1]?.[1] as RequestInit).headers).get("cookie");
    expect(sent).toBe(`sp_2fa=${retryChallenge}`);
  });

  it("401 con sp_2fa borrado: 'expired' con mensaje claro y la cookie se borra", async () => {
    arrange(api(401, ["sp_2fa=; Max-Age=0; Path=/api/v1/auth/login/2fa; HttpOnly"]));
    const result = await verifyTwoFactorAction({ code: "123456" }, null);

    expect(result).toEqual({
      ok: false,
      kind: "expired",
      message: "La verificación venció. Volvé a ingresar con tu email y contraseña.",
    });
    expect(jar.sets).toEqual([
      { name: "sp_2fa", value: "", maxAge: 0, path: "/smartprop/ingresar" },
    ]);
  });

  it("401 sin cookies: 'invalid' y no toca el jar", async () => {
    arrange(api(401));
    const result = await verifyTwoFactorAction({ code: "123456" }, null);
    expect(result).toMatchObject({ ok: false, kind: "invalid" });
    expect(jar.sets).toEqual([]);
  });

  it("solo aplica sp_2fa: ignora cualquier otra cookie que venga en un error", async () => {
    arrange(
      api(401, [
        `sp_access=${"a".repeat(20)}; Max-Age=900; Path=/`,
        `sp_refresh=${"r".repeat(43)}; Max-Age=2592000; Path=/api/v1/auth`,
        `sp_2fa=${retryChallenge}; Max-Age=300; Path=/`,
      ]),
    );
    await verifyTwoFactorAction({ code: "123456" }, null);
    expect(jar.sets.map((c) => c.name)).toEqual(["sp_2fa"]);
  });

  it("429 (bloqueo de 1 h): 'locked' con la espera visible y los segundos para la interfaz", async () => {
    arrange(api(429, [], { "Retry-After": "3600" }));
    const result = await verifyTwoFactorAction({ code: "123456" }, null);
    expect(result).toEqual({
      ok: false,
      kind: "locked",
      message: "Demasiados intentos. Probá de nuevo en 1 hora.",
      retryAfterSeconds: 3600,
    });
    // L12 B1: marca de bloqueo (solo el fin de la espera) para que /ingresar/2fa no tome el desafio
    // borrado por la API como "vencido".
    const lock = jar.sets.find((c) => c.name === "sp_2fa_lock");
    expect(lock).toMatchObject({ maxAge: 3600, path: "/smartprop/ingresar" });
    expect(Number(lock?.value)).toBeGreaterThan(Date.now() / 1000);
  });

  it("un fallo comun (401) no fija la marca de bloqueo", async () => {
    arrange(api(401, [`sp_2fa=${retryChallenge}; Max-Age=300; Path=/`]));
    await verifyTwoFactorAction({ code: "123456" }, null);
    expect(jar.sets.some((c) => c.name === "sp_2fa_lock")).toBe(false);
  });

  it("sin desafio no llama a la API", async () => {
    vi.stubGlobal("fetch", fetchMock);
    const result = await verifyTwoFactorAction({ code: "123456" }, null);
    expect(result).toMatchObject({ ok: false, kind: "expired" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
