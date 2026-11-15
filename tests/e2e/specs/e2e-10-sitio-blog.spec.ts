import type { Page } from "@playwright/test";
import { URLS } from "../environment";
import { expect, test } from "../fixtures";
import { createApi, type Api } from "../support/api";
import { hasHorizontalOverflow, seriousViolations } from "../support/axe";
import {
  blogImageId,
  createPost,
  invalidatePosts,
  paragraph,
  textNode,
  transitionPost,
  uniquePostTitle,
  type CreatedPost,
} from "../support/blog";
import { loginAs } from "../support/catalog";
import { setFeatures } from "../support/features";
import { OMEGA, omegaUrl, seedOmegaListing, uniqueOmegaTitle } from "../support/omega";
import { hreflangLinks, parseSitemap, siteUrlOf, stubExternalImages } from "../support/site";

/**
 * E2E-10 (parte del SITIO, M7-04) · S5 · el blog de la inmobiliaria con el sitio REAL de Omega (F, produccion), la API
 * real con la feature `blog` y Postgres. Las notas se crean por la API del panel (el recorrido panel -> publicar ->
 * sitio completo es de QA, M7-05). Se prueba: lista y nota con su render, 404 de borrador / archivada / inexistente /
 * sin traduccion aprobada, hreflang solo de idiomas aprobados, sitemap, seccion "Del blog" del home gobernada por la
 * feature, contenido hostil que no se ejecuta (SEC-06), eventos `post_view` / `post_interaction` / `post_share` sin
 * cookies ni storage, accesibilidad (axe) y sin desborde horizontal a 335 px. B (sin la feature) no cambia.
 *
 * Corre sola y en serie (ver `ALONE_SPECS` en `playwright.config.ts`): prende y apaga la feature `blog` de Omega, y las
 * demas pruebas de Omega suponen solo `i18n`.
 */
test.describe.configure({ mode: "serial", timeout: 90_000 });
const WAIT = { timeout: 30_000 } as const;

let apiF: Api;
let token = "";
let main: CreatedPost; // publicada, es + pt aprobado, con tarjeta, imagen y contenido hostil
let onlyEs: CreatedPost; // publicada solo en es (pt en borrador)
let draft: CreatedPost;
let archived: CreatedPost;
let titles: { main: string; mainPt: string; onlyEs: string; draft: string; archived: string };
let publicListingTitle = "";
let pausedListingTitle = "";

test.afterAll(({ world }) => {
  // Deja a Omega como la corrida lo encontro (las demas pruebas suponen `i18n`).
  setFeatures(world.tenants.F.id, ["i18n"]);
});

const blogUrl = (path = ""): string => `${omegaUrl()}/blog${path}`;
const ptBlogUrl = (path = ""): string => `${omegaUrl()}/pt/blog${path}`;

async function rejectCookies(page: Page): Promise<void> {
  const banner = page.getByRole("region", { name: "Cookies" });
  if (await banner.isVisible()) await banner.getByRole("button", { name: "Rechazar" }).click();
}

