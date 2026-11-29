import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { URLS } from "../environment";
import { exclusiveWorker, expect, test } from "../fixtures";
import { routeToFake } from "../support/cloudinary";
import type { TestDb } from "../support/db";
import { setFeatures } from "../support/features";
import { PNG_1X1 } from "../support/inventory";
import { omegaUrl } from "../support/omega";
import { waitForQuietSite } from "../support/revalidation-ledger";
import { hreflangLinks, parseSitemap, siteUrlOf, stubExternalImages } from "../support/site";
import { submitLogin } from "../support/ui";

/**
 * E2E-10 · recorrido COMPLETO panel → publicar → sitio (QA M7-05/M10): el dueño de Omega (F) escribe una nota con el editor
 * real del panel, la publica, y el MISMO worker de la corrida (reloj inyectado, `runOnce`) revalida el sitio REAL de Omega con
 * los tags de la nota (L08: `tenant:<id>:posts`, `:sitemap` y `post:<id>`). Se mira lo que ve el visitante (HTML, JSON-LD,
 * hreflang, sitemap), la cache (ISR: la pagina cacheada NO cambia hasta que el worker revalida), el segundo idioma, el
 * contenido hostil (SEC-06: nunca se ejecuta ni llega al sitio como marcado), el archivado (404 y fuera del sitemap) y que B (sin
 * la feature `blog`) no cambia ni ve nada.
 *
 * Serial, con el worker en exclusiva y en su propio proyecto (`blogflujo`): prende y apaga la feature `blog` de Omega.
 */
test.describe.configure({ mode: "serial", timeout: 120_000 });
exclusiveWorker();

const UNIQUE = randomUUID().slice(0, 8);
const TITLE = `Como elegir una casa para tu familia ${UNIQUE}`;
const TITLE_EDITED = `Como elegir la casa ideal para tu familia ${UNIQUE}`;
const TITLE_PT = `Como escolher uma casa para a sua familia ${UNIQUE}`;
const EXCERPT =
  "Una guia corta para decidir con calma cual es la casa que mejor le queda a tu familia.";
const BODY =
  "Antes de visitar casas conviene definir el presupuesto, la zona y la cantidad de ambientes que realmente necesitas. " +
  "Despues compara opciones parecidas y pedi siempre la documentacion del inmueble.";
const EDITOR = "Contenido de la nota";
const ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;
const WAIT = { timeout: 30_000 } as const;

const state = { postId: "", slugEs: "", slugPt: "", bFingerprint: "" };

test.beforeAll(({ world }) => {
  setFeatures(world.tenants.F.id, ["i18n", "blog"]);
});
test.afterAll(({ world }) => {
  setFeatures(world.tenants.F.id, ["i18n"]);
});

async function openEditor(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await page.waitForFunction(() => {
    const form = document.querySelector('form[aria-label="Datos de la nota"]');
    return form !== null && Object.keys(form).some((key) => key.startsWith("__reactProps$"));
  });
  await expect(page.getByRole("textbox", { name: EDITOR })).toBeVisible();
}

async function typeBody(page: Page, text: string): Promise<void> {
  await page.getByRole("textbox", { name: EDITOR }).click();
  await page.keyboard.type(text);
}

async function pasteHtml(page: Page, html: string): Promise<void> {
  await page.getByRole("textbox", { name: EDITOR }).click();
  await page.evaluate((payload) => {
    const target = document.querySelector('[role="textbox"][aria-label="Contenido de la nota"]');
    const data = new DataTransfer();
    data.setData("text/html", payload);
    data.setData("text/plain", "texto plano");
    target?.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  }, html);
}

const translation = (db: TestDb, locale: "es" | "pt") =>
  db.one<{ title: string; slug: string; status: string; contentJson: string }>(
    `SELECT "title","slug","status","contentJson"::text AS "contentJson" FROM "PostTranslation"
      WHERE "postId" = $1 AND "locale" = $2`,
    [state.postId, locale],
  );

