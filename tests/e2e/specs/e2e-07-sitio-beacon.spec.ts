import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";
import type { TestDb } from "../support/db";
import { omegaDetailUrl, omegaUrl, seedOmegaListing, uniqueOmegaTitle } from "../support/omega";
import { stubExternalImages, siteUrlOf } from "../support/site";

/**
 * E2E-07 (parte del sitio, M6-04) · L05 · beacon de metricas y proxy `/api/e`, con el sitio REAL de Omega (F, modo
 * PRODUCCION), el de A (fuera de produccion), la API real y Postgres. Lo que se mira: el evento llega a `MetricEvent` del
 * tenant correcto, con la atribucion de la pagina de entrada; el navegador no guarda nada (sin cookies ni storage); un
 * navegador no puede declarar su user-agent ni su IP; fuera de produccion se descarta; y un fallo del beacon no rompe la
 * pagina. La ingesta de la API (bots, spam, exceso, duplicados) ya tiene su propia prueba de integracion (M6-02).
 *
 * Cada prueba mira SUS filas: la IP del visitante es unica por prueba (`clientIp`, que el sitio toma de `x-real-ip`) y las
 * campanas y los montos de los filtros llevan un valor aleatorio.
 */
const WAIT = { timeout: 30_000 } as const;
const unique = (label: string) => `${label}-${randomUUID().slice(0, 8)}`;

interface EventRow {
  eventType: string;
  pageType: string | null;
  section: string | null;
  listingId: string | null;
  channel: string | null;
  platform: string | null;
  campaign: string | null;
  locale: string;
  country: string | null;
  visitorDayHash: string;
}

const eventsOf = (db: TestDb, tenantId: string, where: string, params: unknown[]) =>
  db.rows<EventRow>(
    `SELECT "eventType", "pageType", "section", "listingId", "channel", "platform", "campaign",
            "locale", "country", "visitorDayHash"
       FROM "MetricEvent" WHERE "tenantId" = $1 AND ${where} ORDER BY "occurredAt"`,
    [tenantId, ...params],
  );

const eventCount = (db: TestDb, tenantId: string): Promise<number> =>
  db.count(`SELECT 1 FROM "MetricEvent" WHERE "tenantId" = $1`, [tenantId]);

/** El navegador de la prueba manda su IP como la mandaria la plataforma (el sitio la toma de `x-real-ip`). */
async function asVisitor(page: Page, ip: string): Promise<void> {
  await page.context().setExtraHTTPHeaders({ "x-real-ip": ip });
}

async function rejectCookies(page: Page): Promise<void> {
  await page
    .getByRole("region", { name: "Cookies" })
    .getByRole("button", { name: "Rechazar" })
    .click();
}

const storageOf = (page: Page) =>
  page.evaluate(async () => ({
    local: window.localStorage.length,
    session: window.sessionStorage.length,
    indexedDb: (await indexedDB.databases?.())?.length ?? 0,
  }));

