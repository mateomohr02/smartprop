import type { APIRequestContext } from "@playwright/test";
import type { TenantSite } from "@smartprop/shared";
import { expect, test } from "../fixtures";
import { envelope, type Api } from "../support/api";
import { adminLogin } from "../support/catalog";
import { hasHorizontalOverflow, seriousViolations } from "../support/axe";
import type { TestDb } from "../support/db";
import { invalidateSite, stubExternalImages } from "../support/site";
import { SITE_EXPECTATIONS, siteConfigFor } from "../support/site-config";
import type { World } from "../support/world";

/**
 * M9-05 · L07 · vista previa protegida del sitio (draft mode de Next), contra la API REAL y las dos instancias de
 * `apps/site` (A y B). El superadmin edita el BORRADOR de A por la API, pide el token de vista previa (el mismo que
 * recibiria el iframe del backoffice) y el sitio lo canjea con su firma HMAC:
 *  - el borrador guardado NO es publico: sin vista previa el sitio sigue mostrando lo publicado;
 *  - con el token: redireccion a la home, draft mode + cookie de sesion `httpOnly`, el borrador y la barra de salida;
 *  - sin la cookie (otro navegador) se ve lo publicado, y la cache compartida (ISR) no se contamina;
 *  - el token es de UN solo uso; uno alterado o de OTRO tenant es 401 sin detalle (A y B no se mezclan);
 *  - salir cierra la sesion; el token no viaja a ningun origen ajeno; movil a 335 px sin desborde y sin errores de axe.
 *
 * NOTA: la API exige un `Tenant.siteUrl` https para armar la URL de la vista previa y los sitios de la corrida son
 * http locales. La prueba fija una URL https ficticia (los tenants tienen `domain`, que manda sobre `siteUrl` para el
 * host canonico), toma el TOKEN que emite la API y lo abre en la instancia local del sitio. Al terminar, restaura todo.
 *
 * Serial: comparten el borrador de A y su superadmin propio (2FA monotono).
 */
test.describe.configure({ mode: "serial" });

const DRAFT_HEADLINE = "Titular del borrador de vista previa E2E";
const SITE_URL_A = "https://vista-previa-a.example.com";
const SITE_URL_B = "https://vista-previa-b.example.com";

interface Saved {
  siteUrlA: string | null;
  siteUrlB: string | null;
  draftA: unknown;
}
let saved: Saved;
let adminToken: string;

function draftConfigOfA(): TenantSite {
  const config = siteConfigFor("A");
  const hero = config.sections.find((s) => s.type === "hero");
  if (!hero || hero.type !== "hero") throw new Error("El sitio de A no tiene hero");
  hero.props.headline = { es: DRAFT_HEADLINE };
  // A no tiene la feature `i18n` en esta corrida (sin plan sembrado): el borrador solo habilita el idioma principal.
  config.locales = { default: "es", enabled: ["es"] };
  return config;
}

