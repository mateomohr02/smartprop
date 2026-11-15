import { describe, expect, it, vi } from "vitest";
import { ApiUnauthorizedError, ApiUnavailableError } from "@/lib/api/errors";
import {
  handlePreview,
  handlePreviewExit,
  readCookie,
  type PreviewHandlerDeps,
} from "./handle-preview";
import { makeDraft, TOKEN } from "@/test-utils/preview-draft";
import { PREVIEW_SESSION_COOKIE, PreviewSessionStore } from "./session-store";

function setup(overrides: Partial<PreviewHandlerDeps> = {}) {
  const store = new PreviewSessionStore();
  const deps: PreviewHandlerDeps = {
    exchange: vi.fn(async () => makeDraft()),
    store,
    enableDraftMode: vi.fn(async () => undefined),
    disableDraftMode: vi.fn(async () => undefined),
    secureCookies: true,
    ...overrides,
  };
  return { deps, store };
}

const rejecting = (error: unknown) =>
  vi.fn(async () => {
    throw error;
  });

const previewRequest = (query: string, headers: Record<string, string> = {}) =>
  new Request(`https://www.example.com/api/preview${query}`, { headers });

const sessionIdOf = (res: Response) =>
  /^sp_preview=([^;]+)/.exec(res.headers.getSetCookie()[0] ?? "")?.[1];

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
    const { deps, store } = setup();
    const res = await handlePreview(previewRequest(query), deps);
    expect(res.status).toBe(401);
    expect(deps.exchange).not.toHaveBeenCalled();
    expect(deps.enableDraftMode).not.toHaveBeenCalled();
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(store.size).toBe(0);
    expectPrivate(res);
  });

  it("la API lo rechaza (vencido, reusado, de otro tenant): 401 identico, sin cookies ni draft mode", async () => {
    const { deps, store } = setup({ exchange: rejecting(new ApiUnauthorizedError(401)) });
    const res = await handlePreview(previewRequest(`?token=${TOKEN}`), deps);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({
      status: "fail",
      message: "No autorizado",
      code: "UNAUTHORIZED",
    });
    expect(deps.enableDraftMode).not.toHaveBeenCalled();
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(store.size).toBe(0);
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
  it("canjea el token tal cual, guarda el borrador en la sesion y redirige a la home", async () => {
    const { deps, store } = setup();
    const res = await handlePreview(previewRequest(`?token=${TOKEN}`), deps);
    expect(deps.exchange).toHaveBeenCalledExactlyOnceWith(TOKEN);
    expect(deps.enableDraftMode).toHaveBeenCalledOnce();
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/");
    expectPrivate(res);
    expect(store.get(sessionIdOf(res))).toEqual(makeDraft());
  });

  it("la cookie es httpOnly, de vida corta, sin datos: un identificador opaco", async () => {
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
    expect(/^sp_preview=[A-Za-z0-9_-]{43};/.test(cookie)).toBe(true);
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

  it("una visita nueva reemplaza la sesion anterior de ese navegador", async () => {
    const { deps, store } = setup();
    const first = await handlePreview(previewRequest(`?token=${TOKEN}`), deps);
    const oldId = sessionIdOf(first);
    const second = await handlePreview(
      previewRequest(`?token=${TOKEN}`, { cookie: `${PREVIEW_SESSION_COOKIE}=${oldId ?? ""}` }),
      deps,
    );
    expect(store.get(oldId)).toBeNull();
    expect(store.get(sessionIdOf(second))).not.toBeNull();
  });

  it("si no se puede abrir el draft mode, no queda sesion y responde 503", async () => {
    const { deps, store } = setup({ enableDraftMode: rejecting(new Error("sin draft mode")) });
    const res = await handlePreview(previewRequest(`?token=${TOKEN}`), deps);
    expect(res.status).toBe(503);
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(store.size).toBe(0);
  });
});

describe("GET /api/preview/exit", () => {
  it("apaga el draft mode, borra la sesion y la cookie, y vuelve a la home", async () => {
    const { deps, store } = setup();
    const id = store.create(makeDraft());
    const res = await handlePreviewExit(
      new Request("https://www.example.com/api/preview/exit", {
        headers: { cookie: `a=1; ${PREVIEW_SESSION_COOKIE}=${id}` },
      }),
      deps,
    );
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/");
    expect(deps.disableDraftMode).toHaveBeenCalledOnce();
    expect(store.get(id)).toBeNull();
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