test("preparacion: feature blog, dos publicaciones (una pausada) y cinco notas", async ({
  playwright,
  api,
  world,
  db,
  request,
}) => {
  const f = world.tenants.F;
  setFeatures(f.id, ["i18n", "blog"]);
  apiF = createApi(playwright, URLS.apiFeatures);
  token = await loginAs(apiF, world, f.owner);

  publicListingTitle = uniqueOmegaTitle("Casa publica del blog");
  pausedListingTitle = uniqueOmegaTitle("Casa pausada del blog");
  const pub = await seedOmegaListing({ api, world, db }, { title: publicListingTitle });
  const paused = await seedOmegaListing(
    { api, world, db },
    { title: pausedListingTitle, final: "paused" },
  );

  titles = {
    main: uniquePostTitle("Como calcular el valor"),
    mainPt: uniquePostTitle("Como calcular o valor"),
    onlyEs: uniquePostTitle("Guia solo en espanol"),
    draft: uniquePostTitle("Borrador secreto"),
    archived: uniquePostTitle("Nota archivada"),
  };

  const hostile = [
    paragraph(textNode("<script>window.__pwned = 1</script>")),
    paragraph(textNode('<img src=x onerror="window.__pwned = 2">')),
    paragraph(
      textNode("Visitá nuestra guía", [
        { type: "link", attrs: { href: "https://example.com/guia", target: "_blank", rel: "x" } },
      ]),
    ),
    {
      type: "heading",
      attrs: { level: 2 },
      content: [textNode("Primero, los comparables")],
    },
    { type: "image", attrs: { cloudinaryId: blogImageId(f.id, "plano"), alt: "Plano de la casa" } },
    { type: "listingCard", attrs: { listingId: pub.listingId } },
    { type: "listingCard", attrs: { listingId: paused.listingId } },
  ];

  main = await createPost(apiF, token, f.id, {
    listingIds: [pub.listingId, paused.listingId],
    translations: [
      {
        locale: "es",
        title: titles.main,
        excerpt: "Una guia corta para ponerle precio a tu casa.",
        status: "approved",
        blocks: hostile,
      },
      {
        locale: "pt",
        title: titles.mainPt,
        excerpt: "Um guia curto para precificar a sua casa.",
        status: "approved",
      },
    ],
  });
  onlyEs = await createPost(apiF, token, f.id, {
    translations: [
      {
        locale: "es",
        title: titles.onlyEs,
        excerpt: "Solo existe en espanol.",
        status: "approved",
      },
      {
        locale: "pt",
        title: uniquePostTitle("Rascunho em portugues"),
        excerpt: "Ainda em rascunho.",
        status: "draft",
      },
    ],
  });
  draft = await createPost(apiF, token, f.id, {
    translations: [{ locale: "es", title: titles.draft, excerpt: "Todavia no se publica." }],
  });
  archived = await createPost(apiF, token, f.id, {
    translations: [{ locale: "es", title: titles.archived, excerpt: "Ya no esta disponible." }],
  });

  await transitionPost(apiF, token, main.id, "published");
  await transitionPost(apiF, token, onlyEs.id, "published");
  await transitionPost(apiF, token, archived.id, "published");
  await transitionPost(apiF, token, archived.id, "archived");
  await invalidatePosts(request, world, "F", [main.id, onlyEs.id, draft.id, archived.id]);
});

test.describe("lista del blog", () => {
  test("E2E-10 · S5 · /blog lista solo las notas publicadas con traduccion publica, de la mas reciente a la mas antigua", async ({
    page,
  }) => {
    await stubExternalImages(page);
    const response = await page.goto(blogUrl());
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: "Blog" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: titles.main })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: titles.onlyEs })).toBeVisible();
    await expect(page.getByText(titles.draft)).toHaveCount(0);
    await expect(page.getByText(titles.archived)).toHaveCount(0);
    await expect(page.getByText(titles.mainPt)).toHaveCount(0);
    // El enlace de la tarjeta lleva a la nota en el idioma principal (sin prefijo).
    await expect(page.getByRole("link", { name: titles.main })).toHaveAttribute(
      "href",
      `/blog/${main.slugs.es}`,
    );
    // La mas reciente primero.
    const headings = await page.getByRole("heading", { level: 2 }).allTextContents();
    expect(headings.indexOf(titles.onlyEs)).toBeLessThan(headings.indexOf(titles.main));
    // El menu del sitio ofrece el blog (la feature esta activa).
    await expect(
      page.getByRole("navigation", { name: "Navegación principal" }).getByRole("link", {
        name: "Blog",
      }),
    ).toHaveAttribute("href", "/blog");
  });

  test("/pt/blog lista solo lo que tiene traduccion aprobada al portugues", async ({ page }) => {
    await stubExternalImages(page);
    expect((await page.goto(ptBlogUrl()))?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 2, name: titles.mainPt })).toBeVisible();
    // La nota con pt en borrador y las de solo es no aparecen en pt.
    await expect(page.getByText(titles.onlyEs)).toHaveCount(0);
    await expect(page.getByText(titles.main, { exact: true })).toHaveCount(0);
    await expect(page.locator("html")).toHaveAttribute("lang", "pt-BR");
  });

  test("una pagina fuera de rango o con parametro invalido: 404 / primera pagina", async ({
    request,
  }) => {
    expect((await request.get(blogUrl("?pagina=99"))).status()).toBe(404);
    expect((await request.get(blogUrl("?pagina=abc"))).status()).toBe(200);
  });
});