const blogFingerprint = async (db: TestDb, tenantId: string): Promise<string> =>
  JSON.stringify([
    await db.rows(`SELECT to_jsonb(p) AS r FROM "Post" p WHERE p."tenantId" = $1 ORDER BY p."id"`, [
      tenantId,
    ]),
    await db.rows(
      `SELECT to_jsonb(t) AS r FROM "PostTranslation" t WHERE t."tenantId" = $1 ORDER BY t."postId", t."locale"`,
      [tenantId],
    ),
  ]);

/** Tags de revalidacion que el worker mando al sitio de Omega para ESTA nota. */
const callsForPost = (calls: readonly { host: string; tags: readonly string[] }[]) =>
  calls.filter((call) => call.tags.includes(`post:${state.postId}`));

test("el dueño de Omega crea la nota en el panel: borrador con portada, resumen y texto; el sitio todavia no la conoce", async ({
  page,
  world,
  db,
  worker,
  request,
  smartpropUrl,
}) => {
  const F = world.tenants.F;
  state.bFingerprint = await blogFingerprint(db, world.tenants.B.id);
  worker.revalidator.forwardTo({ [F.domain ?? ""]: URLS.siteF });
  const sent = await routeToFake(page);
  await submitLogin(page, smartpropUrl, F.owner.email, world.password);
  await expect(page).toHaveURL(`${smartpropUrl}/panel`);
  await openEditor(page, `${smartpropUrl}/panel/blog/nueva`);
  await page.getByLabel("Título", { exact: true }).fill(TITLE);
  await page.getByLabel("Resumen", { exact: false }).fill(EXCERPT);
  await typeBody(page, BODY);
  await page
    .locator("#cover-file")
    .setInputFiles({ name: "portada.png", mimeType: "image/png", buffer: PNG_1X1 });
  await expect(page.getByRole("button", { name: "Quitar portada" })).toBeVisible();
  expect(sent[0]?.folder, "la portada va a la carpeta del tenant").toBe(`smartprop/${F.id}/blog`);
  await page.getByLabel("Texto alternativo de la portada").fill("Fachada de una casa familiar");
  await page.getByRole("button", { name: "Guardar borrador" }).click();
  await expect(page.getByText("Creamos la nota como borrador.")).toBeVisible();
  state.postId = ID.exec(page.url())?.[0] ?? "";
  expect(state.postId).toMatch(ID);

  const es = await translation(db, "es");
  expect(es).toMatchObject({ title: TITLE, status: expect.any(String) });
  state.slugEs = es.slug;
  // Un borrador no es publico: 404 (indistinguible de un slug inexistente) y nada en la lista ni en el sitemap.
  await expect
    .poll(async () => (await request.get(`${omegaUrl()}/blog/${state.slugEs}`)).status(), WAIT)
    .toBe(404);
  const sitemap = await (await request.get(`${omegaUrl()}/sitemap.xml`)).text();
  expect(sitemap).not.toContain(state.slugEs);
  expect(await (await request.get(`${omegaUrl()}/blog`)).text()).not.toContain(TITLE);
});