/** Token de vista previa emitido por la API real para `tenantId`; devuelve solo el token (la URL https es ficticia). */
async function previewToken(api: Api, tenantId: string): Promise<string> {
  const res = await api.post(`/api/v1/admin/tenants/${tenantId}/site/preview`, {
    token: adminToken,
    data: {},
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  const url = new URL(String((envelope(res).data as { url: string }).url));
  expect(url.pathname).toBe("/api/preview");
  const token = url.searchParams.get("token");
  expect(token).toMatch(/^[A-Za-z0-9_-]{16,800}\.[A-Za-z0-9_-]{43}$/);
  return token ?? "";
}

const previewUrl = (site: string, token: string) => `${site}/api/preview?token=${token}`;

/** GET sin seguir redirecciones y sin cookies compartidas (un contexto de request por prueba). */
const rawGet = (request: APIRequestContext, url: string) => request.get(url, { maxRedirects: 0 });

test.beforeAll(async ({ api, world, db, request }) => {
  test.setTimeout(120_000);
  const { A, B } = world.tenants;
  adminToken = await adminLogin(api, world, "vistaprevia");
  saved = await readState(db, world);
  await db.execAsSuperadmin(`UPDATE "Tenant" SET "siteUrl" = $1 WHERE "id" = $2`, [
    SITE_URL_A,
    A.id,
  ]);
  await db.execAsSuperadmin(`UPDATE "Tenant" SET "siteUrl" = $1 WHERE "id" = $2`, [
    SITE_URL_B,
    B.id,
  ]);

  // El editor lee el borrador y manda su `updatedAt` (`expectedUpdatedAt`, obligatorio): no pisa el guardado de otro.
  const current = await api.get(`/api/v1/admin/tenants/${A.id}/site/draft`, { token: adminToken });
  expect(current.status, JSON.stringify(current.body)).toBe(200);
  const expectedUpdatedAt = (envelope(current).data as { updatedAt: string }).updatedAt;
  const res = await api.call("PATCH", `/api/v1/admin/tenants/${A.id}/site/draft`, {
    token: adminToken,
    data: { config: draftConfigOfA(), expectedUpdatedAt },
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  await invalidateSite(request, world, "A");
});

test.afterAll(async ({ db, world }) => {
  // Si el setup fallo antes de leer el estado, no hay nada que restaurar.
  if (saved === undefined) return;
  const { A, B } = world.tenants;
  await db.execAsSuperadmin(`UPDATE "Tenant" SET "siteUrl" = $1 WHERE "id" = $2`, [
    saved.siteUrlA,
    A.id,
  ]);
  await db.execAsSuperadmin(`UPDATE "Tenant" SET "siteUrl" = $1 WHERE "id" = $2`, [
    saved.siteUrlB,
    B.id,
  ]);
  await db.exec(`UPDATE "TenantSite" SET "draftConfig" = $1::jsonb WHERE "tenantId" = $2`, [
    saved.draftA === null ? null : JSON.stringify(saved.draftA),
    A.id,
  ]);
});

async function readState(db: TestDb, world: World): Promise<Saved> {
  const { A, B } = world.tenants;
  const a = await db.one<{ siteUrl: string | null }>(
    `SELECT "siteUrl" FROM "Tenant" WHERE "id" = $1`,
    [A.id],
  );
  const b = await db.one<{ siteUrl: string | null }>(
    `SELECT "siteUrl" FROM "Tenant" WHERE "id" = $1`,
    [B.id],
  );
  const site = await db.one<{ draftConfig: unknown }>(
    `SELECT "draftConfig" FROM "TenantSite" WHERE "tenantId" = $1`,
    [A.id],
  );
  return { siteUrlA: a.siteUrl, siteUrlB: b.siteUrl, draftA: site.draftConfig };
}

test.describe("M9-05 · L07 · vista previa del sitio con draft mode", () => {
  test("M9-05 · L07 · el borrador guardado en la API NO es público: el sitio de A sigue mostrando lo publicado", async ({
    siteA,
    request,
  }) => {
    const html = await (await request.get(`${siteA.url}/`)).text();
    expect(html).toContain(SITE_EXPECTATIONS.A.headline);
    expect(html).not.toContain(DRAFT_HEADLINE);
    expect(html).not.toContain("data-preview-bar");
  });

  test("M9-05 · L07 · token real: redirige a la home, activa el draft mode y muestra el borrador con la barra de salida", async ({
    api,
    world,
    siteA,
    page,
    db,
  }) => {
    await stubExternalImages(page);
    const token = await previewToken(api, world.tenants.A.id);
    // El token no viaja a ningun origen que no sea el propio sitio.
    const withToken: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes(token)) withToken.push(r.url());
    });

    const response = await page.goto(previewUrl(siteA.url, token));
    await expect(page).toHaveURL(`${siteA.url}/`);
    expect(response?.request().redirectedFrom()?.url()).toBe(previewUrl(siteA.url, token));
    expect(withToken).toEqual([previewUrl(siteA.url, token)]);

    await expect(page.getByRole("heading", { level: 1 })).toHaveText(DRAFT_HEADLINE);
    const bar = page.locator('[data-preview-bar="draft"]');
    await expect(bar).toBeVisible();
    await expect(bar.getByRole("link", { name: "Salir de la vista previa" })).toHaveAttribute(
      "href",
      "/api/preview/exit",
    );

    // Cookies: el draft mode de Next y la sesion propia, ambas httpOnly; el script de la pagina no las ve.
    const cookies = await page.context().cookies(siteA.url);
    const session = cookies.find((c) => c.name === "sp_preview");
    expect(session, "cookie de sesion de la vista previa").toBeDefined();
    expect(session).toMatchObject({ httpOnly: true, sameSite: "Lax" });
    expect(session?.value).not.toContain(token);
    expect(cookies.find((c) => c.name === "__prerender_bypass")?.httpOnly).toBe(true);
    expect(await page.evaluate(() => document.cookie)).not.toContain("sp_preview");

    // La pagina de la vista previa no se indexa ni se cachea.
    const reload = await page.reload();
    const headers = reload?.headers() ?? {};
    expect(headers["x-robots-tag"]).toContain("noindex");
    expect(headers["cache-control"]).toContain("no-store");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);

    // Efecto en datos: el canje dejo el `jti` consumido (un solo uso) solo para A.
    expect(
      await db.count(`SELECT 1 FROM "SitePreviewUse" WHERE "tenantId" = $1`, [world.tenants.A.id]),
    ).toBeGreaterThanOrEqual(1);
  });

  test("M9-05 · L07 · sin la cookie (otro navegador) se ve lo publicado y la cache compartida no se contamina", async ({
    api,
    world,
    siteA,
    page,
    request,
    browser,
  }) => {
    await stubExternalImages(page);
    await page.goto(previewUrl(siteA.url, await previewToken(api, world.tenants.A.id)));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(DRAFT_HEADLINE);

    // Visitante anonimo (request sin cookies) y otro navegador: lo publicado, varias veces.
    const other = await browser.newContext();
    const otherPage = await other.newPage();
    await stubExternalImages(otherPage);
    try {
      for (let i = 0; i < 3; i++) {
        const html = await (await request.get(`${siteA.url}/`)).text();
        expect(html).toContain(SITE_EXPECTATIONS.A.headline);
        expect(html).not.toContain(DRAFT_HEADLINE);
      }
      await otherPage.goto(`${siteA.url}/`);
      await expect(otherPage.getByRole("heading", { level: 1 })).toHaveText(
        SITE_EXPECTATIONS.A.headline,
      );
      await expect(otherPage.locator("[data-preview-bar]")).toHaveCount(0);
    } finally {
      await other.close();
    }
    // Un reinicio de la cache por tag tampoco filtra el borrador a nadie.
    await invalidateSite(request, world, "A");
    expect(await (await request.get(`${siteA.url}/`)).text()).not.toContain(DRAFT_HEADLINE);
  });

  test("M9-05 · L07 · el token es de un solo uso y la redireccion no filtra el referrer", async ({
    api,
    world,
    siteA,
    request,
  }) => {
    const token = await previewToken(api, world.tenants.A.id);
    const first = await rawGet(request, previewUrl(siteA.url, token));
    expect(first.status()).toBe(303);
    expect(first.headers().location).toBe("/");
    expect(first.headers()["referrer-policy"]).toBe("no-referrer");
    expect(first.headers()["cache-control"]).toBe("private, no-store");
    expect(first.headers()["x-robots-tag"]).toBe("noindex, nofollow");

    const again = await rawGet(request, previewUrl(siteA.url, token));
    expect(again.status()).toBe(401);
    expect(await again.json()).toEqual({
      status: "fail",
      message: "No autorizado",
      code: "UNAUTHORIZED",
    });
    expect(again.headers()["set-cookie"]).toBeUndefined();
    expect(again.headers()["cache-control"]).toBe("private, no-store");
  });

  test("M9-05 · L07 · token inexistente, alterado o ausente: 401 sin detalle, sin cookies", async ({
    api,
    world,
    siteA,
    request,
  }) => {
    const token = await previewToken(api, world.tenants.A.id);
    const [claims = "", signature = ""] = token.split(".");
    // Se altera un caracter del MEDIO de la firma: el ultimo de un base64url de 32 bytes solo aporta 4 bits (los otros 2 son
    // relleno), asi que cambiarlo a veces no cambia los bytes y el token alterado seguia siendo valido (intermitencia).
    const at = Math.floor(signature.length / 2);
    const tampered = `${claims}.${signature.slice(0, at)}${signature[at] === "A" ? "B" : "A"}${signature.slice(at + 1)}`;
    for (const candidate of [tampered, `${"A".repeat(40)}.${"B".repeat(43)}`, "no-es-un-token"]) {
      const res = await rawGet(request, previewUrl(siteA.url, candidate));
      expect(res.status(), candidate).toBe(401);
      expect(res.headers()["set-cookie"]).toBeUndefined();
    }
    expect((await rawGet(request, `${siteA.url}/api/preview`)).status()).toBe(401);
    // El token original sigue siendo valido: un intento alterado no lo consume.
    expect((await rawGet(request, previewUrl(siteA.url, token))).status()).toBe(303);
  });

  test("M9-05 · L07 · dos tenants: el token de B no abre la vista previa de A ni al reves, y B no cambia", async ({
    api,
    world,
    db,
    siteA,
    siteB,
    request,
  }) => {
    const { A, B } = world.tenants;
    const tokenA = await previewToken(api, A.id);
    const tokenB = await previewToken(api, B.id);
    const beforeB = await db.fingerprint(B.id);
    const usesBefore = await db.count(`SELECT 1 FROM "SitePreviewUse" WHERE "tenantId" = $1`, [
      B.id,
    ]);

    // Cada token solo sirve en el sitio de su tenant (la firma HMAC del sitio fija el tenant en la API).
    const crossA = await rawGet(request, previewUrl(siteA.url, tokenB));
    const crossB = await rawGet(request, previewUrl(siteB.url, tokenA));
    for (const res of [crossA, crossB]) {
      expect(res.status()).toBe(401);
      expect(res.headers()["set-cookie"]).toBeUndefined();
    }
    // Un intento rechazado no consume el token: sigue sirviendo donde corresponde.
    const okB = await rawGet(request, previewUrl(siteB.url, tokenB));
    expect(okB.status()).toBe(303);

    // El sitio de B sigue siendo B (lo publicado, con su marca) y nunca muestra el borrador de A.
    const html = await (await request.get(`${siteB.url}/`)).text();
    expect(html).toContain(SITE_EXPECTATIONS.B.brand);
    expect(html).not.toContain(DRAFT_HEADLINE);
    expect(await db.fingerprint(B.id)).toBe(beforeB);
    // Los canjes de B quedaron en B (un solo uso por token) y los de A no se registraron como de B.
    expect(await db.count(`SELECT 1 FROM "SitePreviewUse" WHERE "tenantId" = $1`, [B.id])).toBe(
      usesBefore + 1,
    );
  });

  test("M9-05 · L07 · salir: revoca la sesion en la API, apaga el draft mode y vuelve a lo publicado", async ({
    api,
    world,
    siteA,
    page,
  }) => {
    await stubExternalImages(page);
    await page.goto(previewUrl(siteA.url, await previewToken(api, world.tenants.A.id)));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(DRAFT_HEADLINE);
    const before = await page.context().cookies(siteA.url);
    const oldSession = before.find((c) => c.name === "sp_preview");
    const oldBypass = before.find((c) => c.name === "__prerender_bypass");
    expect(oldSession).toBeDefined();
    expect(oldBypass).toBeDefined();

    // "Salir" revoca la sesion en la API (DELETE firmado) y limpia las cookies.
    await page.locator("[data-preview-bar] a").click();
    await expect(page).toHaveURL(`${siteA.url}/`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(SITE_EXPECTATIONS.A.headline);
    await expect(page.locator("[data-preview-bar]")).toHaveCount(0);
    const cookies = await page.context().cookies(siteA.url);
    expect(cookies.find((c) => c.name === "sp_preview")).toBeUndefined();

    // Reponer las dos cookies viejas (el draft mode de Next es sin estado): la sesion ya no existe en la API, asi que
    // no se ve el borrador sino lo publicado con el aviso de sesion vencida.
    await page.context().clearCookies();
    await page.context().addCookies(
      [oldSession, oldBypass].map((c) => ({
        name: c?.name ?? "",
        value: c?.value ?? "",
        url: siteA.url,
        httpOnly: true,
      })),
    );
    await page.goto(`${siteA.url}/`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(SITE_EXPECTATIONS.A.headline);
    await expect(page.locator('[data-preview-bar="expired"]')).toBeVisible();
  });

  test("M9-05 · L07 · movil a 335 px: la vista previa con su barra no desborda y pasa axe", async ({
    api,
    world,
    siteA,
    page,
  }) => {
    await stubExternalImages(page);
    await page.setViewportSize({ width: 335, height: 700 });
    await page.goto(previewUrl(siteA.url, await previewToken(api, world.tenants.A.id)));
    await expect(page.locator('[data-preview-bar="draft"]')).toBeVisible();
    expect(await hasHorizontalOverflow(page), "desborde horizontal a 335 px").toBe(false);
    expect(await seriousViolations(page), "axe en la vista previa").toEqual([]);
  });
});
