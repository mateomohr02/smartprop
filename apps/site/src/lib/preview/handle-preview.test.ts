import { describe, expect, it, vi } from "vitest";
import { ApiUnauthorizedError, ApiUnavailableError } from "@/lib/api/errors";
import {
  handlePreview,
  handlePreviewExit,
  readCookie,
  type PreviewHandlerDeps,
} from "./handle-preview";
import { makeExchange, SESSION_ID, TOKEN } from "@/test-utils/preview-draft";
import { PREVIEW_SESSION_COOKIE } from "./session-cookie";

const NOW = Date.parse("2026-11-15T12:00:00.000Z");

function setup(overrides: Partial<PreviewHandlerDeps> = {}) {
  const deps: PreviewHandlerDeps = {
    exchange: vi.fn(async () => makeExchange(SESSION_ID, new Date(NOW + 900_000).toISOString())),
    now: () => NOW,
    revokeSession: vi.fn(async () => true),
    enableDraftMode: vi.fn(async () => undefined),
    disableDraftMode: vi.fn(async () => undefined),
    secureCookies: true,
    ...overrides,
  };
  return { deps };
}

const rejecting = (error: unknown) =>
  vi.fn(async () => {
    throw error;
  });

const previewRequest = (query: string, headers: Record<string, string> = {}) =>
  new Request(`https://www.example.com/api/preview${query}`, { headers });

function expectPrivate(res: Response): void {
  expect(res.headers.get("cache-control")).toBe("private, no-store");
  expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  expect(res.headers.get("referrer-policy")).toBe("no-referrer");
}

describe("GET /api/preview: token invalido", () => {
  it.each([
    ["sin token", ""],
    ["token vacio", "?token="],
    ["token con otra forma", "?token=abc"],
    ["token con caracteres ajenos", `?token=${"<".repeat(60)}`],
    ["dos tokens", `?token=${TOKEN}&token=${TOKEN}`],
    ["token demasiado largo", `?token=${"A".repeat(2000)}.${"B".repeat(43)}`],
  ])("%s: 401 sin llamar a la API, sin cookies ni draft mode", async (_name, query) => {
    const { deps } = setup();
    const res = await handlePreview(previewRequest(query), deps);
    expect(res.status).toBe(401);
    expect(deps.exchange).not.toHaveBeenCalled();
    expect(deps.enableDraftMode).not.toHaveBeenCalled();
    expect(res.headers.getSetCookie()).toEqual([]);
    expectPrivate(res);
  });

  it("la API lo rechaza (vencido, reusado, de otro tenant): 401 identico, sin cookies ni draft mode", async () => {
    const { deps } = setup({ exchange: rejecting(new ApiUnauthorizedError(401)) });
    const res = await handlePreview(previewRequest(`?token=${TOKEN}`), deps);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({
      status: "fail",
      message: "No autorizado",
      code: "UNAUTHORIZED",
    });
    expect(deps.enableDraftMode).not.toHaveBeenCalled();
    expect(res.headers.getSetCookie()).toEqual([]);
    expectPrivate(res);
  });

  it("la respuesta de error no repite el token", async () => {
    const { deps } = setup({ exchange: rejecting(new ApiUnauthorizedError(401)) });
    const res = await handlePreview(previewRequest(`?token=${TOKEN}`), deps);
    expect(await res.clone().text()).not.toContain(TOKEN);
    for (const [name, value] of res.headers) expect(`${name}:${value}`).not.toContain(TOKEN);
  });

  it("la API caida o un error inesperado: 503 generico, sin cookies ni draft mode", async () => {
    for (const error of [new ApiUnavailableError(503), new Error(`boom ${TOKEN}`)]) {
      const { deps } = setup({ exchange: rejecting(error) });
      const res = await handlePreview(previewRequest(`?token=${TOKEN}`), deps);
      expect(res.status).toBe(503);
      expect(await res.text()).not.toContain(TOKEN);
      expect(res.headers.getSetCookie()).toEqual([]);
      expect(deps.enableDraftMode).not.toHaveBeenCalled();
      expectPrivate(res);
    }
  });
});

