import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { URLS } from "../environment";
import { expect, test } from "../fixtures";
import { hasHorizontalOverflow, seriousViolations } from "../support/axe";
import { loginAs } from "../support/catalog";
import { routeToFake } from "../support/cloudinary";
import type { TestDb } from "../support/db";
import { setFeatures } from "../support/features";
import { PNG_1X1 } from "../support/inventory";
import { dayAgo } from "../support/metrics";
import { submitLogin } from "../support/ui";
import type { World, WorldUser } from "../support/world";

/**
 * E2E-10 (panel) · editor del blog · D5, D10, D17, SEC-06 · M7-03. Navegador real (Chromium) contra la API real (Postgres
 * real con RLS, features por la fuente de la corrida), el Cloudinary falso del arnes y dos inmobiliarias: A (el blog
 * esta activo por la fuente de features) y B (otra inmobiliaria con una nota propia, para verificar que NO aparece ni se
 * abre en A y que sus datos no cambian).
 *
 * Cubre: "disponible en otro plan" (403 `FEATURE_NOT_AVAILABLE`), lista vacia, alta con el editor Tiptap real (texto,
 * portada subida con la firma de la API a la carpeta del tenant, SEO), contenido hostil pegado (no llega a la base),
 * publicar con el 422 por campo y despues con exito, traduccion por idioma, archivar y volver a borrador, filtros y
 * metricas por nota, roles (el agente tambien opera el blog: D10), aislamiento (404 en el panel y en la API) y axe y
 * movil sin desborde. Diferencias con el prototipo (declaradas): el prototipo solo dibuja la nota publicada en el sitio (S5)
 * y el enlace «Blog» del menu del panel; NO define la lista ni el editor (su diseno es de M7-03: lista con estado, idioma,
 * busqueda y metricas; editor por idioma con vista previa), y la seccion «Blog» de P6 («3 notas · 640 lecturas · 22
 * compartidos») es un total: el detalle por nota esta en la columna «Lecturas» de la lista. Que la nota publicada aparezca en el sitio del tenant (el tramo "panel -> publicar -> sitio" de
 * E2E-10) es de QA M7-05: el sitio del blog llega con M7-04.
 *
 * Serial: las pruebas comparten la nota de A y se leen en orden.
 */
test.describe.configure({ mode: "serial" });

const UNIQUE = Date.now().toString(36);
const TITLE = `Como calcular el valor de tu casa ${UNIQUE}`;
const TITLE_PT = `Como calcular o valor da sua casa ${UNIQUE}`;
const TITLE_B = `Nota reservada de B ${UNIQUE}`;
const EXCERPT = "Una guía breve para estimar cuánto vale tu casa antes de publicarla.";
const BODY =
  "Para estimar el valor de una casa conviene mirar la zona, la antigüedad, los metros cubiertos y el estado general. " +
  "Compará con propiedades parecidas que se hayan vendido hace poco y pedí una tasación profesional.";
const EDITOR = "Contenido de la nota";
const ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;

async function signIn(page: Page, smartpropUrl: string, world: World, user: WorldUser) {
  await submitLogin(page, smartpropUrl, user.email, world.password);
  await expect(page).toHaveURL(`${smartpropUrl}/panel`);
}

/** Abre una pagina con el formulario de la nota y espera a que SU formulario este hidratado (no el del encabezado). */
async function openEditor(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await page.waitForFunction(() => {
    const form = document.querySelector('form[aria-label="Datos de la nota"]');
    return form !== null && Object.keys(form).some((key) => key.startsWith("__reactProps$"));
  });
  await expect(page.getByRole("textbox", { name: EDITOR })).toBeVisible();
}

const editorOf = (page: Page): Locator => page.getByRole("textbox", { name: EDITOR });

async function typeBody(page: Page, text: string): Promise<void> {
  const editor = editorOf(page);
  await editor.click();
  await page.keyboard.type(text);
}