test.describe("E2E-07 · L05 · el beacon del sitio (produccion)", () => {
  test.describe.configure({ timeout: 90_000 });
  test("entrada con UTM: page_view y section_view de F con canal, plataforma y campana; sin cookies ni storage; A y B no cambian", async ({
    world,
    db,
    page,
    context,
    clientIp,
  }) => {
    const campaign = unique("e2e-loteo");
    const aBefore = await eventCount(db, world.tenants.A.id);
    const bBefore = await eventCount(db, world.tenants.B.id);
    await asVisitor(page, clientIp);
    await stubExternalImages(page);

    await page.goto(
      `${omegaUrl()}/?utm_source=instagram&utm_medium=social&utm_campaign=${campaign}`,
    );
    await rejectCookies(page);
    // Bajar hasta el final: todos los bloques entran en pantalla.
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));

    let rows: EventRow[] = [];
    await expect
      .poll(async () => {
        rows = await eventsOf(db, world.tenants.F.id, `"campaign" = $2`, [campaign]);
        return rows.length;
      }, WAIT)
      .toBeGreaterThan(0);
    // D34: las secciones de la visita tambien llevan la atribucion de la entrada, asi que la entrada es el page_view.
    const entry = rows.find((row) => row.eventType === "page_view")!;
    expect(entry).toBeDefined();
    expect(entry).toMatchObject({
      eventType: "page_view",
      pageType: "home",
      locale: "es",
      channel: "organic_social",
      platform: "instagram",
      campaign,
      country: null,
    });
    expect(entry.visitorDayHash).toMatch(/^[0-9a-f]{64}$/);

    // El resto de la visita comparte el hash del visitante, tiene UN solo page_view de entrada y sus eventos posteriores
    // (section_view) llevan la atribucion de la entrada (D34: las vistas se atribuyen a la campana de la visita).
    await expect
      .poll(async () => {
        const all = await eventsOf(db, world.tenants.F.id, `"visitorDayHash" = $2`, [
          entry.visitorDayHash,
        ]);
        return all.filter((e) => e.eventType === "section_view").length;
      }, WAIT)
      .toBeGreaterThan(0);
    const visit = await eventsOf(db, world.tenants.F.id, `"visitorDayHash" = $2`, [
      entry.visitorDayHash,
    ]);
    expect(visit.filter((e) => e.eventType === "page_view")).toHaveLength(1);
    const sections = visit.filter((e) => e.eventType === "section_view");
    expect(new Set(sections.map((s) => s.section)).size, "una vez por bloque").toBe(
      sections.length,
    );
    for (const section of sections) expect(section.campaign).toBe(campaign);

    // Privacidad (RT-07): la analitica propia no usa cookies ni storage.
    expect(await storageOf(page)).toEqual({ local: 0, session: 0, indexedDb: 0 });
    const cookies = (await context.cookies()).map((c) => c.name);
    expect(cookies.filter((name) => name !== "sp_consent")).toEqual([]);

    expect(await eventCount(db, world.tenants.A.id), "A no cambio").toBe(aBefore);
    expect(await eventCount(db, world.tenants.B.id), "B no cambio").toBe(bBefore);
  });

  test("detalle: property_view con la publicacion, click en WhatsApp y lead_submit al enviar el formulario", async ({
    api,
    world,
    db,
    page,
    clientIp,
  }) => {
    const listing = await seedOmegaListing(
      { api, world, db },
      { title: uniqueOmegaTitle("Casa beacon") },
    );
    await asVisitor(page, clientIp);
    await stubExternalImages(page);
    await page.route("https://wa.me/**", (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: "<html>wa</html>" }),
    );
    await page.route(/^https:\/\/challenges\.cloudflare\.com\/turnstile\/v0\/api\.js/, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/javascript",
        body: `window.turnstile={render:function(e,o){window.__o=o;return"w"},execute:function(){setTimeout(function(){window.__o.callback("fake-turnstile-valid")},0)},reset:function(){},remove:function(){}};`,
      }),
    );

    await page.goto(omegaDetailUrl(listing, "es"));
    await rejectCookies(page);

    await expect
      .poll(
        async () =>
          (await eventsOf(db, world.tenants.F.id, `"listingId" = $2`, [listing.listingId])).map(
            (e) => e.eventType,
          ),
        WAIT,
      )
      .toEqual(expect.arrayContaining(["page_view", "property_view"]));
    const view = (
      await eventsOf(db, world.tenants.F.id, `"listingId" = $2 AND "eventType" = 'page_view'`, [
        listing.listingId,
      ])
    )[0]!;
    expect(view.pageType).toBe("property_detail");

    // Formulario: al enviar con exito se informa `lead_submit` de la publicacion.
    const form = page.locator('[data-slot="inquiry-form"]');
    await page.waitForFunction(() => {
      const f = document.querySelector('[data-slot="inquiry-form"] form');
      return f !== null && Object.keys(f).some((key) => key.startsWith("__reactProps$"));
    });
    await form.getByLabel("Nombre").fill("Persona Beacon");
    await form.getByLabel("Email").fill(`${unique("beacon")}@example.com`);
    await form.getByLabel(/Acepto que la inmobiliaria/).check();
    await form.getByRole("button", { name: "Enviar consulta" }).click();
    await expect(form.getByRole("status")).toContainText("¡Recibimos tu consulta!");

    await expect
      .poll(
        async () =>
          (
            await eventsOf(
              db,
              world.tenants.F.id,
              `"listingId" = $2 AND "eventType" = 'lead_submit'`,
              [listing.listingId],
            )
          ).length,
        WAIT,
      )
      .toBe(1);

    // Click en WhatsApp: se manda de inmediato, antes de salir de la pagina.
    await page.getByRole("link", { name: "WhatsApp" }).first().click();
    await expect
      .poll(
        async () =>
          (
            await eventsOf(
              db,
              world.tenants.F.id,
              `"listingId" = $2 AND "eventType" = 'whatsapp_click'`,
              [listing.listingId],
            )
          ).length,
        WAIT,
      )
      .toBe(1);
  });

  test("busqueda del listado: filtros como slugs y precio en unidad minima, con la cantidad de resultados (incluso 0)", async ({
    world,
    db,
    page,
    clientIp,
  }) => {
    // USD 5.000.000 a 9.000.000: por encima de cualquier publicacion sembrada (la mas cara de otros specs es de USD 145.000), asi el
    // resultado esperado es siempre 0. Con un rango que incluia USD 100.000-145.000 coincidia con una publicacion ~5 % de las veces.
    const price = 5_000_000 + Math.floor(Math.random() * 4_000_000);
    await asVisitor(page, clientIp);
    await stubExternalImages(page);
    await page.goto(`${omegaUrl()}/propiedades?operacion=venta&moneda=USD&min=${price}`);
    await rejectCookies(page);

    let row:
      { operation: string; currency: string; priceMin: string; resultCount: number } | undefined;
    await expect
      .poll(async () => {
        row = (
          await db.rows<NonNullable<typeof row>>(
            `SELECT "operation", "currency", "priceMin"::text AS "priceMin", "resultCount"
               FROM "SearchEvent" WHERE "tenantId" = $1 AND "priceMin" = $2`,
            [world.tenants.F.id, price * 100],
          )
        )[0];
        return row !== undefined;
      }, WAIT)
      .toBe(true);
    expect(row).toMatchObject({ operation: "sale", currency: "USD", resultCount: 0 });
  });

  test("el navegador no puede declarar su user-agent, su IP ni el tenant: el lote con `context` se descarta", async ({
    world,
    db,
    request,
    clientIp,
  }) => {
    const campaign = unique("e2e-ctx");
    const event = {
      type: "page_view",
      pageType: "home",
      locale: "es",
      signals: { utm: { source: "newsletter", medium: "email", campaign } },
    };
    const headers = { "x-real-ip": clientIp, "user-agent": "Mozilla/5.0 (E2E) Chrome/130" };

    // Declarando un context (user-agent de bot, pais) el lote es invalido: 204 y nada se guarda.
    const declared = await request.post(`${omegaUrl()}/api/e`, {
      headers,
      data: { events: [event], context: { userAgent: "Googlebot", country: "US" } },
    });
    expect(declared.status()).toBe(204);
    // Con un tenantId del navegador tampoco.
    const withTenant = await request.post(`${omegaUrl()}/api/e`, {
      headers,
      data: { events: [event], tenantId: world.tenants.A.id },
    });
    expect(withTenant.status()).toBe(204);

    // Control: el mismo evento bien armado SI llega, y es de F (el tenant del sitio), con el pais del request.
    const valid = await request.post(`${omegaUrl()}/api/e`, {
      headers: { ...headers, "x-vercel-ip-country": "AR" },
      data: { events: [event] },
    });
    expect(valid.status()).toBe(204);
    await expect
      .poll(
        async () => (await eventsOf(db, world.tenants.F.id, `"campaign" = $2`, [campaign])).length,
        WAIT,
      )
      .toBe(1);
    expect(await eventsOf(db, world.tenants.A.id, `"campaign" = $2`, [campaign])).toEqual([]);
    const [stored] = await eventsOf(db, world.tenants.F.id, `"campaign" = $2`, [campaign]);
    expect(stored).toMatchObject({ channel: "email", country: "AR" });
  });

  test("un bot declarado por el user-agent del request real no cuenta (la API lo descarta)", async ({
    world,
    db,
    request,
    clientIp,
  }) => {
    const campaign = unique("e2e-bot");
    const rejected = async () =>
      Number(
        (
          await db.one<{ n: string }>(
            `SELECT coalesce(sum("count"), 0)::text AS n FROM "MetricRejection"
              WHERE "tenantId" = $1 AND "reason" = 'bot_user_agent'`,
            [world.tenants.F.id],
          )
        ).n,
      );
    const before = await rejected();
    const response = await request.post(`${omegaUrl()}/api/e`, {
      headers: {
        "x-real-ip": clientIp,
        "user-agent": "Googlebot/2.1 (+http://www.google.com/bot.html)",
      },
      data: {
        events: [
          {
            type: "page_view",
            pageType: "home",
            locale: "es",
            signals: { utm: { source: "x", medium: "y", campaign } },
          },
        ],
      },
    });
    expect(response.status()).toBe(204);
    // El reenvio sigue despues de responder: la API cuenta el rechazo (`bot_user_agent`) y no guarda el evento.
    await expect.poll(rejected, WAIT).toBeGreaterThan(before);
    expect(await eventsOf(db, world.tenants.F.id, `"campaign" = $2`, [campaign])).toEqual([]);
  });

  test("un fallo del beacon no rompe la pagina: /api/e caido y la home sigue funcionando sin errores", async ({
    page,
    clientIp,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await asVisitor(page, clientIp);
    await stubExternalImages(page);
    await page.route("**/api/e", (route) => route.abort("failed"));
    await page.route("**/api/e/s", (route) => route.fulfill({ status: 500, body: "boom" }));

    await page.goto(`${omegaUrl()}/propiedades?operacion=venta&moneda=USD&min=123456`);
    await rejectCookies(page);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(6_000); // el lote sale a los 3 s: ya intento enviar
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(errors).toEqual([]);
  });
});