test.describe("nota del blog", () => {
  test("E2E-10 · S5 · la nota dibuja su cuerpo, la imagen, el enlace y SOLO la tarjeta de la publicacion publica", async ({
    page,
  }) => {
    await stubExternalImages(page);
    const response = await page.goto(blogUrl(`/${main.slugs.es}`));
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(titles.main);
    await expect(page.getByText(/min de lectura/)).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 2, name: "Primero, los comparables" }),
    ).toBeVisible();
    await expect(page.getByRole("img", { name: "Plano de la casa" })).toBeVisible();
    await expect(page.getByRole("img", { name: "Frente de una casa en venta" })).toBeVisible();

    // Tarjeta de la publicacion publica con la tarjeta existente; la pausada NO se dibuja.
    await expect(page.getByRole("heading", { name: publicListingTitle })).toBeVisible();
    await expect(page.getByText(pausedListingTitle)).toHaveCount(0);

    // El enlace lo fija el sitio: rel completo y nueva pestana (es externo), aunque el documento dijera otra cosa.
    const link = page.getByRole("link", { name: "Visitá nuestra guía" });
    await expect(link).toHaveAttribute("href", "https://example.com/guia");
    await expect(link).toHaveAttribute("rel", "noopener noreferrer nofollow ugc");
    await expect(link).toHaveAttribute("target", "_blank");
  });

  test("SEC-06 · el contenido hostil se muestra como texto y no se ejecuta", async ({ page }) => {
    const dialogs: string[] = [];
    page.on("dialog", (dialog) => {
      dialogs.push(dialog.message());
      void dialog.dismiss();
    });
    await stubExternalImages(page);
    await page.goto(blogUrl(`/${main.slugs.es}`));
    await expect(page.getByText("<script>window.__pwned = 1</script>")).toBeVisible();
    await expect(page.getByText('<img src=x onerror="window.__pwned = 2">')).toBeVisible();
    expect(
      await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned),
    ).toBeUndefined();
    expect(dialogs).toEqual([]);
    // Ningun elemento del cuerpo trae un manejador de eventos ni un <script> con el texto del contenido.
    const unsafe = await page.evaluate(() => {
      const article = document.querySelector("article");
      if (!article) return ["sin article"];
      const out: string[] = [];
      for (const el of article.querySelectorAll("*")) {
        for (const attr of el.getAttributeNames()) {
          if (attr.startsWith("on")) out.push(`${el.tagName}[${attr}]`);
        }
        if (el.tagName === "SCRIPT" && el.getAttribute("type") !== "application/ld+json") {
          out.push("SCRIPT");
        }
      }
      return out;
    });
    expect(unsafe).toEqual([]);
  });

  test("metadata, Open Graph y schema.org Article; hreflang solo de idiomas con traduccion aprobada", async ({
    page,
  }) => {
    await stubExternalImages(page);
    await page.goto(blogUrl(`/${main.slugs.es}`));
    await expect(page).toHaveTitle(new RegExp(titles.main.slice(0, 20)));
    await expect(page.locator('meta[property="og:type"]')).toHaveAttribute("content", "article");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      new RegExp(`/blog/${main.slugs.es}$`),
    );
    const alternates = await hreflangLinks(page);
    expect(Object.keys(alternates).sort()).toEqual(["es-AR", "pt-BR", "x-default"]);
    expect(alternates["es-AR"]).toMatch(new RegExp(`/blog/${main.slugs.es}$`));
    expect(alternates["pt-BR"]).toMatch(new RegExp(`/pt/blog/${main.slugs.pt}$`));
    expect(alternates["x-default"]).toMatch(new RegExp(`/blog/${main.slugs.es}$`));
    const ld = await page
      .locator('script[type="application/ld+json"]')
      .evaluateAll((nodes) =>
        nodes.map((n) => JSON.parse(n.textContent ?? "null") as Record<string, unknown>),
      );
    const article = ld.find((item) => item["@type"] === "Article");
    expect(article).toMatchObject({
      "@type": "Article",
      headline: titles.main,
      inLanguage: "es-AR",
      author: { "@type": "Organization" },
    });
    // La nota solo en es no declara hreflang (existe en un solo idioma).
    await page.goto(blogUrl(`/${onlyEs.slugs.es}`));
    expect(await hreflangLinks(page)).toEqual({});
  });

  test("la nota en portugues vive bajo /pt/blog y ofrece el enlace al otro idioma", async ({
    page,
  }) => {
    await stubExternalImages(page);
    expect((await page.goto(ptBlogUrl(`/${main.slugs.pt}`)))?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(titles.mainPt);
    await expect(
      page.getByRole("navigation", { name: /também está em/ }).getByRole("link"),
    ).toHaveAttribute("href", `/blog/${main.slugs.es}`);
  });
});

