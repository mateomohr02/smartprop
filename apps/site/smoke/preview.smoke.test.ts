import { existsSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makePublicSite } from "../src/test-utils/site-dto";
import { startFakeApi, type FakeApi } from "./fake-api";
import {
  CANONICAL,
  REVALIDATE_SECRET,
  SITE_API_KEY,
  SITE_DIR,
  TENANT,
  getWithHost,
  revalidate,
  startSite,
  type RunningSite,
} from "./harness";

/**
 * Vista previa protegida (M9-05, L07) contra el sitio COMPILADO y una API falsa que verifica la firma HMAC y entrega el
 * borrador por un token de un solo uso: canje, draft mode, sesion, cabeceras, que el borrador no llegue a la cache de
 * ISR ni a un visitante sin la cookie, la salida y que el token no se filtre. Requiere `next build` previo.
 */
const text = (value: string) => ({ es: value, pt: `${value} (pt)` });
const DRAFT_HEADLINE = "Titular del borrador secreto";
const PUBLISHED_HEADLINE = "Tu proxima casa";

const draftSite = () =>
  makePublicSite({
    version: 4,
    brand: { name: "Borrador Ejemplo" },
    sections: [{ type: "hero", props: { headline: text(DRAFT_HEADLINE), showSearch: true } }],
  });

/** Pares `nombre=valor` de los Set-Cookie con valor (los que borran la cookie traen valor vacio). */
function cookiesFrom(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0] ?? "")
    .filter((pair) => !/^[^=]+=$/.test(pair))
    .join("; ");
}

