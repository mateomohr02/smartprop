import { URLS } from "../environment";
import { expect, test } from "../fixtures";
import { setFeatures } from "../support/features";
import {
  OMEGA,
  omegaDetailUrl,
  omegaUrl,
  seedOmegaListing,
  uniqueOmegaTitle,
  type OmegaListing,
} from "../support/omega";
import { dataOf, publicCall } from "../support/site-api";
import { hreflangLinks, invalidateSite, parseSitemap, stubExternalImages } from "../support/site";

/**
 * E2E-09 (continuacion) y RF-19: el plan (las FEATURES del tenant) decide el idioma secundario y las secciones del sitio.
 * Omega corre contra la segunda API, que toma las features de un archivo que la prueba cambia (hoy la API real falla
 * cerrado: sin `Subscription`/`TenantFeature` no hay planes). Cada cambio se revalida como lo hace el worker.
 *
 *  - Sin la feature `i18n`: el sitio solo existe en el idioma principal; `/pt/...` es 404 (tambien una cerrada con
 *    traduccion aprobada: el idioma no esta habilitado), sin selector de idioma ni `hreflang` ni URLs pt en el sitemap.
 *  - La seccion "Del blog" exige la feature `blog`: la API no la entrega sin ella (RF-19). Su dibujo es de M7.
 *
 * Corre aparte y en serie (proyecto `catalogo`, despues del resto): apaga y prende features de Omega, y las demas
 * pruebas de Omega suponen `i18n` activo.
 */
test.describe.configure({ mode: "serial" });

interface SiteDto {
  locales: { default: string; enabled: string[] };
  sections: { type: string }[];
}

let approved: OmegaListing;
let closedApproved: OmegaListing;

test.afterAll(({ world }) => {
  // Deja a Omega como la corrida lo encontro (las demas pruebas suponen `i18n`).
  setFeatures(world.tenants.F.id, ["i18n"]);
});

const siteOf = async (
  request: Parameters<typeof publicCall>[0],
  world: Parameters<typeof publicCall>[1],
): Promise<SiteDto> => {
  const reply = await publicCall(
    request,
    world,
    { path: "/site", signWith: "F", declare: "F" },
    URLS.apiFeatures,
  );
  expect(reply.status).toBe(200);
  return dataOf<SiteDto>(reply);
};