test.describe("404: lo que no es publico no existe", () => {
  test("E2E-10 · borrador, archivada, inexistente, otro idioma y slug invalido: 404 identico, sin pista del estado", async ({
    request,
  }) => {
    const urls = [
      blogUrl(`/${draft.slugs.es}`),
      blogUrl(`/${archived.slugs.es}`),
      blogUrl("/esta-nota-no-existe"),
      blogUrl("/slug_INVALIDO"),
      // La nota solo en es y su traduccion pt en borrador: no existe en pt.
      ptBlogUrl(`/${onlyEs.slugs.pt}`),
      // El slug de es bajo el prefijo pt tampoco existe (sin respaldo de idioma).
      ptBlogUrl(`/${onlyEs.slugs.es}`),
      blogUrl(`/${main.slugs.es}/otra-cosa`),
    ];
    for (const url of urls) {
      const response = await request.get(url);
      expect(response.status(), url).toBe(404);
      const html = await response.text();
      expect(html, url).not.toContain(titles.draft);
      expect(html, url).not.toContain(titles.archived);
    }
  });

  test("las notas pausadas o archivadas no estan en el sitemap; las publicadas si, con hreflang solo aprobado", async ({
    request,
  }) => {
    const xml = await (await request.get(`${omegaUrl()}/sitemap.xml`)).text();
    const urls = parseSitemap(xml);
    const find = (suffix: string) => [...urls.keys()].find((u) => u.endsWith(suffix));
    expect(find("/blog")).toBeDefined();
    expect(find(`/blog/${main.slugs.es}`)).toBeDefined();
    expect(find(`/pt/blog/${main.slugs.pt}`)).toBeDefined();
    expect(find(`/blog/${onlyEs.slugs.es}`)).toBeDefined();
    expect(find(`/pt/blog/${onlyEs.slugs.pt}`)).toBeUndefined();
    expect(find(draft.slugs.es!)).toBeUndefined();
    expect(find(archived.slugs.es!)).toBeUndefined();
    const alternates = urls.get(find(`/blog/${main.slugs.es}`)!) ?? {};
    expect(Object.keys(alternates).sort()).toEqual(["es-AR", "pt-BR", "x-default"]);
    expect(urls.get(find(`/blog/${onlyEs.slugs.es}`)!) ?? {}).toEqual({});
  });
});

