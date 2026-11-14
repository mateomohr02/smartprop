import { NextRequest } from "next/server";
import { z } from "zod";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Integracion del refresh con una API falsa que imita el contrato real (M1-04b): rota el refresh token en
 * cada uso y, dentro de la ventana de gracia, contesta 401 SIN Set-Cookie al token ya rotado.
 *
 * "Instancias separadas": `vi.resetModules()` + import dinamico dan dos copias independientes de
 * `single-flight` (como dos instancias del servidor de SmartProp, que no comparten memoria).
 */

const jarState = vi.hoisted(() => ({
  cookies: new Map<string, string>(),
  sets: [] as { name: string; value: string; maxAge: number }[],
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jarState.cookies.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (init: { name: string; value: string; maxAge: number }) => {
      jarState.sets.push({ name: init.name, value: init.value, maxAge: init.maxAge });
    },
  }),
  headers: async () => new Headers({ "x-vercel-forwarded-for": "203.0.113.7" }),
}));

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));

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

function jwt(claims: Record<string, unknown>): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "HS256", typ: "JWT" })}.${encode(claims)}.sig`;
}
const inMinutes = (m: number) => Math.floor(Date.now() / 1000) + m * 60;

/** API falsa con refresh rotativo y ventana de gracia. */
function createFakeApi() {
  const state = {
    current: "refresh-0".padEnd(43, "0"),
    previous: new Set<string>(),
    revoked: false,
    refreshCalls: 0,
    clearedByApi: 0,
    dropNextResponse: false,
    generation: 0,
    /**
     * Si esta definido, la PRIMERA renovacion exitosa rota el token (como la API real) pero retiene su respuesta
     * hasta que se invoque. Permite fijar el orden de llegada a la API sin esperas por tiempo: el ganador es
     * siempre el que llega primero, y el perdedor llega mientras la respuesta del ganador sigue en vuelo.
     */
    holdFirstResponse: null as Promise<void> | null,
  };
  const fresh = () => jwt({ role: "owner", aud: "panel", exp: inMinutes(10) });

  const handler = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    if (!url.endsWith("/auth/refresh")) {
      // Endpoint autenticado: el access del jar esta vencido para la API.
      return new Response(JSON.stringify({ status: "fail", message: "x" }), { status: 401 });
    }
    state.refreshCalls += 1;
    const sent = /sp_refresh=([^;]+)/.exec(headers.get("cookie") ?? "")?.[1] ?? "";
    if (state.revoked) return clearing();
    if (sent === state.current) {
      state.previous.add(sent);
      state.generation += 1;
      state.current = `refresh-${state.generation}`.padEnd(43, "x");
      if (state.dropNextResponse) {
        state.dropNextResponse = false;
        throw new TypeError("timeout despues de rotar");
      }
      if (state.holdFirstResponse) {
        const gate = state.holdFirstResponse;
        state.holdFirstResponse = null;
        await gate;
      }
      const response = new Response(JSON.stringify({ status: "success", data: { session } }), {
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
      });
      response.headers.append("set-cookie", `sp_access=${fresh()}; Max-Age=900; Path=/; HttpOnly`);
      response.headers.append(
        "set-cookie",
        `sp_refresh=${state.current}; Max-Age=2592000; Path=/api/v1/auth; HttpOnly`,
      );
      return response;
    }
    if (state.previous.has(sent)) {
      // Ventana de gracia: carrera. 401 sin cookies, la sesion sigue viva.
      return new Response(JSON.stringify({ status: "fail", message: "x" }), { status: 401 });
    }
    return clearing();
  };

  function clearing(): Response {
    state.clearedByApi += 1;
    const response = new Response(JSON.stringify({ status: "fail", message: "x" }), {
      status: 401,
    });
    response.headers.append("set-cookie", "sp_access=; Max-Age=0; Path=/; HttpOnly");
    response.headers.append("set-cookie", "sp_refresh=; Max-Age=0; Path=/api/v1/auth; HttpOnly");
    return response;
  }

  return { state, handler };
}

// Causa raiz de la falla "bajo carga": la PRIMERA importacion dinamica de `proxy` y `authed` transforma todo su grafo de
// modulos, y con `pnpm test` corriendo todos los workspaces a la vez eso tarda mas que el tope de 5 s por defecto
// ("Test timed out in 5000ms"). Los topes son de tiempo, no aserciones: se amplian y el grafo se calienta una vez en
// `beforeAll`, asi cada prueba solo vuelve a evaluar modulos ya transformados.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

beforeAll(async () => {
  process.env.NEXT_PUBLIC_API_URL = "https://api.example.test/api/v1";
  process.env.NEXT_PUBLIC_APP_URL = "https://example.test/smartprop";
  process.env.SMARTPROP_SERVER_SECRET = "p".repeat(40);
  await import("../../../proxy");
  await import("./authed");
});

beforeEach(() => {
  jarState.cookies.clear();
  jarState.sets.length = 0;
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function proxyRequest(refresh: string) {
  return new NextRequest("http://localhost:3001/smartprop/panel", {
    headers: {
      cookie: `sp_access=${jwt({ role: "owner", aud: "panel", exp: inMinutes(-5) })}; sp_refresh=${refresh}`,
      "x-vercel-forwarded-for": "203.0.113.7",
    },
    nextConfig: { basePath: "/smartprop" },
  });
}

describe("dos refresh simultaneos desde proxy y action", () => {
  it("instancias SEPARADAS: el perdedor (carrera) no cierra la sesion ni borra cookies", async () => {
    const api = createFakeApi();
    vi.stubGlobal("fetch", vi.fn(api.handler));
    const refresh = api.state.current;
    jarState.cookies.set("sp_refresh", refresh);
    jarState.cookies.set("sp_access", jwt({ role: "owner", aud: "panel", exp: inMinutes(-5) }));

    // Instancia 1: proxy. Instancia 2 (otra copia de los modulos): server action. Ambas copias se importan ANTES
    // de la carrera: el tiempo de carga de los modulos (que depende de la maquina) no decide quien llega primero.
    const { proxy } = await import("../../../proxy");
    vi.resetModules();
    const { authedRequest } = await import("./authed");
    const action = async (): Promise<string> => {
      try {
        await authedRequest("/properties", { schema: z.unknown(), context: "action" });
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
      return "no-redirect";
    };

    // Orden fijado por condiciones: el proxy llega primero y rota el token; su respuesta queda retenida hasta que la
    // action llega con el token ya rotado (carrera real: las dos estan en vuelo a la vez).
    let release!: () => void;
    api.state.holdFirstResponse = new Promise<void>((resolve) => (release = resolve));
    const proxyPromise = proxy(proxyRequest(refresh));
    await vi.waitFor(() => expect(api.state.refreshCalls).toBe(1));
    const actionPromise = action();
    await vi.waitFor(() => expect(api.state.refreshCalls).toBe(2));
    release();

    const [proxyResponse, actionOutcome] = await Promise.all([proxyPromise, actionPromise]);

    // Ganador: el proxy renovo y deja pasar con cookies nuevas.
    expect(proxyResponse.headers.get("x-middleware-next")).toBe("1");
    expect(
      proxyResponse.headers.getSetCookie().some((c) => c.startsWith("sp_refresh=refresh-")),
    ).toBe(true);
    // Perdedor: va al login SIN escribir (ni borrar) ninguna cookie.
    expect(actionOutcome).toBe("REDIRECT:/ingresar");
    expect(jarState.sets).toEqual([]);
    // La API nunca vio un reuso fuera de la gracia: la sesion no se revoco.
    expect(api.state.revoked).toBe(false);
    expect(api.state.clearedByApi).toBe(0);
    expect(api.state.refreshCalls).toBe(2);
  });

  it("MISMA instancia: el single-flight hace UNA sola renovacion y ambos terminan bien", async () => {
    const api = createFakeApi();
    vi.stubGlobal("fetch", vi.fn(api.handler));
    const refresh = api.state.current;
    jarState.cookies.set("sp_refresh", refresh);
    jarState.cookies.set("sp_access", jwt({ role: "owner", aud: "panel", exp: inMinutes(-5) }));

    const { proxy } = await import("../../../proxy");
    const [first, second] = await Promise.all([
      proxy(proxyRequest(refresh)),
      proxy(proxyRequest(refresh)),
    ]);
    expect(first.headers.get("x-middleware-next")).toBe("1");
    expect(second.headers.get("x-middleware-next")).toBe("1");
    expect(api.state.refreshCalls).toBe(1);
  });
});

describe("timeout de la API despues de rotar el token", () => {
  it("'unavailable' no borra nada y el token viejo se reintenta UNA vez como maximo", async () => {
    const api = createFakeApi();
    api.state.dropNextResponse = true;
    vi.stubGlobal("fetch", vi.fn(api.handler));
    const refresh = api.state.current;
    const { proxy } = await import("../../../proxy");

    // 1.o: la API roto, pero la respuesta se perdio.
    const first = await proxy(proxyRequest(refresh));
    expect(first.headers.get("location")).toContain("error=unavailable");
    expect(first.headers.getSetCookie()).toEqual([]);

    // 2.o (el reintento permitido): cae dentro de la gracia -> carrera, sin borrar ni revocar.
    const second = await proxy(proxyRequest(refresh));
    expect(second.headers.get("location")).toContain("/ingresar");
    expect(second.headers.getSetCookie()).toEqual([]);
    expect(api.state.refreshCalls).toBe(2);

    // 3.o y siguientes: el token viejo ya no se manda a la API (pasada la gracia seria "robo").
    await proxy(proxyRequest(refresh));
    await proxy(proxyRequest(refresh));
    expect(api.state.refreshCalls).toBe(2);
    expect(api.state.revoked).toBe(false);
    expect(api.state.clearedByApi).toBe(0);
  });
});
