import { expect, test } from "../fixtures";
import { URLS } from "../environment";
import { loginAs } from "../support/catalog";
import {
  OMEGA,
  omegaDetailUrl,
  omegaUrl,
  putPortuguese,
  seedOmegaListing,
  uniqueOmegaTitle,
  type OmegaListing,
} from "../support/omega";
import {
  comparableNotFound,
  hreflangLinks,
  invalidateSite,
  parseSitemap,
  siteConfigFingerprint,
  stubExternalImages,
} from "../support/site";

/**
 * E2E-09 (RF-05, FUN-07, D1.4): el sitio con idioma secundario cuando la feature `i18n` esta activa. Sitio de Omega
 * (F, modo produccion) contra la segunda API (`api-features`), que toma las features de un archivo (hoy la API real
 * falla cerrado: sin `Subscription`/`TenantFeature` no hay segundo idioma). Todo con Postgres real, RLS y la firma
 * HMAC; sin traduccion automatica: cada texto en portugues lo carga y aprueba una persona (por la API del panel).
 *
 * Con la feature apagada (y para A y B, que corren en la API real) el idioma secundario no existe: ver
 * `e2e-09-i18n-features.spec.ts`. Reglas: sin traduccion aprobada no se publica (404 en ese idioma, 410 solo si
 * la cerrada era publica en ese idioma), el idioma principal nunca depende de la aprobacion, y el texto de la
 * inmobiliaria que falta en portugues cae al principal.
 */
test.describe.configure({ mode: "serial" });

interface Fixture {
  approved: OmegaListing;
  noTranslation: OmegaListing;
  draftPt: OmegaListing;
  closedApproved: OmegaListing;
  closedDraft: OmegaListing;
  pausedApproved: OmegaListing;
  titles: { approved: string; noTranslation: string; draftPt: string };
}
let fx: Fixture;
let bBefore = "";

const ptTitle = (label: string): string =>
  `${label} em português ${Math.random().toString(36).slice(2, 8)}`;