test.describe("home y feature", () => {
  test("la seccion 'Del blog' del home muestra las ultimas notas y enlaza al blog", async ({
    page,
  }) => {
    await stubExternalImages(page);
    await page.goto(omegaUrl());
    const section = page.locator('[data-section="blog_latest"]');
    await expect(section.getByRole("heading", { level: 2, name: OMEGA.blogTitle })).toBeVisible();
    await expect(section.getByRole("heading", { level: 3, name: titles.onlyEs })).toBeVisible();
    await expect(section.getByText(titles.draft)).toHaveCount(0);
    await expect(section.getByRole("link", { name: "Ver todas las notas" })).toHaveAttribute(
      "href",
      "/blog",
    );
  });

  test("B (sin la feature) no tiene blog: /blog es 404, no hay enlace ni notas de Omega", async ({
    request,
    page,
  }) => {
    expect((await request.get(`${siteUrlOf("B")}/blog`)).status()).toBe(404);
    expect((await request.get(`${siteUrlOf("B")}/blog/${main.slugs.es}`)).status()).toBe(404);
    await page.goto(siteUrlOf("B"));
    await expect(page.getByRole("link", { name: "Blog", exact: true })).toHaveCount(0);
  });

  test("sin la feature `blog` el blog desaparece (404, sin enlace ni seccion) y vuelve al reactivarla", async ({
    world,
    request,
    page,
  }) => {
    setFeatures(world.tenants.F.id, ["i18n"]);
    await invalidatePosts(request, world, "F", [main.id]);
    expect((await request.get(blogUrl())).status()).toBe(404);
    expect((await request.get(blogUrl(`/${main.slugs.es}`))).status()).toBe(404);
    await stubExternalImages(page);
    await page.goto(omegaUrl());
    await expect(page.locator('[data-section="blog_latest"]')).toHaveCount(0);
    await expect(
      page.getByRole("navigation", { name: "Navegación principal" }).getByRole("link", {
        name: "Blog",
      }),
    ).toHaveCount(0);
    const xml = await (await request.get(`${omegaUrl()}/sitemap.xml`)).text();
    expect(xml).not.toContain("/blog");

    setFeatures(world.tenants.F.id, ["i18n", "blog"]);
    await invalidatePosts(request, world, "F", [main.id]);
    expect((await request.get(blogUrl(`/${main.slugs.es}`))).status()).toBe(200);
  });
});