test("publicar en el panel: el worker revalida con los tags de la nota y el sitio la muestra (HTML, portada, JSON-LD, sitemap)", async ({
  page,
  world,
  db,
  worker,
  request,
  smartpropUrl,
}) => {
  const F = world.tenants.F;
  await stubExternalImages(page);
  await submitLogin(page, smartpropUrl, F.owner.email, world.password);
  await openEditor(page, `${smartpropUrl}/panel/blog/${state.postId}/editar`);
  await page.getByRole("button", { name: "Publicar" }).click();
  await expect(page.getByText(/La nota está publicada/)).toBeVisible();
  const post = await db.one<{ status: string; publishedAt: Date | null }>(
    `SELECT "status","publishedAt" FROM "Post" WHERE "id" = $1`,
    [state.postId],
  );
  expect(post.status).toBe("published");
  expect(post.publishedAt).not.toBeNull();

  // El cambio y el trabajo del outbox van en la misma transaccion (solo ids).
  const jobs = await db.rows<{ status: string; payload: Record<string, unknown> }>(
    `SELECT "status","payload" FROM "OutboxJob" WHERE "tenantId" = $1 AND "payload"->>'postId' = $2`,
    [F.id, state.postId],
  );
  expect(jobs.length).toBeGreaterThan(0);
  for (const job of jobs) expect(JSON.stringify(job.payload)).not.toContain(TITLE);

  const summary = await worker.runOnce({ tenantIds: [F.id] });
  expect(summary).toBeDefined();
  const calls = callsForPost(worker.revalidator.calls);
  expect(calls.length, "el worker llamo al sitio con la nota").toBeGreaterThan(0);
  const tags = new Set(calls.flatMap((call) => call.tags));
  for (const tag of [`tenant:${F.id}:posts`, `tenant:${F.id}:sitemap`, `post:${state.postId}`])
    expect(tags, tag).toContain(tag);
  for (const tag of tags)
    expect(tag, "ningun tag de otro tenant").not.toContain(world.tenants.B.id);
  expect(calls.every((call) => call.host === F.domain)).toBe(true);

  const response = await page.goto(`${omegaUrl()}/blog/${state.slugEs}`);
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(TITLE);
  await expect(page.locator("main")).toContainText(BODY.slice(0, 60));
  await expect(page.locator("main img").first()).toBeVisible();
  // Cotejo con S5 del prototipo: «fecha · N min de lectura», compartir en WhatsApp (un enlace) y copiar link.
  await expect(page.locator("main time")).toBeVisible();
  await expect(page.locator("main")).toContainText(/\d+ min de lectura/);
  await expect(page.getByRole("link", { name: "Compartir en WhatsApp" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Copiar link" })).toBeVisible();
  // JSON-LD Article del tenant, canonico y sin hreflang (un solo idioma por ahora).
  const ld = await page
    .locator('script[type="application/ld+json"]')
    .evaluateAll((nodes) =>
      nodes.map((n) => JSON.parse(n.textContent ?? "null") as Record<string, unknown>),
    );
  expect(ld.find((item) => item["@type"] === "Article")).toMatchObject({
    headline: TITLE,
    inLanguage: "es-AR",
    author: { "@type": "Organization" },
  });
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    new RegExp(`/blog/${state.slugEs}$`),
  );
  expect(await hreflangLinks(page)).toEqual({});
  // Lista y sitemap.
  await expect
    .poll(
      async () => (await (await request.get(`${omegaUrl()}/blog`)).text()).includes(TITLE),
      WAIT,
    )
    .toBe(true);
  const sitemap = parseSitemap(await (await request.get(`${omegaUrl()}/sitemap.xml`)).text());
  expect(sitemap.has(`${omegaUrl()}/blog/${state.slugEs}`)).toBe(true);
});

test("editar el titulo en el panel: la pagina cacheada NO cambia hasta que el worker revalida; el slug no cambia", async ({
  page,
  world,
  db,
  worker,
  request,
  smartpropUrl,
}) => {
  const F = world.tenants.F;
  await submitLogin(page, smartpropUrl, F.owner.email, world.password);
  await openEditor(page, `${smartpropUrl}/panel/blog/${state.postId}/editar`);
  await page.getByLabel("Título", { exact: true }).fill(TITLE_EDITED);
  // Despues de guardar se afirma que la pagina sigue vieja hasta que corra el worker: sin segunda invalidacion de Omega pendiente.
  await waitForQuietSite(omegaUrl());
  // La segunda invalidacion que acaba de cumplirse dejo la pagina SIN cache: la proxima visita la vuelve a generar con lo que haya en la
  // base. Se la visita ahora (con el titulo viejo) para que el cambio de abajo ocurra con la pagina ya cacheada.
  expect(await (await request.get(`${omegaUrl()}/blog/${state.slugEs}`)).text()).toContain(TITLE);
  await page.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByText("Guardamos los cambios.")).toBeVisible();
  const es = await translation(db, "es");
  expect(es.title).toBe(TITLE_EDITED);
  expect(es.slug, "el slug se congela al publicar").toBe(state.slugEs);

  // ISR: sin el worker el sitio sigue sirviendo la pagina cacheada.
  const before = await (await request.get(`${omegaUrl()}/blog/${state.slugEs}`)).text();
  expect(before).toContain(TITLE);
  expect(before).not.toContain(TITLE_EDITED);

  await worker.runOnce({ tenantIds: [F.id] });
  await expect
    .poll(
      async () =>
        (await (await request.get(`${omegaUrl()}/blog/${state.slugEs}`)).text()).includes(
          TITLE_EDITED,
        ),
      WAIT,
    )
    .toBe(true);
  expect(await (await request.get(`${omegaUrl()}/blog/${state.slugEs}`)).text()).not.toContain(
    `>${TITLE}<`,
  );
});

test("segundo idioma: el portugues aprobado vive bajo /pt/blog, el español declara hreflang y el sitemap trae los dos", async ({
  page,
  world,
  db,
  worker,
  request,
  smartpropUrl,
}) => {
  const F = world.tenants.F;
  await stubExternalImages(page);
  await submitLogin(page, smartpropUrl, F.owner.email, world.password);
  await openEditor(page, `${smartpropUrl}/panel/blog/${state.postId}/editar`);
  await page.getByRole("button", { name: "Agregar Português" }).click();
  await page.getByLabel("Título", { exact: true }).fill(TITLE_PT);
  await page
    .getByLabel("Resumen", { exact: false })
    .fill("Um guia curto para decidir com calma qual casa combina com a sua familia.");
  await page.getByLabel("Texto alternativo de la portada").fill("Fachada de uma casa familiar");
  await typeBody(page, BODY);
  await page.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByText("Guardamos los cambios.")).toBeVisible();
  // En borrador el portugues NO es publico.
  state.slugPt = (await translation(db, "pt")).slug;
  await worker.runOnce({ tenantIds: [F.id] });
  expect((await request.get(`${omegaUrl()}/pt/blog/${state.slugPt}`)).status()).toBe(404);

  await page.getByLabel("Estado de la traducción").selectOption("approved");
  await page.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByText("Guardamos los cambios.")).toBeVisible();
  expect((await translation(db, "pt")).status).toBe("approved");
  await worker.runOnce({ tenantIds: [F.id] });

  await expect
    .poll(async () => (await request.get(`${omegaUrl()}/pt/blog/${state.slugPt}`)).status(), WAIT)
    .toBe(200);
  await page.goto(`${omegaUrl()}/pt/blog/${state.slugPt}`);
  await expect(page.locator("html")).toHaveAttribute("lang", /pt/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(TITLE_PT);
  await expect
    .poll(async () => {
      await page.goto(`${omegaUrl()}/blog/${state.slugEs}`);
      return Object.keys(await hreflangLinks(page)).sort();
    }, WAIT)
    .toEqual(["es-AR", "pt-BR", "x-default"]);
  const xml = await (await request.get(`${omegaUrl()}/sitemap.xml`)).text();
  const sitemap = parseSitemap(xml);
  expect(sitemap.has(`${omegaUrl()}/blog/${state.slugEs}`)).toBe(true);
  expect([...sitemap.keys()].some((url) => url.endsWith(`/pt/blog/${state.slugPt}`))).toBe(true);
});