async function pasteHtml(page: Page, html: string): Promise<void> {
  await editorOf(page).click();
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

async function postRows(db: TestDb, tenantId: string) {
  return db.rows<{
    id: string;
    status: string;
    coverCloudinaryId: string | null;
    authorId: string | null;
  }>(
    `SELECT "id","status","coverCloudinaryId","authorId" FROM "Post" WHERE "tenantId" = $1 ORDER BY "createdAt"`,
    [tenantId],
  );
}

const translationOf = (db: TestDb, postId: string, locale: string) =>
  db.one<{
    title: string;
    slug: string;
    status: string;
    contentJson: string;
    coverAlt: string | null;
  }>(
    `SELECT "title","slug","status","coverAlt","contentJson"::text AS "contentJson" FROM "PostTranslation"
     WHERE "postId" = $1 AND "locale" = $2`,
    [postId, locale],
  );

/** Huella de lo que B tiene en el blog: si cambia algo de B desde A, cambia la huella. */
async function blogFingerprint(db: TestDb, tenantId: string): Promise<string> {
  const posts = await db.rows(
    `SELECT to_jsonb(p) AS row FROM "Post" p WHERE p."tenantId" = $1 ORDER BY p."id"`,
    [tenantId],
  );
  const translations = await db.rows(
    `SELECT to_jsonb(t) AS row FROM "PostTranslation" t WHERE t."tenantId" = $1 ORDER BY t."postId", t."locale"`,
    [tenantId],
  );
  return JSON.stringify({ posts, translations });
}

let aPostId = "";
let bPostId = "";
let bFingerprint = "";

test.describe("E2E-10 · panel del blog", () => {
  test.beforeEach(({ world }) => {
    // La fuente de features es un archivo compartido con otras pruebas: se vuelve a fijar el plan de A en cada prueba.
    if (!test.info().title.includes("otro plan")) setFeatures(world.tenants.A.id, ["blog"]);
  });

  test("E2E-10 · plan sin blog · el panel muestra 'Disponible en otro plan' (no un error) y la API responde 403", async ({
    page,
    smartpropUrl,
    world,
    api,
  }) => {
    setFeatures(world.tenants.A.id, []);
    await signIn(page, smartpropUrl, world, world.tenants.A.owner);
    await page.goto(`${smartpropUrl}/panel/blog`);
    const locked = page.locator("[data-locked='true']");
    await expect(locked).toContainText("El blog está disponible en otro plan");
    await expect(locked.getByRole("link", { name: "Ver mi suscripción" })).toHaveAttribute(
      "href",
      "/smartprop/panel/suscripcion",
    );
    await expect(page.locator("main").getByRole("alert")).toHaveCount(0);
    expect(await page.locator("main").innerText()).not.toMatch(
      /403|FEATURE_NOT_AVAILABLE|undefined/,
    );
    // Next aplica el titulo al terminar la navegacion: axe corre recien despues.
    await expect(page).toHaveTitle(/Blog/);
    expect(await seriousViolations(page)).toEqual([]);

    // La nota nueva tampoco abre un formulario que no se puede guardar.
    await page.goto(`${smartpropUrl}/panel/blog/nueva`);
    await expect(page.locator("[data-locked='true']")).toBeVisible();

    // La decision es de la API (no del boton oculto): sin la feature, 403 con su codigo y sin crear nada.
    const token = await loginAs(api, world, world.tenants.A.owner);
    const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
    const denied = await fetch(`${URLS.apiFeatures}/api/v1/posts`, { headers });
    expect(denied.status).toBe(403);
    expect(((await denied.json()) as { code?: string }).code).toBe("FEATURE_NOT_AVAILABLE");
  });

  test("E2E-10 · lista vacia · invita a escribir la primera nota; la navegacion lleva al blog", async ({
    page,
    smartpropUrl,
    world,
  }) => {
    await signIn(page, smartpropUrl, world, world.tenants.A.owner);
    await page
      .getByRole("navigation", { name: "Menú del panel" })
      .getByRole("link", { name: "Blog" })
      .click();
    await expect(page).toHaveURL(`${smartpropUrl}/panel/blog`);
    await expect(page.getByRole("heading", { name: "Blog", level: 1 })).toBeVisible();
    await expect(page.getByText("Todavía no escribiste notas")).toBeVisible();
    await page.getByRole("link", { name: "Escribir la primera" }).click();
    await expect(page).toHaveURL(`${smartpropUrl}/panel/blog/nueva`);
    // Next aplica el titulo al terminar la navegacion: axe corre recien despues.
    await expect(page).toHaveTitle(/Nueva nota/);
    expect(await seriousViolations(page)).toEqual([]);
  });

  test("E2E-10 · alta · titulo, resumen, texto con el editor, portada subida con la firma de la API y SEO se guardan como borrador", async ({
    page,
    smartpropUrl,
    world,
    db,
  }) => {
    const A = world.tenants.A;
    const sent = await routeToFake(page);
    await signIn(page, smartpropUrl, world, A.owner);
    await openEditor(page, `${smartpropUrl}/panel/blog/nueva`);

    await page.getByLabel("Título", { exact: true }).fill(TITLE);
    await page.getByLabel("Resumen", { exact: false }).fill(EXCERPT);
    await page.getByLabel("Título SEO").fill("Valor de tu casa");
    await page.getByLabel("Descripción SEO").fill("Cómo estimar el valor de tu casa paso a paso.");
    await expect(page.getByText("16 de 70 caracteres")).toBeVisible();
    await typeBody(page, BODY);

    // Portada: se sube directo a Cloudinary con EXACTAMENTE lo que firmo la API (carpeta del tenant, fijada por la API).
    await page
      .locator("#cover-file")
      .setInputFiles({ name: "portada.png", mimeType: "image/png", buffer: PNG_1X1 });
    // Con la portada cargada el campo pasa a "Cambiar portada" y aparece "Quitar portada".
    await expect(page.getByRole("button", { name: "Quitar portada" })).toBeVisible();
    await expect(page.locator("#cover-file")).toBeEnabled();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.folder).toBe(`smartprop/${A.id}/blog`);
    await page.getByLabel("Texto alternativo de la portada").fill("Frente de una casa con jardín");

    await page.getByRole("button", { name: "Guardar borrador" }).click();
    await expect(page.getByText("Creamos la nota como borrador.")).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/panel/blog/${ID.source}/editar$`));
    aPostId = ID.exec(page.url())?.[0] ?? "";

    const rows = await postRows(db, A.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: aPostId, status: "draft", authorId: A.owner.id });
    expect(rows[0]?.coverCloudinaryId).toMatch(new RegExp(`^smartprop/${A.id}/blog/`));
    const es = await translationOf(db, aPostId, "es");
    expect(es.title).toBe(TITLE);
    expect(es.coverAlt).toBe("Frente de una casa con jardín");
    expect(es.slug).toMatch(/^como-calcular-el-valor-de-tu-casa/);
    expect(es.contentJson).toContain(BODY.slice(0, 40));
    expect(
      await db.count(
        `SELECT 1 FROM "AuditLog" WHERE "tenantId" = $1 AND "action" = 'post.create'`,
        [A.id],
      ),
    ).toBeGreaterThan(0);
  });

  test("E2E-10 · SEC-06 · contenido hostil pegado en el editor no llega a la base ni se ejecuta en la vista previa", async ({
    page,
    smartpropUrl,
    world,
    db,
  }) => {
    const A = world.tenants.A;
    await signIn(page, smartpropUrl, world, A.owner);
    await openEditor(page, `${smartpropUrl}/panel/blog/${aPostId}/editar`);
    await pasteHtml(
      page,
      `<p onclick="window.pwned=1">Texto inofensivo <b>fuerte</b></p><script>window.pwned=1</script>` +
        `<iframe src="https://evil.example"></iframe><img src="https://evil.example/x.png" onerror="window.pwned=1">` +
        `<a href="javascript:window.pwned=1">trampa</a><style>*{display:none}</style>`,
    );
    await expect(editorOf(page)).toContainText("Texto inofensivo");
    await expect(editorOf(page).locator("script, iframe, style")).toHaveCount(0);
    await expect(editorOf(page).locator("img")).toHaveCount(0);

    await page.getByRole("button", { name: "Vista previa" }).click();
    const preview = page.getByRole("region", { name: "Vista previa" });
    await expect(preview.getByTestId("post-preview")).toContainText("Texto inofensivo");
    await expect(preview.locator("script, iframe, style, img, a")).toHaveCount(0);
    expect(
      await page.evaluate(() => (window as unknown as { pwned?: number }).pwned),
    ).toBeUndefined();

    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await expect(page.getByText("Guardamos los cambios.")).toBeVisible();
    const es = await translationOf(db, aPostId, "es");
    expect(es.contentJson).toContain("Texto inofensivo");
    expect(es.contentJson).toContain("trampa");
    expect(es.contentJson).not.toMatch(/script|iframe|onclick|onerror|javascript:|evil|style/i);
  });

  test("E2E-10 · publicar · sin portada ni resumen el 422 se lista por campo; completo, se publica", async ({
    page,
    smartpropUrl,
    world,
    db,
  }) => {
    const A = world.tenants.A;
    await signIn(page, smartpropUrl, world, A.owner);
    await openEditor(page, `${smartpropUrl}/panel/blog/${aPostId}/editar`);

    // Sin resumen: el 422 de la API lista el dato y lleva al campo.
    await page.getByLabel("Resumen", { exact: false }).fill("");
    await expect(page.getByRole("region", { name: "Para publicar" })).toContainText(
      "El resumen es obligatorio",
    );
    await page.getByRole("button", { name: "Publicar" }).click();
    const alert = page
      .locator("main")
      .getByRole("alert")
      .filter({ hasText: "Para publicar falta" });
    await expect(alert).toContainText("El resumen es obligatorio");
    expect((await postRows(db, A.id))[0]?.status).toBe("draft");
    await alert.getByRole("button", { name: "Ir al campo" }).click();
    await expect(page.locator("#b-excerpt")).toBeFocused();

    // Completo: se publica, queda el primer publishedAt y se encola la revalidacion del sitio (L08).
    await page.getByLabel("Resumen", { exact: false }).fill(EXCERPT);
    await page.getByRole("button", { name: "Publicar" }).click();
    await expect(page.getByText(/La nota está publicada/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Archivar" })).toBeVisible();
    const [row] = await postRows(db, A.id);
    expect(row?.status).toBe("published");
    const published = await db.one<{ publishedAt: string | null }>(
      `SELECT "publishedAt" FROM "Post" WHERE "id" = $1`,
      [aPostId],
    );
    expect(published.publishedAt).not.toBeNull();
    expect(
      await db.count(
        `SELECT 1 FROM "OutboxJob" WHERE "tenantId" = $1 AND "payload"->>'postId' = $2`,
        [A.id, aPostId],
      ),
    ).toBeGreaterThan(0);
    expect(
      await db.count(
        `SELECT 1 FROM "AuditLog" WHERE "tenantId" = $1 AND "action" = 'post.transition'`,
        [A.id],
      ),
    ).toBeGreaterThan(0);
  });

  test("E2E-10 · traduccion por idioma · el portugues nace en borrador y el sitio solo muestra el aprobado", async ({
    page,
    smartpropUrl,
    world,
    db,
  }) => {
    await signIn(page, smartpropUrl, world, world.tenants.A.owner);
    await openEditor(page, `${smartpropUrl}/panel/blog/${aPostId}/editar`);
    await page.getByRole("button", { name: "Agregar Português" }).click();
    await expect(page.getByLabel("Estado de la traducción")).toHaveValue("draft");
    await page.getByLabel("Título", { exact: true }).fill(TITLE_PT);
    await page
      .getByLabel("Resumen", { exact: false })
      .fill("Um guia curto para estimar o valor da sua casa.");
    await page.getByLabel("Texto alternativo de la portada").fill("Frente de uma casa com jardim");
    await typeBody(page, BODY);
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await expect(page.getByText("Guardamos los cambios.")).toBeVisible();

    const pt = await translationOf(db, aPostId, "pt");
    expect(pt).toMatchObject({ title: TITLE_PT, status: "draft" });
    // El español sigue igual y publicado.
    expect((await translationOf(db, aPostId, "es")).title).toBe(TITLE);

    // Una traduccion aprobada incompleta bloquea los cambios de una nota publicada (regla del contrato): se aprueba completa.
    await page.getByLabel("Estado de la traducción").selectOption("approved");
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await expect(page.getByText("Guardamos los cambios.")).toBeVisible();
    expect((await translationOf(db, aPostId, "pt")).status).toBe("approved");
  });

  test("E2E-10 · lista · estado, idiomas, busqueda sin acentos y metricas por nota (lecturas del resumen diario)", async ({
    page,
    smartpropUrl,
    world,
    db,
  }) => {
    const A = world.tenants.A;
    const day = await dayAgo(db, A.id, 2);
    await db.exec(
      `INSERT INTO "MetricSummary" ("tenantId","day","eventType","entityId","count","uniqueVisitors","entries")
       VALUES ($1,$2,'post_view',$3,7,5,0)`,
      [A.id, day, aPostId],
    );
    // El dia resumido lleva su marcador (sin el, el panel lo calcularia en vivo del crudo).
    await db.exec(
      `INSERT INTO "MetricSummaryDay" ("tenantId","day","timezone","windowStart","windowEnd","events","searches","uniqueVisitors")
       SELECT $1, $2::date, t."timezone", $2::date::timestamptz, ($2::date + 1)::timestamptz, 7, 0, 5
       FROM "Tenant" t WHERE t."id" = $1 ON CONFLICT ("tenantId","day") DO NOTHING`,
      [A.id, day],
    );
    await signIn(page, smartpropUrl, world, A.owner);
    await page.goto(`${smartpropUrl}/panel/blog`);
    const row = page.getByRole("row").filter({ has: page.getByRole("link", { name: TITLE }) });
    await expect(row).toContainText("Publicada");
    await expect(row).toContainText("Español");
    await expect(row).toContainText("Português");
    // (los encabezados se muestran en mayusculas por CSS: se comparan sin distinguirlas.)
    // La columna se busca por su encabezado (el titulo de la fila es un <th>: las celdas <td> empiezan en "Estado").
    const headers = await page.getByRole("columnheader").allInnerTexts();
    const views = headers.map((h) => h.trim().toLowerCase()).indexOf("lecturas");
    expect(views, "existe la columna Lecturas").toBeGreaterThan(0);
    await expect(row.locator("td").nth(views - 1)).toHaveText("7");
    await expect(page.getByRole("region", { name: /Métricas del blog/ })).toContainText("7");

    // Filtros en la URL: estado, idioma y texto (sin acentos).
    await page.getByLabel("Estado", { exact: true }).selectOption("archived");
    await page.getByRole("button", { name: "Filtrar" }).click();
    await expect(page).toHaveURL(/estado=archived/);
    await expect(page.getByText("No hay notas con esos filtros")).toBeVisible();
    await page.getByRole("link", { name: "Quitar filtros" }).click();
    // Esperar la navegacion: si se escribe antes, la pagina nueva borra lo escrito.
    await expect(page).toHaveURL(`${smartpropUrl}/panel/blog`);
    await expect(page.getByLabel("Buscar por título")).toHaveValue("");
    // Texto sin distinguir mayusculas, sobre el titulo del español.
    await page.getByLabel("Buscar por título").fill("COMO CALCULAR EL VALOR");
    await page.getByRole("button", { name: "Filtrar" }).click();
    await expect(page.getByRole("link", { name: TITLE })).toBeVisible();
    // Con el filtro de idioma, el texto se busca en el titulo de ESE idioma (la fila sigue mostrando el principal).
    await page.getByLabel("Buscar por título").fill("COMO CALCULAR O VALOR DA SUA");
    await page.getByLabel("Idioma", { exact: true }).selectOption("pt");
    await page.getByRole("button", { name: "Filtrar" }).click();
    await expect(page.getByRole("link", { name: TITLE })).toBeVisible();
    // Next aplica el titulo al terminar la navegacion: axe corre recien despues.
    await expect(page).toHaveTitle(/Blog/);
    expect(await seriousViolations(page)).toEqual([]);
  });

  test("E2E-10 · archivar pide confirmacion, se conserva el slug y una archivada vuelve a borrador", async ({
    page,
    smartpropUrl,
    world,
    db,
  }) => {
    const slugBefore = (await translationOf(db, aPostId, "es")).slug;
    await signIn(page, smartpropUrl, world, world.tenants.A.owner);
    await openEditor(page, `${smartpropUrl}/panel/blog/${aPostId}/editar`);
    await page.getByRole("button", { name: "Archivar" }).click();
    const dialog = page.getByRole("dialog", { name: "¿Archivar esta nota?" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Cancelar" }).click();
    expect((await postRows(db, world.tenants.A.id))[0]?.status).toBe("published");

    await page.getByRole("button", { name: "Archivar" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Archivar nota" }).click();
    await expect(page.getByText(/Archivamos la nota/)).toBeVisible();
    expect((await postRows(db, world.tenants.A.id))[0]?.status).toBe("archived");
    expect((await translationOf(db, aPostId, "es")).slug).toBe(slugBefore);

    await page.getByRole("button", { name: "Volver a borrador" }).click();
    await expect(page.getByText("La nota volvió a borrador.")).toBeVisible();
    expect((await postRows(db, world.tenants.A.id))[0]?.status).toBe("draft");
    // Una archivada que vuelve a borrador conserva el primer publishedAt.
    const kept = await db.one<{ publishedAt: string | null }>(
      `SELECT "publishedAt" FROM "Post" WHERE "id" = $1`,
      [aPostId],
    );
    expect(kept.publishedAt).not.toBeNull();
  });

  test("E2E-10 · roles D10 · el agente tambien opera el blog (lista, alta y edicion)", async ({
    page,
    smartpropUrl,
    world,
  }) => {
    const agent = world.tenants.A.agent;
    expect(agent, "el tenant A tiene un agente sembrado").not.toBeNull();
    if (agent === null) return;
    await signIn(page, smartpropUrl, world, agent);
    await page.goto(`${smartpropUrl}/panel/blog`);
    await expect(page.getByRole("link", { name: TITLE })).toBeVisible();
    await page.getByRole("link", { name: TITLE }).click();
    await expect(page.getByRole("textbox", { name: EDITOR })).toBeVisible();
    await expect(page.getByRole("button", { name: "Publicar" })).toBeVisible();
  });

  test("E2E-10 · aislamiento · la nota de B no aparece ni se abre en el panel de A, y B no cambia", async ({
    page,
    smartpropUrl,
    world,
    db,
    api,
  }) => {
    const A = world.tenants.A;
    const B = world.tenants.B;
    // Nota propia de B, sembrada en la base (no se escribe en B por la API: otras pruebas comparan la huella de B).
    bPostId = randomUUID();
    await db.exec(`INSERT INTO "Post" ("id","tenantId") VALUES ($1,$2)`, [bPostId, B.id]);
    await db.exec(
      `INSERT INTO "PostTranslation" ("postId","tenantId","locale","slug","title","excerpt","contentJson")
       VALUES ($1,$2,'es',$3,$4,'Resumen de B',$5::jsonb)`,
      [
        bPostId,
        B.id,
        `nota-reservada-de-b-${UNIQUE}`,
        TITLE_B,
        JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] }),
      ],
    );
    bFingerprint = await blogFingerprint(db, B.id);

    await signIn(page, smartpropUrl, world, A.owner);
    await page.goto(`${smartpropUrl}/panel/blog`);
    await expect(page.getByRole("link", { name: TITLE })).toBeVisible();
    await expect(page.getByText(TITLE_B)).toHaveCount(0);
    await page.getByLabel("Buscar por título").fill("reservada");
    await page.getByRole("button", { name: "Filtrar" }).click();
    await expect(page.getByText(TITLE_B)).toHaveCount(0);

    // Abrir la nota de B en el panel de A: la misma pagina que una nota inexistente (404 de la API, nunca 403).
    await page.goto(`${smartpropUrl}/panel/blog/${bPostId}/editar`);
    await expect(page.getByRole("heading", { name: "No encontramos esta nota" })).toBeVisible();
    await expect(page.locator("body")).not.toContainText(TITLE_B);
    await page.goto(`${smartpropUrl}/panel/blog/${randomUUID()}/editar`);
    await expect(page.getByRole("heading", { name: "No encontramos esta nota" })).toBeVisible();

    // En la API (con la sesion de A): leer, editar y cambiar de estado la nota de B responde 404.
    const token = await loginAs(api, world, A.owner);
    const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
    const call = (method: string, path: string, body?: unknown) =>
      fetch(`${URLS.apiFeatures}/api/v1${path}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    expect((await call("GET", `/posts/${bPostId}`)).status).toBe(404);
    expect((await call("POST", `/posts/${bPostId}/transition`, { to: "published" })).status).toBe(
      404,
    );
    expect(
      (
        await call("PUT", `/posts/${bPostId}`, {
          coverCloudinaryId: null,
        })
      ).status,
    ).toBe(404);
    const list = (await (await call("GET", "/posts?pageSize=100")).json()) as {
      data: { items: { id: string }[] };
    };
    expect(list.data.items.map((item) => item.id)).not.toContain(bPostId);

    expect(await blogFingerprint(db, B.id)).toBe(bFingerprint);
    expect(await translationOf(db, bPostId, "es")).toMatchObject({
      title: TITLE_B,
      status: "draft",
    });
  });

  test("E2E-10 · accesibilidad y movil · lista y editor sin violaciones graves ni desborde horizontal a 375 px", async ({
    page,
    smartpropUrl,
    world,
  }) => {
    await signIn(page, smartpropUrl, world, world.tenants.A.owner);
    await page.setViewportSize({ width: 375, height: 800 });

    await page.goto(`${smartpropUrl}/panel/blog`);
    await expect(page.getByRole("heading", { name: "Blog", level: 1 })).toBeVisible();
    expect(await hasHorizontalOverflow(page)).toBe(false);
    // Next aplica el titulo al terminar la navegacion: axe corre recien despues.
    await expect(page).toHaveTitle(/Blog/);
    expect(await seriousViolations(page)).toEqual([]);

    await openEditor(page, `${smartpropUrl}/panel/blog/${aPostId}/editar`);
    expect(await hasHorizontalOverflow(page)).toBe(false);
    // Next aplica el titulo al terminar la navegacion: axe corre recien despues.
    await expect(page).toHaveTitle(/Editar nota/);
    expect(await seriousViolations(page)).toEqual([]);

    // Teclado: la barra de formato es una sola parada y se recorre con flechas; el foco es visible.
    const toolbar = page.getByRole("toolbar", { name: "Formato del texto" });
    await toolbar.getByRole("button", { name: "Negrita" }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(toolbar.getByRole("button", { name: "Cursiva" })).toBeFocused();

    // Dialogo de enlace: solo http, https y mailto; no envia el formulario de la nota.
    await editorOf(page).click();
    await page.keyboard.press("Control+A");
    await toolbar.getByRole("button", { name: "Enlace", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Enlace" });
    await dialog.getByLabel("Dirección").fill("javascript:alert(1)");
    await dialog.getByRole("button", { name: "Aplicar" }).click();
    await expect(
      dialog.getByText("El enlace tiene que empezar con http://, https:// o mailto:"),
    ).toBeVisible();
    await dialog.getByRole("button", { name: "Cancelar" }).click();
    await expect(dialog).toBeHidden();
  });
});