test.describe("E2E-09 · sitio en portugues de Omega (feature i18n activa)", () => {
  test("preparacion: publicaciones de Omega con distintas traducciones al portugues", async ({
    api,
    world,
    db,
    request,
  }) => {
    // Siembra varias publicaciones con traducciones por la API: con la maquina cargada supera el tope por defecto (presupuesto, no espera).
    test.setTimeout(180_000);
    bBefore = await siteConfigFingerprint(db, world.tenants.B.id);
    const titles = {
      approved: uniqueOmegaTitle("Casa con pt aprobado"),
      noTranslation: uniqueOmegaTitle("Casa sin pt"),
      draftPt: uniqueOmegaTitle("Casa con pt en borrador"),
    };
    const ctx = { api, world, db };
    fx = {
      titles,
      approved: await seedOmegaListing(ctx, {
        title: titles.approved,
        isFeatured: true,
        pt: { title: ptTitle("Casa aprovada"), status: "approved" },
      }),
      noTranslation: await seedOmegaListing(ctx, { title: titles.noTranslation }),
      draftPt: await seedOmegaListing(ctx, {
        title: titles.draftPt,
        pt: { title: ptTitle("Casa em rascunho"), status: "draft" },
      }),
      closedApproved: await seedOmegaListing(ctx, {
        title: uniqueOmegaTitle("Casa cerrada con pt"),
        pt: { title: ptTitle("Casa vendida aprovada"), status: "approved" },
        final: "closed",
      }),
      closedDraft: await seedOmegaListing(ctx, {
        title: uniqueOmegaTitle("Casa cerrada sin pt aprobado"),
        pt: { title: ptTitle("Casa vendida rascunho"), status: "draft" },
        final: "closed",
      }),
      pausedApproved: await seedOmegaListing(ctx, {
        title: uniqueOmegaTitle("Casa pausada con pt"),
        pt: { title: ptTitle("Casa pausada aprovada"), status: "approved" },
        final: "paused",
      }),
    };
    await invalidateSite(request, world, "F");
    expect(fx.approved.slug.pt).toBeTruthy();
  });

  test("home en pt: /pt, lang pt-BR, texto del tenant en portugues, hreflang y selector de idioma", async ({
    page,
    request,
  }) => {
    await stubExternalImages(page);
    const response = await page.goto(`${omegaUrl()}/pt`);
    expect(response?.status()).toBe(200);
    await expect(page.locator("html")).toHaveAttribute("lang", "pt-BR");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(OMEGA.headline.pt);
    await expect(page.getByRole("heading", { name: OMEGA.featuredTitle.pt })).toBeVisible();
    // La interfaz (mensajes de next-intl) tambien en portugues.
    await expect(page.getByRole("navigation", { name: "Navegação principal" })).toBeVisible();

    // hreflang de la home: es-AR (sin prefijo), pt-BR y x-default hacia el idioma principal.
    // (La raiz `http://host` y `http://host/` son la misma URL: se comparan normalizadas.)
    const norm = (links: Record<string, string>) =>
      Object.fromEntries(Object.entries(links).map(([k, v]) => [k, new URL(v).href]));
    expect(norm(await hreflangLinks(page))).toEqual({
      "es-AR": `${omegaUrl()}/`,
      "pt-BR": `${omegaUrl()}/pt`,
      "x-default": `${omegaUrl()}/`,
    });
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", `${omegaUrl()}/pt`);

    // Selector de idioma: del pt al es y viceversa.
    const nav = page.getByRole("navigation", { name: "Idioma" });
    await expect(nav.getByRole("link", { name: /Español/i })).toHaveAttribute("href", "/");
    expect((await request.get(`${omegaUrl()}/`)).status()).toBe(200);
    await page.goto(`${omegaUrl()}/`);
    await expect(page.locator("html")).toHaveAttribute("lang", "es-AR");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(OMEGA.headline.es);
    await expect(
      page.getByRole("navigation", { name: "Idioma" }).getByRole("link", { name: /Português/i }),
    ).toHaveAttribute("href", "/pt");
  });

  test("fallback: un texto del tenant sin traduccion al portugues se muestra en el idioma principal", async ({
    page,
  }) => {
    await stubExternalImages(page);
    await page.goto(`${omegaUrl()}/pt`);
    // `about.title` esta en pt (se traduce); `about.body` solo en es: cae al principal, no queda vacio ni roto.
    await expect(page.getByRole("heading", { name: OMEGA.aboutTitle.pt })).toBeVisible();
    await expect(page.getByText(OMEGA.aboutBody)).toBeVisible();
    // Los legales se traducen donde existen: /pt/termos con titulo y cuerpo en portugues.
    await page.goto(`${omegaUrl()}/pt/termos`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Termos e condições");
    await expect(page.getByText("Termos da Omega: texto de teste.")).toBeVisible();
  });

  test("listado en pt (/pt/imoveis): SOLO las publicaciones con traduccion aprobada; el listado en es muestra todas", async ({
    page,
    request,
  }) => {
    await stubExternalImages(page);
    await page.goto(`${omegaUrl()}/pt/imoveis`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    // Aprobada: aparece (con su titulo en portugues, enlazando al slug en pt).
    const approvedPt = page.locator(`a[href="/pt/venda/${fx.approved.slug.pt}"]`);
    await expect(approvedPt.first()).toBeVisible();
    // Sin traduccion y con traduccion en borrador: NO aparecen, ni por titulo ni por enlace.
    const html = await (await request.get(`${omegaUrl()}/pt/imoveis`)).text();
    for (const hidden of [fx.noTranslation, fx.draftPt]) {
      expect(html).not.toContain(hidden.slug.es);
      if (hidden.slug.pt) expect(html).not.toContain(hidden.slug.pt);
    }
    expect(html).not.toContain(fx.titles.noTranslation);
    expect(html).not.toContain(fx.titles.draftPt);
    // Cerradas y pausadas no se listan en ningun idioma.
    for (const gone of [fx.closedApproved, fx.pausedApproved]) {
      expect(html).not.toContain(gone.slug.pt ?? "");
    }

    // El listado del idioma principal sigue mostrando las publicadas aunque no tengan traduccion (FUN-07).
    const es = await (await request.get(`${omegaUrl()}/propiedades`)).text();
    for (const shown of [fx.approved, fx.noTranslation, fx.draftPt]) {
      expect(es, shown.slug.es).toContain(`/venta/${shown.slug.es}`);
    }
  });

  test("detalle en pt: aprobada = 200 con canonico, hreflang, lang y operacion traducida; sin aprobar = 404", async ({
    page,
    request,
  }) => {
    await stubExternalImages(page);
    const url = omegaDetailUrl(fx.approved, "pt");
    const response = await page.goto(url);
    expect(response?.status()).toBe(200);
    await expect(page.locator("html")).toHaveAttribute("lang", "pt-BR");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", url);
    expect(await hreflangLinks(page)).toEqual({
      "es-AR": omegaDetailUrl(fx.approved, "es"),
      "pt-BR": url,
      "x-default": omegaDetailUrl(fx.approved, "es"),
    });
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Casa aprovada");

    // El mismo inmueble en espanol: 200 y con las mismas alternativas.
    expect((await request.get(omegaDetailUrl(fx.approved, "es"))).status()).toBe(200);

    // Sin traduccion o en borrador: 404 en pt (el slug en es no existe en pt; el slug del borrador tampoco).
    for (const [label, listing] of [
      ["sin traduccion", fx.noTranslation],
      ["borrador", fx.draftPt],
    ] as const) {
      const byEsSlug = await request.get(`${omegaUrl()}/pt/venda/${listing.slug.es}`);
      expect(byEsSlug.status(), `${label} (slug es en pt)`).toBe(404);
      if (listing.slug.pt) {
        const byPtSlug = await request.get(omegaDetailUrl(listing, "pt"));
        expect(byPtSlug.status(), `${label} (slug pt)`).toBe(404);
        // Misma respuesta que una inexistente: no se distingue "existe pero sin aprobar".
        const missing = await request.get(`${omegaUrl()}/pt/venda/no-existe-en-ningun-idioma`);
        // (el HTML repite la ruta pedida y el flujo RSC reordena sus chunks: se compara el HTML visible normalizado)
        expect(comparableNotFound(await byPtSlug.text(), listing.slug.pt)).toBe(
          comparableNotFound(await missing.text(), "no-existe-en-ningun-idioma"),
        );
      }
      // En espanol existen: lo que no esta aprobado es solo el portugues.
      expect((await request.get(omegaDetailUrl(listing, "es"))).status(), `${label} (es)`).toBe(
        200,
      );
    }
  });

  test("la pagina en espanol de una publicacion sin portugues no declara alternativa pt", async ({
    page,
  }) => {
    await stubExternalImages(page);
    await page.goto(omegaDetailUrl(fx.noTranslation, "es"));
    const links = await hreflangLinks(page);
    expect(links["pt-BR"]).toBeUndefined();
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      omegaDetailUrl(fx.noTranslation, "es"),
    );
  });

  test("cerrada: 410 en pt solo si su traduccion era publica; pausada: 404 en ambos idiomas", async ({
    request,
  }) => {
    // Cerrada con pt aprobado: 410 en es y en pt.
    expect((await request.get(omegaDetailUrl(fx.closedApproved, "es"))).status()).toBe(410);
    expect((await request.get(omegaDetailUrl(fx.closedApproved, "pt"))).status()).toBe(410);
    // Cerrada con pt en borrador: 410 en es, 404 en pt (su traduccion nunca fue publica).
    expect((await request.get(omegaDetailUrl(fx.closedDraft, "es"))).status()).toBe(410);
    expect((await request.get(omegaDetailUrl(fx.closedDraft, "pt"))).status()).toBe(404);
    // Pausada: 404 en ambos.
    expect((await request.get(omegaDetailUrl(fx.pausedApproved, "es"))).status()).toBe(404);
    expect((await request.get(omegaDetailUrl(fx.pausedApproved, "pt"))).status()).toBe(404);
  });

  test("sitemap: la version pt solo trae las aprobadas, con alternates es-AR / pt-BR / x-default", async ({
    request,
  }) => {
    const xml = await (await request.get(`${omegaUrl()}/sitemap.xml`)).text();
    const entries = parseSitemap(xml);
    const esUrl = omegaDetailUrl(fx.approved, "es");
    const ptUrl = omegaDetailUrl(fx.approved, "pt");
    // La aprobada figura en las dos versiones, cada una con todas las alternativas.
    for (const loc of [esUrl, ptUrl]) {
      expect(entries.has(loc), loc).toBe(true);
      expect(entries.get(loc)).toEqual({
        "es-AR": esUrl,
        "pt-BR": ptUrl,
        "x-default": esUrl,
      });
    }
    // Sin traduccion o en borrador: solo la version en espanol, sin alternativa pt.
    for (const listing of [fx.noTranslation, fx.draftPt]) {
      const es = omegaDetailUrl(listing, "es");
      expect(entries.has(es), es).toBe(true);
      expect(entries.get(es)?.["pt-BR"]).toBeUndefined();
      expect(xml).not.toContain(`/pt/venda/${listing.slug.es}`);
      if (listing.slug.pt) expect(xml).not.toContain(`/pt/venda/${listing.slug.pt}`);
    }
    // Cerradas y pausadas fuera de todo el sitemap.
    for (const gone of [fx.closedApproved, fx.closedDraft, fx.pausedApproved]) {
      expect(xml).not.toContain(gone.slug.es);
      if (gone.slug.pt) expect(xml).not.toContain(gone.slug.pt);
    }
    // Paginas fijas en los dos idiomas con sus alternativas.
    expect(entries.get(`${omegaUrl()}/pt`)).toMatchObject({ "pt-BR": `${omegaUrl()}/pt` });
    expect(entries.has(`${omegaUrl()}/pt/imoveis`)).toBe(true);
  });

  test("aprobar la traduccion en borrador la publica en pt (listado, detalle y sitemap) tras revalidar", async ({
    api,
    world,
    request,
    page,
  }) => {
    const token = await loginAs(api, world, world.tenants.F.owner);
    await putPortuguese(
      api,
      token,
      fx.draftPt.listingId,
      { priceAmount: 14_500_000 },
      { title: ptTitle("Casa agora aprovada"), status: "approved" },
    );
    await invalidateSite(request, world, "F");
    await stubExternalImages(page);
    const response = await page.goto(`${omegaUrl()}/pt/imoveis`);
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("link", { name: /Casa agora aprovada/ }).first()).toBeVisible();
    // El slug en portugues se asigno al crear la traduccion y no cambia al editar: el detalle responde 200.
    const detail = await request.get(omegaDetailUrl(fx.draftPt, "pt"));
    expect(detail.status()).toBe(200);
    const xml = await (await request.get(`${omegaUrl()}/sitemap.xml`)).text();
    expect(xml).toContain(omegaDetailUrl(fx.draftPt, "pt"));
  });

  test("el idioma que Omega no habilito (en) es 404; y A y B, sin la feature, no tienen /pt", async ({
    request,
    db,
    world,
  }) => {
    expect((await request.get(`${omegaUrl()}/en`)).status()).toBe(404);
    expect((await request.get(`${omegaUrl()}/en/propiedades`)).status()).toBe(404);
    // A habilita pt en su TenantSite, pero la API real no le da la feature i18n: solo existe el idioma principal.
    expect((await request.get(`${URLS.siteA}/pt`)).status()).toBe(404);
    expect((await request.get(`${URLS.siteA}/pt/imoveis`)).status()).toBe(404);
    expect((await request.get(`${URLS.siteB}/pt`)).status()).toBe(404);
    // Y B no cambio durante todo el recorrido: misma configuracion publicada y su sitio sigue siendo el de B.
    expect(await siteConfigFingerprint(db, world.tenants.B.id)).toBe(bBefore);
    const homeB = await (await request.get(URLS.siteB)).text();
    expect(homeB).toContain("Inmobiliaria Beta");
    expect(homeB).not.toContain(OMEGA.brand);
  });
});