test.describe("E2E-07 · L05 · fuera de produccion se descarta", () => {
  test.describe.configure({ timeout: 60_000 });
  test("A (vista previa): la pagina no manda nada a /api/e y el endpoint responde 204 sin guardar", async ({
    world,
    db,
    page,
    request,
    clientIp,
  }) => {
    const before = await eventCount(db, world.tenants.A.id);
    const beaconRequests: string[] = [];
    page.on("request", (req) => {
      if (new URL(req.url()).pathname.startsWith("/api/e")) beaconRequests.push(req.url());
    });
    await asVisitor(page, clientIp);
    await stubExternalImages(page);
    await page.goto(`${siteUrlOf("A")}/?utm_source=instagram&utm_medium=social`);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(5_000);
    expect(beaconRequests, "fuera de produccion el navegador ni intenta").toEqual([]);

    // Aunque alguien llame al endpoint a mano: 204 y se descarta.
    const manual = await request.post(`${siteUrlOf("A")}/api/e`, {
      headers: { "x-real-ip": clientIp },
      data: {
        events: [{ type: "page_view", pageType: "home", locale: "es", signals: {} }],
      },
    });
    expect(manual.status()).toBe(204);
    await page.waitForTimeout(2_000);
    expect(await eventCount(db, world.tenants.A.id)).toBe(before);
  });
});