describe("GET /api/preview: canje correcto", () => {
  it("canjea el token tal cual, guarda SOLO el sessionId en la cookie y redirige a la home", async () => {
    const { deps } = setup();
    const res = await handlePreview(previewRequest(`?token=${TOKEN}`), deps);
    expect(deps.exchange).toHaveBeenCalledExactlyOnceWith(TOKEN);
    expect(deps.enableDraftMode).toHaveBeenCalledOnce();
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/");
    expectPrivate(res);
    expect(res.headers.getSetCookie()[0]).toMatch(new RegExp(`^sp_preview=${SESSION_ID};`));
  });

  it("la cookie es httpOnly, de vida corta (lo que le queda a la sesion de la API), sin datos", async () => {
    const { deps } = setup();
    const res = await handlePreview(previewRequest(`?token=${TOKEN}`), deps);
    const cookie = res.headers.getSetCookie()[0] ?? "";
    expect(cookie).toMatch(/; HttpOnly/);
    expect(cookie).toMatch(/; SameSite=Lax/);
    expect(cookie).toMatch(/; Path=\//);
    expect(cookie).toMatch(/; Max-Age=900(;|$)/);
    expect(cookie).toMatch(/; Secure/);
    expect(cookie).not.toContain(TOKEN);
    expect(cookie).not.toContain("Borrador");
    expect(cookie).toMatch(new RegExp(`^sp_preview=${SESSION_ID};`));
  });

  it("sin https (local) la cookie no lleva Secure", async () => {
    const { deps } = setup({ secureCookies: false });
    const res = await handlePreview(previewRequest(`?token=${TOKEN}`), deps);
    expect(res.headers.getSetCookie()[0]).not.toMatch(/Secure/);
  });

  it("el destino es siempre la home: nada de la URL lo cambia (sin redireccion abierta)", async () => {
    const { deps } = setup();
    const res = await handlePreview(
      previewRequest(`?token=${TOKEN}&redirect=https://evil.example&next=//evil.example`),
      deps,
    );
    expect(res.headers.get("location")).toBe("/");
  });

  it("el tenant no sale de la URL: el canje solo recibe el token", async () => {
    const { deps } = setup();
    await handlePreview(
      previewRequest(`?token=${TOKEN}&tenantId=7a0d1c3e-2b4f-4a6c-8e9d-0f1a2b3c4d5e`),
      deps,
    );
    expect(deps.exchange).toHaveBeenCalledExactlyOnceWith(TOKEN);
  });

  it("la vida de la cookie es lo que queda de la sesion, con tope de 900 s y minimo de 1 s", async () => {
    const maxAge = async (expiresInMs: number) => {
      const { deps } = setup({
        exchange: vi.fn(async () =>
          makeExchange(SESSION_ID, new Date(NOW + expiresInMs).toISOString()),
        ),
      });
      const res = await handlePreview(previewRequest(`?token=${TOKEN}`), deps);
      return /Max-Age=(\d+)/.exec(res.headers.getSetCookie()[0] ?? "")?.[1];
    };
    expect(await maxAge(120_000)).toBe("120");
    expect(await maxAge(5_000_000)).toBe("900");
    expect(await maxAge(-10_000)).toBe("1");
  });

  it("si no se puede abrir el draft mode: 503 y sin cookie", async () => {
    const { deps } = setup({ enableDraftMode: rejecting(new Error("sin draft mode")) });
    const res = await handlePreview(previewRequest(`?token=${TOKEN}`), deps);
    expect(res.status).toBe(503);
    expect(res.headers.getSetCookie()).toEqual([]);
  });
});

describe("GET /api/preview/exit", () => {
  it("apaga el draft mode, borra la cookie de la sesion y vuelve a la home", async () => {
    const { deps } = setup();
    const res = await handlePreviewExit(
      new Request("https://www.example.com/api/preview/exit", {
        headers: { cookie: `a=1; ${PREVIEW_SESSION_COOKIE}=${SESSION_ID}` },
      }),
      deps,
    );
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/");
    expect(deps.disableDraftMode).toHaveBeenCalledOnce();
    const cookie = res.headers.getSetCookie()[0] ?? "";
    expect(cookie).toMatch(/^sp_preview=;/);
    expect(cookie).toMatch(/Max-Age=0/);
    expect(cookie).toMatch(/Expires=Thu, 01 Jan 1970/);
    expectPrivate(res);
  });

  it("sin vista previa abierta tambien redirige, y si el draft mode falla igual borra la cookie", async () => {
    const { deps } = setup({ disableDraftMode: rejecting(new Error("x")) });
    const res = await handlePreviewExit(
      new Request("https://www.example.com/api/preview/exit"),
      deps,
    );
    expect(res.status).toBe(303);
    expect(res.headers.getSetCookie()[0]).toMatch(/Max-Age=0/);
  });
});

describe("GET /api/preview/exit: revoca la sesion en la API antes de limpiar", () => {
  const exitRequest = (cookie?: string) =>
    new Request("https://www.example.com/api/preview/exit", cookie ? { headers: { cookie } } : {});

  it("llama a revokeSession con el sessionId de la cookie ANTES de apagar el draft mode, y limpia", async () => {
    const order: string[] = [];
    const { deps } = setup({
      revokeSession: vi.fn(async () => void order.push("revoke")),
      disableDraftMode: vi.fn(async () => void order.push("disable")),
    });
    const res = await handlePreviewExit(
      exitRequest(`${PREVIEW_SESSION_COOKIE}=${SESSION_ID}`),
      deps,
    );
    expect(deps.revokeSession).toHaveBeenCalledExactlyOnceWith(SESSION_ID);
    expect(order).toEqual(["revoke", "disable"]);
    expect(res.status).toBe(303);
    expect(res.headers.getSetCookie()[0]).toMatch(/Max-Age=0/);
  });

  it("si la revocacion lanza (404 o red), igual limpia las cookies, redirige y no muestra error", async () => {
    const { deps } = setup({ revokeSession: rejecting(new Error(`fallo ${SESSION_ID}`)) });
    const res = await handlePreviewExit(
      exitRequest(`${PREVIEW_SESSION_COOKIE}=${SESSION_ID}`),
      deps,
    );
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/");
    expect(deps.disableDraftMode).toHaveBeenCalledOnce();
    expect(res.headers.getSetCookie()[0]).toMatch(/^sp_preview=;/);
    expect(await res.text()).toBe("");
  });

  it("sin cookie o con un id de forma invalida no llama a la API", async () => {
    for (const cookie of [undefined, `${PREVIEW_SESSION_COOKIE}=../x`, "otra=1"]) {
      const { deps } = setup();
      const res = await handlePreviewExit(exitRequest(cookie), deps);
      expect(deps.revokeSession).not.toHaveBeenCalled();
      expect(res.status).toBe(303);
    }
  });
});

describe("readCookie", () => {
  const request = (cookie?: string) =>
    new Request("https://www.example.com/", cookie ? { headers: { cookie } } : {});
  it("lee por nombre exacto", () => {
    expect(readCookie(request("a=1; sp_preview=xyz; b=2"), "sp_preview")).toBe("xyz");
    expect(readCookie(request("not_sp_preview=xyz"), "sp_preview")).toBeUndefined();
    expect(readCookie(request("sp_preview"), "sp_preview")).toBeUndefined();
    expect(readCookie(request(), "sp_preview")).toBeUndefined();
  });
});