test.describe("RF-19 / E2E-09 · el plan decide el idioma y las secciones", () => {
  test("preparacion: una publicacion con pt aprobado y una cerrada con pt aprobado", async ({
    api,
    world,
    db,
    request,
  }) => {
    setFeatures(world.tenants.F.id, ["i18n"]);
    approved = await seedOmegaListing(
      { api, world, db },
      {
        title: uniqueOmegaTitle("Casa para el plan"),
        isFeatured: true,
        pt: { title: "Casa para o plano em português", status: "approved" },
      },
    );
    closedApproved = await seedOmegaListing(
      { api, world, db },
      {
        title: uniqueOmegaTitle("Casa vendida del plan"),
        pt: { title: "Casa vendida do plano em português", status: "approved" },
        final: "closed",
      },
    );
    await invalidateSite(request, world, "F");
  });

  test("RF-19 · con `i18n` y sin `blog`: la API entrega hero, destacadas y quienes somos, NO el blog; idiomas es y pt", async ({
    world,
    request,
  }) => {
    const site = await siteOf(request, world);
    expect(site.sections.map((s) => s.type)).toEqual(["hero", "featured_listings", "about"]);
    expect(site.locales).toEqual({ default: "es", enabled: ["es", "pt"] });
  });

  test("RF-19 · con la feature `blog` la seccion 'Del blog' pasa a entregarse (su dibujo es de M7: la home sigue sana)", async ({
    world,
    request,
    page,
  }) => {
    setFeatures(world.tenants.F.id, ["i18n", "blog"]);
    const site = await siteOf(request, world);
    expect(site.sections.map((s) => s.type)).toEqual([
      "hero",
      "featured_listings",
      "about",
      "blog_latest",
    ]);
    await invalidateSite(request, world, "F");
    await stubExternalImages(page);
    const response = await page.goto(omegaUrl());
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(OMEGA.headline.es);
    // El tipo de seccion existe pero hasta M7 no dibuja nada: ni titulo ni error.
    await expect(page.getByText(OMEGA.blogTitle)).toHaveCount(0);
  });

  test("sin `i18n`: la API solo habilita el idioma principal; el sitio no tiene /pt, ni selector de idioma, ni hreflang, ni URLs pt en el sitemap", async ({
    world,
    request,
    page,
  }) => {
    // Hasta 5 s de cache de idiomas en el proxy (ver abajo) mas lo que tarde la revalidacion: sobra con 180 s.
    test.setTimeout(180_000);
    // Con `i18n` todavia activo, las paginas pt quedan en la cache de ISR del sitio (es lo que pasa en una corrida real:
    // otras pruebas de Omega las visitaron antes). Sin esto la prueba solo verificaria paginas nunca generadas.
    for (const url of [
      `${omegaUrl()}/pt`,
      `${omegaUrl()}/pt/imoveis`,
      omegaDetailUrl(approved, "pt"),
    ]) {
      await expect.poll(async () => (await request.get(url)).status(), { message: url }).toBe(200);
    }
    // La carrera de la falla intermitente de CI: el selector de idioma de la home hace que el navegador PRECARGUE `/pt`
    // (un render de la pagina pt en el servidor). Si ese render esta en vuelo cuando se apaga `i18n` y se invalida, Next
    // lo guarda al terminar con una marca de tiempo POSTERIOR a la invalidacion y lo da por fresco una hora: `/pt`
    // seguia en 200 con el idioma ya apagado. Se la provoca a proposito: invalidar con pt activo, abrir la home, y en
    // cuanto sale el pedido de `/pt` apagar la feature (antes bastaba con un runner cargado para que ocurriera).
    await invalidateSite(request, world, "F");
    await stubExternalImages(page);
    let ptPrefetch = false;
    page.on("request", (r) => {
      if (new URL(r.url()).pathname === "/pt") ptPrefetch = true;
    });
    await page.goto(omegaUrl());
    await expect
      .poll(() => ptPrefetch, { message: "precarga de /pt desde el selector" })
      .toBe(true);
    setFeatures(world.tenants.F.id, []);
    const site = await siteOf(request, world);
    expect(site.locales).toEqual({ default: "es", enabled: ["es"] });
    expect(site.sections.map((s) => s.type)).toEqual(["hero", "featured_listings", "about"]);
    await invalidateSite(request, world, "F");

    // El idioma principal sigue entero.
    await stubExternalImages(page);
    expect((await page.goto(omegaUrl()))?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(OMEGA.headline.es);
    await expect(page.getByRole("navigation", { name: "Idioma" })).toHaveCount(0);
    expect(await hreflangLinks(page)).toEqual({});
    expect((await request.get(omegaDetailUrl(approved, "es"))).status()).toBe(200);

    // El portugues no existe, tampoco para lo que tenia traduccion aprobada ni para lo cerrado (404, no 410).
    for (const url of [
      `${omegaUrl()}/pt`,
      `${omegaUrl()}/pt/imoveis`,
      `${omegaUrl()}/pt/termos`,
      omegaDetailUrl(approved, "pt"),
      omegaDetailUrl(closedApproved, "pt"),
    ]) {
      // El `proxy` confirma el idioma del prefijo contra la configuracion del sitio (`locale-gate.ts`, la lee como mucho
      // cada `LIVE_TTL_MS` = 5 s) y responde 404 aunque la cache de ISR aun guarde la pagina pt: se espera la CONDICION.
      await expect
        .poll(async () => (await request.get(url)).status(), { message: url, timeout: 30_000 })
        .toBe(404);
    }
    // El 410 del idioma principal no cambia.
    expect((await request.get(omegaDetailUrl(closedApproved, "es"))).status()).toBe(410);

    // El detalle en espanol ya no declara alternativas, y el sitemap no tiene ninguna URL pt ni `alternates`.
    // La revalidacion de Next es «stale-while-revalidate»: la primera visita tras invalidar puede servir la pagina vieja
    // mientras se regenera en segundo plano (mas lenta bajo carga). Se espera la CONDICION, no un tiempo.
    await expect
      .poll(
        async () => {
          await page.goto(omegaDetailUrl(approved, "es"));
          return hreflangLinks(page);
        },
        { timeout: 30_000 },
      )
      .toEqual({});
    const sitemap = async () => (await request.get(`${omegaUrl()}/sitemap.xml`)).text();
    await expect.poll(sitemap, { timeout: 30_000 }).not.toContain("/pt");
    const xml = await sitemap();
    expect(xml).not.toMatch(/hreflang/);
    expect(parseSitemap(xml).has(omegaDetailUrl(approved, "es"))).toBe(true);
  });

  test("al volver la feature `i18n` y revalidar, el portugues reaparece (solo lo aprobado)", async ({
    world,
    request,
    page,
  }) => {
    // Tres esperas por condicion (pt, detalle aprobado y el 410, que puede tardar 65 s): mas que los 60 s por defecto.
    test.setTimeout(180_000);
    setFeatures(world.tenants.F.id, ["i18n"]);
    await invalidateSite(request, world, "F");
    await stubExternalImages(page);
    // La compuerta del proxy y la revalidacion tardan unos segundos en converger: se espera la CONDICION.
    await expect
      .poll(async () => (await page.goto(`${omegaUrl()}/pt`))?.status(), { timeout: 30_000 })
      .toBe(200);
    await expect(page.getByRole("navigation", { name: "Idioma" })).toBeVisible();
    await expect
      .poll(async () => (await request.get(omegaDetailUrl(approved, "pt"))).status(), {
        timeout: 30_000,
      })
      .toBe(200);
    // El 410 lo da la compuerta del proxy, que recuerda los idiomas del sitio `LOCALES_TTL_MS` (60 s) y "no cerrada"
    // `LIVE_TTL_MS` (5 s): si el proxy leyo los idiomas con pt apagado, tarda hasta 65 s en ver pt otra vez. Hasta que
    // converge, el sitio responde 200 con el AVISO de propiedad no disponible (ver observacion OBS-M4-05-1).
    await expect
      .poll(async () => (await request.get(omegaDetailUrl(closedApproved, "pt"))).status(), {
        timeout: 75_000,
      })
      .toBe(410);
    const xml = await (await request.get(`${omegaUrl()}/sitemap.xml`)).text();
    expect(xml).toContain(omegaDetailUrl(approved, "pt"));
  });
});