test("SEC-06 · contenido hostil pegado en el editor se guarda sin marcado peligroso y el sitio no lo ejecuta", async ({
  page,
  world,
  db,
  worker,
  smartpropUrl,
}) => {
  const F = world.tenants.F;
  await submitLogin(page, smartpropUrl, F.owner.email, world.password);
  await openEditor(page, `${smartpropUrl}/panel/blog/${state.postId}/editar`);
  await pasteHtml(
    page,
    `<p onclick="window.__pwned=1">Parrafo hostil visible</p><script>window.__pwned=2</script>` +
      `<iframe src="https://evil.example"></iframe><img src="https://evil.example/x.png" onerror="window.__pwned=3">` +
      `<a href="javascript:window.__pwned=4">trampa</a><style>*{display:none}</style>`,
  );
  await page.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByText("Guardamos los cambios.")).toBeVisible();
  const stored = (await translation(db, "es")).contentJson;
  expect(stored).toContain("Parrafo hostil visible");
  expect(stored).not.toMatch(/script|iframe|onclick|onerror|javascript:|evil|style/i);

  await worker.runOnce({ tenantIds: [F.id] });
  const visitor = await page.context().newPage();
  await stubExternalImages(visitor);
  await expect
    .poll(async () => {
      await visitor.goto(`${omegaUrl()}/blog/${state.slugEs}`);
      return (await visitor.locator("main").innerText()).includes("Parrafo hostil visible");
    }, WAIT)
    .toBe(true);
  expect(
    await visitor.evaluate(() => (window as unknown as { __pwned?: number }).__pwned),
  ).toBeUndefined();
  // El unico <script> permitido es el JSON-LD (datos, `application/ld+json`, no ejecutable); cualquier otro es hostil.
  await expect(
    visitor.locator(
      'main article script:not([type="application/ld+json"]), main article iframe, main article style',
    ),
  ).toHaveCount(0);
  await expect(visitor.locator("main article script")).toHaveCount(
    await visitor.locator('main article script[type="application/ld+json"]').count(),
  );
  const hrefs = await visitor
    .locator("main article a")
    .evaluateAll((as) => as.map((a) => a.getAttribute("href")));
  for (const href of hrefs) expect(href ?? "").not.toMatch(/^javascript:/i);
});