test.describe("eventos de la nota (D5): sin cookies ni storage", () => {
  test("post_view al leer, post_share al compartir y post_interaction en la tarjeta y el CTA", async ({
    world,
    db,
    page,
    context,
    clientIp,
  }) => {
    await page.context().setExtraHTTPHeaders({ "x-real-ip": clientIp });
    await stubExternalImages(page);
    await page.route("https://wa.me/**", (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: "<html>wa</html>" }),
    );
    const eventsOf = () =>
      db.rows<{
        eventType: string;
        pageType: string | null;
        postId: string | null;
        listingId: string | null;
      }>(
        `SELECT "eventType", "pageType", "postId", "listingId" FROM "MetricEvent"
          WHERE "tenantId" = $1 AND "postId" = $2 ORDER BY "occurredAt"`,
        [world.tenants.F.id, main.id],
      );
    const aBefore = await db.count(`SELECT 1 FROM "MetricEvent" WHERE "tenantId" = $1`, [
      world.tenants.A.id,
    ]);
    const bBefore = await db.count(`SELECT 1 FROM "MetricEvent" WHERE "tenantId" = $1`, [
      world.tenants.B.id,
    ]);

    await page.goto(blogUrl(`/${main.slugs.es}`));
    await rejectCookies(page);

    await expect
      .poll(async () => (await eventsOf()).filter((e) => e.eventType === "post_view").length, WAIT)
      .toBe(1);
    const view = (await eventsOf()).find((e) => e.eventType === "post_view")!;
    expect(view).toMatchObject({ pageType: "post_detail", postId: main.id, listingId: null });

    // Compartir por WhatsApp (enlace comun que abre otra pestana): el click cuenta aunque no se navegue.
    const noNavigate = (el: Element) => el.addEventListener("click", (e) => e.preventDefault());
    const whatsapp = page.getByRole("link", { name: "Compartir en WhatsApp" });
    await expect(whatsapp).toHaveAttribute("href", /^https:\/\/wa\.me\/\?text=/);
    await whatsapp.evaluate(noNavigate);
    await whatsapp.click();
    await expect
      .poll(async () => (await eventsOf()).filter((e) => e.eventType === "post_share").length, WAIT)
      .toBe(1);

    // Tarjeta de propiedad dentro de la nota: post_interaction (sin navegar) y luego el CTA (navega: se manda de inmediato).
    const card = page.getByRole("link", { name: publicListingTitle });
    await card.evaluate(noNavigate);
    await card.click();
    await expect
      .poll(
        async () => (await eventsOf()).filter((e) => e.eventType === "post_interaction").length,
        WAIT,
      )
      .toBe(1);
    // La API deduplica por visitante, dia y tipo: el CTA se prueba con OTRO visitante (otra IP).
    await page.context().setExtraHTTPHeaders({ "x-real-ip": clientIp.replace(/\.\d+$/, ".253") });
    await page.goto(blogUrl(`/${main.slugs.es}`));
    // El beacon se descarga con el navegador ocioso: se espera a que este visitante haya registrado su vista (hay 2).
    await expect
      .poll(async () => (await eventsOf()).filter((e) => e.eventType === "post_view").length, WAIT)
      .toBe(2);
    await page.getByRole("link", { name: "Ver todas las propiedades" }).click();
    await expect
      .poll(
        async () => (await eventsOf()).filter((e) => e.eventType === "post_interaction").length,
        WAIT,
      )
      .toBe(2);

    // `post_view` una vez por carga: una por visitante y por carga.
    expect((await eventsOf()).filter((e) => e.eventType === "post_view")).toHaveLength(2);

    // Privacidad (RT-07): ni cookies ni storage del navegador para la analitica.
    expect(
      await page.evaluate(async () => ({
        local: window.localStorage.length,
        session: window.sessionStorage.length,
        indexedDb: (await indexedDB.databases?.())?.length ?? 0,
      })),
    ).toEqual({ local: 0, session: 0, indexedDb: 0 });
    expect((await context.cookies()).map((c) => c.name).filter((n) => n !== "sp_consent")).toEqual(
      [],
    );

    // Los otros tenants no cambiaron.
    expect(
      await db.count(`SELECT 1 FROM "MetricEvent" WHERE "tenantId" = $1`, [world.tenants.A.id]),
    ).toBe(aBefore);
    expect(
      await db.count(`SELECT 1 FROM "MetricEvent" WHERE "tenantId" = $1`, [world.tenants.B.id]),
    ).toBe(bBefore);
  });

  test("copiar el link avisa el resultado y cuenta como post_share", async ({
    world,
    db,
    page,
    context,
    clientIp,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.context().setExtraHTTPHeaders({ "x-real-ip": clientIp });
    await stubExternalImages(page);
    await page.goto(blogUrl(`/${main.slugs.es}`));
    await rejectCookies(page);
    await page.getByRole("button", { name: "Copiar link" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Link copiado" })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
      `/blog/${main.slugs.es}`,
    );
    await expect
      .poll(
        () =>
          db.count(
            `SELECT 1 FROM "MetricEvent" WHERE "tenantId" = $1 AND "postId" = $2 AND "eventType" = 'post_share'`,
            [world.tenants.F.id, main.id],
          ),
        WAIT,
      )
      .toBeGreaterThanOrEqual(1);
  });
});

test.describe("accesibilidad y movil", () => {
  for (const [name, path] of [
    ["lista", () => blogUrl()],
    ["nota", () => blogUrl(`/${main.slugs.es}`)],
  ] as const) {
    test(`${name}: sin violaciones graves de axe y sin desborde horizontal a 335 px`, async ({
      page,
    }) => {
      await stubExternalImages(page);
      await page.setViewportSize({ width: 335, height: 800 });
      await page.goto(path());
      await rejectCookies(page);
      expect(await seriousViolations(page)).toEqual([]);
      expect(await hasHorizontalOverflow(page)).toBe(false);
      await page.setViewportSize({ width: 1280, height: 800 });
      expect(await seriousViolations(page)).toEqual([]);
    });
  }
});