const setCookie = (res: Response, name: string) =>
  res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`));

describe("vista previa protegida (humo)", () => {
  let api: FakeApi;
  let site: RunningSite;
  let prod: RunningSite;

  const get = (path: string, cookie?: string) =>
    fetch(`${site.url}${path}`, {
      redirect: "manual",
      ...(cookie ? { headers: { cookie } } : {}),
    });

  /** Abre la vista previa con un token nuevo y devuelve las cookies del navegador. */
  async function openPreview(): Promise<{ cookie: string; res: Response; token: string }> {
    const token = api.issuePreviewToken(draftSite());
    const res = await get(`/api/preview?token=${token}`);
    return { cookie: cookiesFrom(res), res, token };
  }

  beforeAll(async () => {
    if (!existsSync(`${SITE_DIR}.next/BUILD_ID`)) {
      throw new Error("Falta el build: corre `pnpm --filter @smartprop/site build` antes del humo");
    }
    api = await startFakeApi({
      tenantId: TENANT,
      siteApiKey: SITE_API_KEY,
      site: makePublicSite(),
    });
    site = await startSite({}, api);
    prod = await startSite({ VERCEL_ENV: "production", NEXT_PUBLIC_SITE_URL: CANONICAL }, api);
    await revalidate(site, [`tenant:${TENANT}:site`]);
  });

  afterAll(async () => {
    await Promise.all([site?.stop(), prod?.stop()]);
    await api?.close();
  });

  it("token invalido, mal formado o repetido: 401 sin detalle, sin cookies, sin llamar a la API", async () => {
    const before = api.previewExchanges.length;
    for (const path of ["/api/preview", "/api/preview?token=", "/api/preview?token=abc"]) {
      const res = await get(path);
      expect(res.status, path).toBe(401);
      expect(res.headers.getSetCookie(), path).toEqual([]);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      expect(res.headers.get("referrer-policy")).toBe("no-referrer");
      expect(await res.json()).toEqual({
        status: "fail",
        message: "No autorizado",
        code: "UNAUTHORIZED",
      });
    }
    // Forma valida pero desconocida para la API: la API responde 401 y el sitio no lo distingue de los demas.
    const unknown = await get(`/api/preview?token=${"a".repeat(30)}.${"b".repeat(43)}`);
    expect(unknown.status).toBe(401);
    expect(unknown.headers.getSetCookie()).toEqual([]);
    expect(api.previewExchanges.length - before).toBe(1);
    expect(api.rejected.count).toBe(0);
  });

  it("token valido: redirige a la home, guarda la sesion httpOnly y activa el draft mode", async () => {
    const { res, token } = await openPreview();
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    const session = setCookie(res, "sp_preview");
    expect(session).toMatch(/HttpOnly/i);
    expect(session).toMatch(/SameSite=Lax/i);
    expect(session).toMatch(/Max-Age=(899|900)(;|$)/);
    // La cookie lleva SOLO el sessionId que devolvio la API: ni el token ni nada del borrador.
    const sessionId = /^sp_preview=([^;]+)/.exec(session ?? "")?.[1];
    expect(api.sessionIds()).toContain(sessionId);
    expect(session).not.toContain(token);
    expect(session).not.toContain("Borrador");
    expect(setCookie(res, "__prerender_bypass")).toBeDefined();
    // El canje fue un POST firmado: el token viajo en el cuerpo, no en la URL de la API.
    const exchange = api.previewExchanges.find((e) => e.token === token);
    expect(exchange?.url).toBe("/api/v1/public/site/preview");
  });

  it("con la cookie se ve el borrador con la barra; sin ella, lo publicado (la cache de ISR no se contamina)", async () => {
    const { cookie } = await openPreview();
    const draft = await get("/", cookie);
    const html = await draft.text();
    expect(draft.status).toBe(200);
    expect(html).toContain(DRAFT_HEADLINE);
    expect(html).toContain("Borrador Ejemplo");
    expect(html).toContain('data-preview-bar="draft"');
    expect(html).toContain("/api/preview/exit");
    // Toda respuesta de la vista previa: privada, no indexable y noindex en la pagina.
    expect(draft.headers.get("cache-control")).toMatch(/no-store/);
    expect(draft.headers.get("cache-control")).not.toMatch(/s-maxage|public/);
    expect(draft.headers.get("x-robots-tag")).toMatch(/noindex/);
    expect(html).toMatch(/<meta name="robots" content="noindex, nofollow"/);

    // Visitante sin cookies, justo despues: lo publicado, sin barra ni rastro del borrador.
    const anon = await get("/");
    const anonHtml = await anon.text();
    expect(anon.status).toBe(200);
    expect(anonHtml).toContain(PUBLISHED_HEADLINE);
    expect(anonHtml).not.toContain(DRAFT_HEADLINE);
    expect(anonHtml).not.toContain("Borrador Ejemplo");
    expect(anonHtml).not.toContain("data-preview-bar");
    expect(anon.headers.get("cache-control")).not.toMatch(/no-store/);

    // Aunque se vuelva a pedir varias veces, la cache compartida sigue siendo la publicada.
    for (let i = 0; i < 3; i++) {
      expect(await (await get("/")).text()).not.toContain(DRAFT_HEADLINE);
    }
  });

  it("el borrador tambien se ve en las demas paginas del sitio (listado, legales) con la barra", async () => {
    const { cookie } = await openPreview();
    const res = await get("/propiedades", cookie);
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain('data-preview-bar="draft"');
    expect(html).toContain("Borrador Ejemplo");
  });

  it("el token es de un solo uso: reusarlo es 401 y no abre otra sesion", async () => {
    const { token } = await openPreview();
    const again = await get(`/api/preview?token=${token}`);
    expect(again.status).toBe(401);
    expect(again.headers.getSetCookie()).toEqual([]);
  });

  it("un token vencido es 401 (la API lo rechaza)", async () => {
    const token = api.issuePreviewToken(draftSite());
    api.expireToken(token);
    expect((await get(`/api/preview?token=${token}`)).status).toBe(401);
  });

  it("solo draft mode (sin sesion): lo publicado y la barra de sesion vencida; nunca un borrador", async () => {
    const { cookie } = await openPreview();
    const bypassOnly = cookie
      .split("; ")
      .filter((c) => c.startsWith("__prerender_bypass="))
      .join("; ");
    const res = await get("/", bypassOnly);
    const html = await res.text();
    expect(html).toContain(PUBLISHED_HEADLINE);
    expect(html).not.toContain(DRAFT_HEADLINE);
    expect(html).toContain('data-preview-bar="expired"');
    expect(res.headers.get("cache-control")).toMatch(/no-store/);
  });

  it("solo la cookie de sesion (sin draft mode): lo publicado, sin barra", async () => {
    const { cookie } = await openPreview();
    const sessionOnly = cookie
      .split("; ")
      .filter((c) => c.startsWith("sp_preview="))
      .join("; ");
    const html = await (await get("/", sessionOnly)).text();
    expect(html).toContain(PUBLISHED_HEADLINE);
    expect(html).not.toContain(DRAFT_HEADLINE);
    expect(html).not.toContain("data-preview-bar");
  });

  it("una cookie de draft mode inventada no sirve", async () => {
    const { cookie } = await openPreview();
    const session = cookie.split("; ").find((c) => c.startsWith("sp_preview="));
    const html = await (await get("/", `__prerender_bypass=inventada; ${session ?? ""}`)).text();
    expect(html).not.toContain(DRAFT_HEADLINE);
  });

  it("el borrador se lee de la API en cada render (firmado, por sessionId): si la sesion vence, lo publicado y el aviso", async () => {
    const { cookie } = await openPreview();
    const sessionId = /sp_preview=([^;]+)/.exec(cookie)?.[1] ?? "";
    const before = api.sessionReads.length;
    expect(await (await get("/", cookie)).text()).toContain(DRAFT_HEADLINE);
    const reads = api.sessionReads.slice(before);
    expect(reads.length).toBeGreaterThan(0);
    for (const read of reads) {
      expect(read).toEqual({
        url: `/api/v1/public/site/preview/${sessionId}`,
        sessionId,
        found: true,
      });
    }
    // La API vence la sesion (404 identico): el sitio muestra lo publicado y avisa; nunca el borrador.
    api.expireSession(sessionId);
    const res = await get("/", cookie);
    const html = await res.text();
    expect(html).toContain(PUBLISHED_HEADLINE);
    expect(html).not.toContain(DRAFT_HEADLINE);
    expect(html).toContain('data-preview-bar="expired"');
    expect(res.headers.get("cache-control")).toMatch(/no-store/);
  });

  it("el sessionId no se filtra: ni al log del sitio ni al HTML", async () => {
    const { cookie } = await openPreview();
    const sessionId = /sp_preview=([^;]+)/.exec(cookie)?.[1] ?? "";
    const html = await (await get("/", cookie)).text();
    expect(html).not.toContain(sessionId);
    api.expireSession(sessionId);
    await get("/", cookie);
    expect(site.log()).not.toContain(sessionId);
  });

  it("una cookie con un sessionId que la API no conoce: 'expired' (404) sin mostrar nada", async () => {
    const { cookie } = await openPreview();
    const bypass = cookie.split("; ").find((c) => c.startsWith("__prerender_bypass="));
    const html = await (await get("/", `${bypass ?? ""}; sp_preview=${"z".repeat(43)}`)).text();
    expect(html).toContain('data-preview-bar="expired"');
    expect(html).not.toContain(DRAFT_HEADLINE);
  });

  it("salir revoca la sesion en la API (DELETE firmado): la cookie vieja ya no muestra el borrador", async () => {
    const { cookie } = await openPreview();
    const sessionId = /sp_preview=([^;]+)/.exec(cookie)?.[1] ?? "";
    const before = api.sessionDeletes.length;
    const out = await get("/api/preview/exit", cookie);
    expect(out.status).toBe(303);
    expect(api.sessionDeletes.slice(before)).toEqual([{ sessionId, found: true }]);
    expect(api.sessionIds()).not.toContain(sessionId);
    // Reusar las cookies viejas (el draft mode de Next es sin estado): la sesion ya no existe en la API.
    const html = await (await get("/", cookie)).text();
    expect(html).not.toContain(DRAFT_HEADLINE);
    expect(html).toContain('data-preview-bar="expired"');
    expect(site.log()).not.toContain(sessionId);
  });

  it("si la revocacion falla, salir igual limpia las cookies y redirige sin error", async () => {
    const { cookie } = await openPreview();
    api.setDeleteDown(true);
    try {
      const out = await get("/api/preview/exit", cookie);
      expect(out.status).toBe(303);
      expect(out.headers.get("location")).toBe("/");
      expect(setCookie(out, "sp_preview")).toMatch(/Expires=Thu, 01 Jan 1970/);
      expect(setCookie(out, "__prerender_bypass")).toMatch(/Expires=Thu, 01 Jan 1970/);
      expect(await out.text()).toBe("");
    } finally {
      api.setDeleteDown(false);
    }
  });

  it("salir: apaga el draft mode, borra la cookie de la sesion y vuelve a lo publicado", async () => {
    const { cookie } = await openPreview();
    const out = await get("/api/preview/exit", cookie);
    expect(out.status).toBe(303);
    expect(out.headers.get("location")).toBe("/");
    expect(out.headers.get("cache-control")).toBe("private, no-store");
    expect(out.headers.get("referrer-policy")).toBe("no-referrer");
    expect(setCookie(out, "sp_preview")).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect(setCookie(out, "__prerender_bypass")).toMatch(/Expires=Thu, 01 Jan 1970/);
    // El navegador queda sin cookies: lo publicado.
    const html = await (await get("/")).text();
    expect(html).not.toContain(DRAFT_HEADLINE);
    // Salir sin vista previa abierta tambien redirige.
    expect((await get("/api/preview/exit")).status).toBe(303);
  });

  it("el token no se filtra: ni al log del sitio, ni a una cabecera de respuesta, ni al HTML", async () => {
    const { token, cookie, res } = await openPreview();
    const html = await (await get("/", cookie)).text();
    expect(html).not.toContain(token);
    for (const [name, value] of res.headers) {
      expect(`${name}: ${value}`, name).not.toContain(token);
    }
    expect(site.log()).not.toContain(token);
  });

  it("solo GET: otros metodos no abren la vista previa", async () => {
    const token = api.issuePreviewToken(draftSite());
    const res = await fetch(`${site.url}/api/preview?token=${token}`, { method: "POST" });
    expect(res.status).toBe(405);
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it("en produccion la vista previa no cuenta en las metricas y no es indexable", async () => {
    const host = new URL(CANONICAL).host;
    // La cache de ISR de `.next` es compartida con el otro arranque (renderizado fuera de produccion): se regenera aca.
    await revalidate(prod, [`tenant:${TENANT}:site`]);
    const normal = await getWithHost(prod.port, "/", host);
    expect(normal.status).toBe(200);
    // El componente del beacon va en el HTML de la pagina publicada en produccion.
    expect(normal.body).toContain("MetricsBeacon");

    const token = api.issuePreviewToken(draftSite());
    const opened = await getWithHost(prod.port, `/api/preview?token=${token}`, host);
    expect(opened.status).toBe(303);
    const raw = opened.headers["set-cookie"] ?? [];
    const cookie = (Array.isArray(raw) ? raw : [raw]).map((c) => c.split(";")[0] ?? "").join("; ");
    expect(cookie).toContain("sp_preview=");
    const preview = await getWithHost(prod.port, "/", host, { cookie });
    expect(preview.status).toBe(200);
    expect(preview.body).toContain(DRAFT_HEADLINE);
    expect(preview.body).not.toContain("MetricsBeacon");
    expect(String(preview.headers["x-robots-tag"])).toMatch(/noindex/);
    expect(preview.body).toMatch(/<meta name="robots" content="noindex, nofollow"/);
    // El sitio publicado en produccion sigue con lo publicado y con metricas.
    const after = await getWithHost(prod.port, "/", host);
    expect(after.body).not.toContain(DRAFT_HEADLINE);
    expect(after.body).toContain("MetricsBeacon");
  });

  it("el sitio sigue sirviendo las revalidaciones: el REVALIDATE_SECRET no abre la vista previa", async () => {
    const res = await fetch(`${site.url}/api/preview?token=${REVALIDATE_SECRET}`, {
      redirect: "manual",
    });
    expect(res.status).toBe(401);
  });
});