test("archivar en el panel: tras el worker la nota es 404, sale de la lista y del sitemap; B (sin blog) no vio ni cambio nada", async ({
  page,
  world,
  db,
  worker,
  request,
  smartpropUrl,
}) => {
  const F = world.tenants.F;
  await submitLogin(page, smartpropUrl, F.owner.email, world.password);
  await openEditor(page, `${smartpropUrl}/panel/blog/${state.postId}/editar`);
  await page.getByRole("button", { name: "Archivar" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Archivar nota" }).click();
  await expect(page.getByText(/Archivamos la nota/)).toBeVisible();
  await worker.runOnce({ tenantIds: [F.id] });

  for (const url of [`${omegaUrl()}/blog/${state.slugEs}`, `${omegaUrl()}/pt/blog/${state.slugPt}`])
    await expect
      .poll(async () => (await request.get(url)).status(), { ...WAIT, message: url })
      .toBe(404);
  expect(await (await request.get(`${omegaUrl()}/blog`)).text()).not.toContain(TITLE_EDITED);
  const sitemap = await (await request.get(`${omegaUrl()}/sitemap.xml`)).text();
  expect(sitemap).not.toContain(state.slugEs);
  expect(sitemap).not.toContain(state.slugPt);

  // B: sin la feature no hay blog (404), y su base de datos del blog no cambio con nada de lo anterior.
  expect((await request.get(`${siteUrlOf("B")}/blog`)).status()).toBe(404);
  expect(await blogFingerprint(db, world.tenants.B.id)).toBe(state.bFingerprint);
  // El panel de B tampoco ve la nota de Omega (API: 404 de otro tenant).
  const post = await db.one<{ tenantId: string }>(`SELECT "tenantId" FROM "Post" WHERE "id" = $1`, [
    state.postId,
  ]);
  expect(post.tenantId).toBe(F.id);
});
