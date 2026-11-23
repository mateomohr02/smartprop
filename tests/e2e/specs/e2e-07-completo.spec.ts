import { randomUUID } from "node:crypto";
import type { APIRequestContext } from "@playwright/test";
import { URLS } from "../environment";
import { expect, exclusiveWorker, test } from "../fixtures";
import { createApi } from "../support/api";
import { loginAs } from "../support/catalog";
import type { TestDb } from "../support/db";
import { setFeatures } from "../support/features";
import { omegaDetailUrl, omegaUrl, seedOmegaListing, uniqueOmegaTitle } from "../support/omega";
import { stubExternalImages } from "../support/site";
import { tenantToday } from "../support/metrics";
import { openHydrated, submitLogin } from "../support/ui";
import type { OmegaListing } from "../support/omega";

/**
 * E2E-07 COMPLETO (M6-06) · L05 + L06 + panel P1/P6 · del beacon al panel, de punta a punta, con el sitio REAL de Omega
 * (F, modo produccion), la API real, Postgres con RLS y el worker de la prueba con RELOJ INYECTADO (`worker.advance`,
 * `worker.runMetricsSummary`: el mismo cron `metrics-summary` del worker real, sin esperas fijas).
 *
 *   visitante (navegador + `/api/e`) → ingesta con sus capas anti-bots → MetricEvent crudo → [reloj: 03:00 locales del dia
 *   siguiente] → resumen nocturno idempotente (MetricSummary) → panel (API y pantallas P1 y P6) → [reloj: +31 dias] →
 *   retencion del crudo (el resumen queda) .
 *
 * Datos propios de la prueba: campanas y paises sin uso en otras pruebas (CL con 3 visitantes unicos = visible; UY con 2 =
 * oculto por RT-12) y una publicacion propia de Omega. Corre sola, al final (proyecto `completo`): el plan de features de
 * Omega y su resumen diario no los toca otra prueba mientras tanto. B no se toca nunca: sus eventos, resumenes y marcadores
 * no cambian.
 *
 * Fuera de este archivo (con su prueba propia): cortes por zona horaria y horario de verano, y la sal diaria de ayer
 * irrecuperable (`metrics-summary.int`, `metrics.time.test`, `metrics-ingest.int`: el E2E corre en un solo dia calendario).
 */
test.describe.configure({ mode: "serial", timeout: 120_000 });
exclusiveWorker();

const WAIT = { timeout: 30_000 } as const;
const FULL_PLAN = ["i18n", "metrics.segmented", "metrics.funnel", "search.unmet.full"] as const;
const MOBILE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const DESKTOP_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36";
const HOUR_MS = 3_600_000;
const unique = (label: string): string => `${label}-${randomUUID().slice(0, 8)}`;

const day = { value: "" };
const run = {
  campaign: unique("e2e07-main"),
  campaignCl: unique("e2e07-cl"),
  campaignUy: unique("e2e07-uy"),
  leadName: `Visitante E2E07 ${randomUUID().slice(0, 6)}`,
  ips: [] as string[],
  listing: undefined as OmegaListing | undefined,
  panelBefore: "",
  bSummaryBefore: "",
};

async function postEvents(
  request: APIRequestContext,
  options: {
    ip: string;
    ua?: string;
    country?: string;
    events: Record<string, unknown>[];
  },
) {
  run.ips.push(options.ip);
  return request.post(`${omegaUrl()}/api/e`, {
    headers: {
      "x-real-ip": options.ip,
      "user-agent": options.ua ?? DESKTOP_UA,
      ...(options.country ? { "x-vercel-ip-country": options.country } : {}),
    },
    data: { events: options.events },
  });
}

const entry = (campaign: string, extra: Record<string, unknown> = {}) => ({
  type: "page_view",
  pageType: "home",
  locale: "es",
  signals: { utm: { source: "instagram", medium: "social", campaign } },
  ...extra,
});

const rejected = async (db: TestDb, tenantId: string, reason: string): Promise<number> =>
  Number(
    (
      await db.one<{ n: string }>(
        `SELECT coalesce(sum("count"), 0)::text AS n FROM "MetricRejection"
          WHERE "tenantId" = $1 AND "reason" = $2`,
        [tenantId, reason],
      )
    ).n,
  );

const rawCount = (db: TestDb, tenantId: string, where = "TRUE", params: unknown[] = []) =>
  db.count(`SELECT 1 FROM "MetricEvent" WHERE "tenantId" = $1 AND ${where}`, [tenantId, ...params]);

/** Huella del resumen de un tenant (todas las tablas de resumen); con `onlyDay`, solo las filas de ese dia. */
const summaryFingerprint = async (
  db: TestDb,
  tenantId: string,
  onlyDay?: string,
): Promise<string> =>
  JSON.stringify(
    await Promise.all(
      ["MetricSummary", "MetricSummaryDay", "SearchSummary"].map((table) =>
        db.rows(
          `SELECT coalesce(jsonb_agg(to_jsonb(t) - 'id' - 'createdAt' - 'updatedAt' ORDER BY to_jsonb(t)::text), '[]'::jsonb) AS rows
             FROM "${table}" t WHERE t."tenantId" = $1 AND ($2::date IS NULL OR t."day" = $2::date)`,
          [tenantId, onlyDay ?? null],
        ),
      ),
    ),
  );

const panelGet = async (request: APIRequestContext, token: string, path: string) => {
  const response = await request.get(`${URLS.apiFeatures}/api/v1${path}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  expect(response.status(), path).toBe(200);
  return ((await response.json()) as { data: Record<string, unknown> }).data;
};

test.describe("E2E-07 · del beacon al panel (completo)", () => {
  test.beforeAll(async ({ playwright, world, db }) => {
    setFeatures(world.tenants.F.id, [...FULL_PLAN]);
    run.listing = await seedOmegaListing(
      { api: createApi(playwright), world, db },
      { title: uniqueOmegaTitle("Casa E2E-07 completo") },
    );
    day.value = await tenantToday(db, world.tenants.F.id);
    // B antes de todo: sus eventos, resumenes y marcadores no deben cambiar con nada de lo que sigue.
    run.bSummaryBefore = `${await summaryFingerprint(db, world.tenants.B.id)}|${await rawCount(db, world.tenants.B.id)}`;
  });
  test.afterAll(async ({ world }) => {
    setFeatures(world.tenants.F.id, ["i18n"]);
  });

  test("L05 · visitante real en el navegador (entrada con UTM → detalle → WhatsApp → consulta): eventos de F con la atribucion de la entrada, sin cookies ni storage, y la consulta es un lead de F", async ({
    world,
    db,
    page,
    context,
    clientIp,
  }) => {
    const F = world.tenants.F;
    const listing = run.listing!;
    run.ips.push(clientIp);
    await page.context().setExtraHTTPHeaders({ "x-real-ip": clientIp });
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

    await page.goto(
      `${omegaUrl()}/?utm_source=instagram&utm_medium=social&utm_campaign=${run.campaign}`,
    );
    await page
      .getByRole("region", { name: "Cookies" })
      .getByRole("button", { name: "Rechazar" })
      .click();
    // Una sola vista de pagina (la entrada) con la campaña. D34: los eventos posteriores de la MISMA carga (p. ej.
    // section_view de la home) llevan la atribucion de la entrada; se verifica que sean solo de la home y del mismo canal.
    const campaignPageViews = () =>
      rawCount(db, F.id, `"campaign" = $2 AND "eventType" = 'page_view'`, [run.campaign]);
    await expect.poll(campaignPageViews, WAIT).toBe(1);
    const [home] = await db.rows<{ channel: string; platform: string; pageType: string }>(
      `SELECT "channel","platform","pageType" FROM "MetricEvent"
        WHERE "tenantId" = $1 AND "campaign" = $2 AND "eventType" = 'page_view'`,
      [F.id, run.campaign],
    );
    expect(home).toEqual({ channel: "organic_social", platform: "instagram", pageType: "home" });
    const carried = await db.rows<{ eventType: string; channel: string; pageType: string }>(
      `SELECT DISTINCT "eventType","channel","pageType" FROM "MetricEvent"
        WHERE "tenantId" = $1 AND "campaign" = $2 AND "eventType" <> 'page_view'`,
      [F.id, run.campaign],
    );
    for (const row of carried) {
      expect(row, "solo eventos de la misma carga de la home heredan la entrada").toEqual({
        eventType: "section_view",
        channel: "organic_social",
        pageType: "home",
      });
    }

    // Detalle (navegacion normal, sin UTM): no repite la atribucion; property_view; WhatsApp; formulario.
    await page.goto(omegaDetailUrl(listing, "es"));
    await page.waitForFunction(() => {
      const form = document.querySelector('[data-slot="inquiry-form"] form');
      return form !== null && Object.keys(form).some((key) => key.startsWith("__reactProps$"));
    });
    const types = () =>
      db
        .rows<{ eventType: string }>(
          `SELECT "eventType" FROM "MetricEvent" WHERE "tenantId" = $1 AND "listingId" = $2`,
          [F.id, listing.listingId],
        )
        .then((rows) => rows.map((row) => row.eventType).sort());
    // La vista de la pagina se informa tras 1 s visible (L05): se espera ESA condicion antes de actuar sobre la pagina (un
    // visitante que se va antes de 1 s no cuenta, por diseno).
    await expect.poll(types, WAIT).toEqual(["page_view", "property_view"]);
    const form = page.locator('[data-slot="inquiry-form"]');
    await form.getByLabel("Nombre").fill(run.leadName);
    await form.getByLabel("Email").fill(`${unique("lead-e2e07")}@example.com`);
    await form.getByLabel(/Acepto que la inmobiliaria/).check();
    await form.getByRole("button", { name: "Enviar consulta" }).click();
    await expect(form.getByRole("status")).toContainText("¡Recibimos tu consulta!");
    await page.getByRole("link", { name: "WhatsApp" }).first().click();

    await expect
      .poll(types, WAIT)
      .toEqual(["lead_submit", "page_view", "property_view", "whatsapp_click"]);
    expect(
      await rawCount(db, F.id, `"listingId" = $2 AND "campaign" IS NOT NULL`, [listing.listingId]),
      "el detalle no repite la atribucion de la entrada",
    ).toBe(0);

    // Privacidad (RT-07): la analitica propia no usa cookies ni storage.
    const storage = await page.evaluate(async () => ({
      local: window.localStorage.length,
      session: window.sessionStorage.length,
      indexedDb: (await indexedDB.databases?.())?.length ?? 0,
    }));
    expect(storage).toEqual({ local: 0, session: 0, indexedDb: 0 });
    expect((await context.cookies()).map((c) => c.name).filter((n) => n !== "sp_consent")).toEqual(
      [],
    );
    // La consulta quedo como lead de F (y de nadie mas).
    expect(
      await db.count(
        `SELECT 1 FROM "Lead" l JOIN "Contact" c ON c."id" = l."contactId" WHERE l."tenantId" = $1 AND c."name" = $2`,
        [F.id, run.leadName],
      ),
    ).toBe(1);
    expect(
      await db.count(`SELECT 1 FROM "Contact" WHERE "tenantId" <> $1 AND "name" = $2`, [
        F.id,
        run.leadName,
      ]),
    ).toBe(0);
  });

  test("MET-06 tiempo real · un visitante entra al sitio de F y el panel suma la visita al volver el foco, SIN esperar al cron (el dia no tiene resumen todavia); B no cambia", async ({
    page,
    browser,
    world,
    db,
    smartpropUrl,
    clientIp,
  }) => {
    const F = world.tenants.F;
    run.ips.push(clientIp);
    await submitLogin(page, smartpropUrl, F.owner.email, world.password);
    await expect(page).toHaveURL(`${smartpropUrl}/panel`);
    await openHydrated(
      page,
      `${smartpropUrl}/panel/metricas?desde=${day.value}&hasta=${day.value}`,
    );
    const visits = page
      .locator("main .grid > div")
      .filter({ has: page.getByText("Visitas", { exact: true }) })
      .locator("p")
      .first();
    // Lo que dejo el visitante anterior (home + detalle) ya esta en el panel: el dia en curso no tiene resumen.
    const markers = () =>
      db.count(`SELECT 1 FROM "MetricSummaryDay" WHERE "tenantId" = $1 AND "day" = $2`, [
        F.id,
        day.value,
      ]);
    expect(await markers(), "sin marcador: el cron no resumio el dia").toBe(0);
    await expect(visits).not.toHaveText(/^(0|—)$/);
    const shown = Number((await visits.innerText()).replace(/\./g, ""));
    expect(shown).toBeGreaterThanOrEqual(2);
    // Ya no dice que el dia de hoy llega con demora.
    await expect(page.getByText(/en tiempo real, incluido el día de hoy/)).toBeVisible();
    await expect(page.getByText(/demora/)).toHaveCount(0);

    // Un visitante nuevo entra al sitio de F (otra IP, otra campana).
    const campaign = unique("e2e07-live");
    const visitorIp = `10.251.${String(1 + Math.floor(Math.random() * 250))}.${String(1 + Math.floor(Math.random() * 250))}`;
    run.ips.push(visitorIp);
    const visitorContext = await browser.newContext({
      extraHTTPHeaders: { "x-real-ip": visitorIp },
    });
    try {
      const visitor = await visitorContext.newPage();
      await stubExternalImages(visitor);
      await visitor.goto(
        `${omegaUrl()}/?utm_source=instagram&utm_medium=social&utm_campaign=${campaign}`,
      );
      await visitor
        .getByRole("region", { name: "Cookies" })
        .getByRole("button", { name: "Rechazar" })
        .click();
      // D34: la entrada es UNA vista de pagina; las secciones de la misma carga heredan la campaña.
      await expect
        .poll(
          () => rawCount(db, F.id, `"campaign" = $2 AND "eventType" = 'page_view'`, [campaign]),
          WAIT,
        )
        .toBe(1);
    } finally {
      await visitorContext.close();
    }

    // El panel (pestana abierta) pide los datos de nuevo cuando vuelve el foco: sube en 1, sin recargar ni esperar al cron.
    await expect(async () => {
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(visits).toHaveText(String(shown + 1), { timeout: 2_500 });
    }).toPass({ timeout: 30_000 });
    expect(await markers(), "el cron sigue sin resumir el dia").toBe(0);
    expect(
      `${await summaryFingerprint(db, world.tenants.B.id)}|${await rawCount(db, world.tenants.B.id)}`,
    ).toBe(run.bSummaryBefore);
  });

  test("L05 · capas de la ingesta con el sitio real: valido, bot, spam, exceso por visitante y duplicado (cada rechazo suma 1 en MetricRejection y NO deja evento); el visitante nunca declara su IP, user-agent ni tenant", async ({
    request,
    world,
    db,
    clientIp,
  }) => {
    const F = world.tenants.F;
    const ip = (n: number) => `10.77.${n}.${Math.floor(Math.random() * 250) + 1}`;
    const before = {
      bot: await rejected(db, F.id, "bot_user_agent"),
      spam: await rejected(db, F.id, "spam_referrer"),
      exceeded: await rejected(db, F.id, "visitor_rate_exceeded"),
      duplicate: await rejected(db, F.id, "duplicate"),
    };

    // Validos: V2 (misma campana que V1), 3 visitantes de Chile en celular, 2 de Uruguay (RT-12 los ocultara).
    const valid = [
      await postEvents(request, { ip: ip(1), events: [entry(run.campaign)] }),
      ...(await Promise.all(
        [1, 2, 3].map((n) =>
          postEvents(request, {
            ip: ip(10 + n),
            ua: MOBILE_UA,
            country: "CL",
            events: [entry(run.campaignCl)],
          }),
        ),
      )),
      ...(await Promise.all(
        [1, 2].map((n) =>
          postEvents(request, {
            ip: ip(20 + n),
            ua: MOBILE_UA,
            country: "UY",
            events: [entry(run.campaignUy)],
          }),
        ),
      )),
    ];
    for (const reply of valid) {
      expect(reply.status()).toBe(204);
      expect(reply.headers()["set-cookie"], "la ingesta no pone cookies").toBeUndefined();
    }
    await expect.poll(() => rawCount(db, F.id, `"campaign" = $2`, [run.campaignCl]), WAIT).toBe(3);
    await expect.poll(() => rawCount(db, F.id, `"campaign" = $2`, [run.campaignUy]), WAIT).toBe(2);
    expect(
      await rawCount(db, F.id, `"campaign" = $2 AND "eventType" = 'page_view'`, [run.campaign]),
    ).toBe(2);

    // Bot declarado por el user-agent del request real.
    const botCampaign = unique("e2e07-bot");
    await postEvents(request, {
      ip: ip(30),
      ua: "Googlebot/2.1 (+http://www.google.com/bot.html)",
      events: [entry(botCampaign)],
    });
    await expect.poll(() => rejected(db, F.id, "bot_user_agent"), WAIT).toBe(before.bot + 1);

    // Referrer de spam (lista de D3 capa 6).
    const spamCampaign = unique("e2e07-spam");
    await postEvents(request, {
      ip: ip(31),
      events: [
        {
          type: "page_view",
          pageType: "home",
          locale: "es",
          signals: {
            referrerHost: "semalt.com",
            utm: { source: "x", medium: "y", campaign: spamCampaign },
          },
        },
      ],
    });
    await expect.poll(() => rejected(db, F.id, "spam_referrer"), WAIT).toBe(before.spam + 1);

    // Duplicado: el mismo visitante, tipo y entidad dentro de la ventana de 10 s (dos eventos en el mismo lote).
    const dupCampaign = unique("e2e07-dup");
    await postEvents(request, {
      ip: ip(32),
      events: [entry(dupCampaign), entry(dupCampaign)],
    });
    await expect.poll(() => rejected(db, F.id, "duplicate"), WAIT).toBe(before.duplicate + 1);
    expect(await rawCount(db, F.id, `"campaign" = $2`, [dupCampaign]), "uno solo queda").toBe(1);

    // Exceso por visitante: el tope es de 60 eventos por minuto. Cuatro lotes de 20 desde la misma IP, CADA UNO despues de que
    // el anterior ya se guardo (el sitio responde 204 y reenvia despues: sin esperar, los lotes se procesan a la vez y el
    // tope no los ve; ver el defecto de la ingesta concurrente en la matriz). Los primeros 60 entran y los ultimos 20 no.
    const burstIp = ip(33);
    const burstIds: string[] = [];
    for (let batch = 0; batch < 4; batch++) {
      const ids = Array.from({ length: 20 }, () => randomUUID());
      const reply = await postEvents(request, {
        ip: burstIp,
        events: ids.map((listingId) => ({
          type: "property_view",
          pageType: "property_detail",
          locale: "es",
          listingId,
        })),
      });
      expect(reply.status()).toBe(204);
      burstIds.push(...ids);
      if (batch < 3) {
        await expect
          .poll(() => rawCount(db, F.id, `"listingId" = ANY($2::uuid[])`, [burstIds]), WAIT)
          .toBe(burstIds.length);
      }
    }
    await expect
      .poll(() => rejected(db, F.id, "visitor_rate_exceeded"), WAIT)
      .toBe(before.exceeded + 20);
    expect(
      await rawCount(db, F.id, `"listingId" = ANY($2::uuid[])`, [burstIds]),
      "entran 60, los 20 del exceso no",
    ).toBe(60);

    // Ni bot, ni spam: nada se guardo de esas tres campanas con rechazo (el duplicado dejo exactamente uno).
    expect(await rawCount(db, F.id, `"campaign" = ANY($2)`, [[botCampaign, spamCampaign]])).toBe(0);

    // El navegador no puede declarar IP, user-agent ni tenant: con `context` o `tenantId` en el cuerpo el lote es invalido.
    const sneaky = await request.post(`${omegaUrl()}/api/e`, {
      headers: { "x-real-ip": clientIp, "user-agent": DESKTOP_UA },
      data: {
        events: [entry(unique("e2e07-ctx"))],
        context: { userAgent: "x" },
        tenantId: world.tenants.A.id,
      },
    });
    expect(sneaky.status()).toBe(204);
    // Lo que no se guarda de A: ninguno de los eventos de esta prueba esta en A ni en B.
    for (const other of [world.tenants.A.id, world.tenants.B.id])
      expect(
        await rawCount(db, other, `"campaign" LIKE 'e2e07-%'`),
        "A y B no reciben eventos de esta prueba",
      ).toBe(0);
  });

  test("L06 · el dia se cierra a las 03:00 LOCALES del dia siguiente: antes no hay resumen, despues si; correrlo de nuevo no cambia nada (idempotente) y no borra crudo reciente; B no cambia", async ({
    world,
    db,
    worker,
  }) => {
    const F = world.tenants.F;
    const next = new Date(`${day.value}T00:00:00.000Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    // Cordoba es UTC-3 todo el año: las 03:00 locales de D+1 son las 06:00 UTC de D+1.
    const due = Date.UTC(next.getUTCFullYear(), next.getUTCMonth(), next.getUTCDate(), 6, 0, 0);
    const summaries = () =>
      db.count(`SELECT 1 FROM "MetricSummary" WHERE "tenantId" = $1 AND "day" = $2`, [
        F.id,
        day.value,
      ]);
    const markers = () =>
      db.count(`SELECT 1 FROM "MetricSummaryDay" WHERE "tenantId" = $1 AND "day" = $2`, [
        F.id,
        day.value,
      ]);

    // Un minuto antes de las 03:00 locales de D+1: el dia D todavia no esta vencido.
    worker.advance(due - 60_000 - worker.clock.now().getTime());
    const early = await worker.runMetricsSummary({ tenantIds: [F.id] });
    expect(early.tenantErrors).toBe(0);
    expect(await summaries(), "antes de las 03:00 no hay resumen del dia").toBe(0);
    expect(await markers()).toBe(0);

    // Pasadas las 03:00: el dia se resume.
    worker.advance(120_000);
    const first = await worker.runMetricsSummary({ tenantIds: [F.id] });
    expect(first).toMatchObject({ tenants: 1, tenantErrors: 0, rawDeleted: 0 });
    expect(first.daysSummarized).toBeGreaterThanOrEqual(1);
    expect(await markers(), "un marcador por dia resumido").toBe(1);
    expect(await summaries()).toBeGreaterThan(0);
    const afterFirst = await summaryFingerprint(db, F.id, day.value);

    // Idempotencia: otra pasada (y otra con el reloj un poco mas adelante) no recalcula ni duplica.
    const second = await worker.runMetricsSummary({ tenantIds: [F.id] });
    expect(second.daysSummarized).toBe(0);
    worker.advance(HOUR_MS);
    expect((await worker.runMetricsSummary({ tenantIds: [F.id] })).daysSummarized).toBe(0);
    expect(await summaryFingerprint(db, F.id, day.value), "el mismo resultado").toBe(afterFirst);
    // El crudo reciente sigue ahi (la retencion es de 30 dias).
    expect(
      await rawCount(db, F.id, `"campaign" = $2 AND "eventType" = 'page_view'`, [run.campaign]),
    ).toBe(2);
    // B no participo del cron y sus resumenes y su crudo no cambiaron.
    expect(
      `${await summaryFingerprint(db, world.tenants.B.id)}|${await rawCount(db, world.tenants.B.id)}`,
    ).toBe(run.bSummaryBefore);
  });

  test("MET-01..03/05 · el panel (API con el plan completo) muestra los numeros EXACTOS: campana, geografia con RT-12 (CL visible, UY oculto), embudo de la publicacion y rechazos; A y B no aparecen", async ({
    request,
    api,
    world,
    db,
  }) => {
    const F = world.tenants.F;
    const token = await loginAs(api, world, F.owner);
    const range = `from=${day.value}&to=${day.value}`;

    // Origen del trafico por campana: V1 (navegador) + V2 (API) = 2 entradas, 2 unicos, 2 paginas.
    const byCampaign = await panelGet(request, token, `/metrics/traffic?${range}&groupBy=campaign`);
    const row = (campaign: string) =>
      (
        byCampaign.rows as {
          dimensions: { campaign: string | null };
          pageViews: number;
          uniqueVisitors: number;
          entries: number;
        }[]
      ).find((r) => r.dimensions.campaign === campaign);
    expect(row(run.campaign)).toMatchObject({ pageViews: 2, uniqueVisitors: 2, entries: 2 });
    expect(row(run.campaignCl)).toMatchObject({ pageViews: 3, uniqueVisitors: 3, entries: 3 });
    expect(row(run.campaignUy)).toMatchObject({ pageViews: 2, uniqueVisitors: 2, entries: 2 });

    // RT-12 (por celda y por dia): CL/celular (3 unicos) se ve; UY/celular (2) no, y hiddenCells avisa sin dar el conteo.
    const geo = await panelGet(request, token, `/metrics/traffic?${range}&groupBy=country,device`);
    const cells = (
      geo.rows as {
        dimensions: { country: string | null; device: string | null };
        uniqueVisitors: number;
      }[]
    ).map((r) => `${r.dimensions.country}/${r.dimensions.device}:${String(r.uniqueVisitors)}`);
    expect(cells).toContain("CL/mobile:3");
    expect(cells.some((cell) => cell.startsWith("UY/"))).toBe(false);
    expect(geo.hiddenCells).toBe(1);
    expect(geo.hasHiddenCells, "el contrato nuevo: un booleano").toBe(true);
    // La geografia sola se ve completa (decision del contrato): UY aparece con sus 2.
    const flat = await panelGet(request, token, `/metrics/traffic?${range}&groupBy=country`);
    const flatCells = (
      flat.rows as { dimensions: { country: string | null }; uniqueVisitors: number }[]
    ).map((r) => `${r.dimensions.country}:${String(r.uniqueVisitors)}`);
    expect(flatCells).toEqual(expect.arrayContaining(["CL:3", "UY:2"]));

    // Embudo de la publicacion de V1: 1 vista, 1 click en WhatsApp, 1 consulta.
    const funnel = await panelGet(
      request,
      token,
      `/metrics/listings/${run.listing!.listingId}/funnel?${range}`,
    );
    expect(funnel).toMatchObject({
      views: 1,
      leads: 1,
      interactions: { whatsappClicks: 1, total: 1 },
    });

    // Rechazos del dia por motivo (calibrar anti-bots): bot 1, spam 1, duplicado 1 y el exceso.
    // Los rechazos se cuentan por dia UTC (no por el dia del tenant): se pide el dia local y el siguiente para cubrir el dia UTC.
    const nextDay = new Date(`${day.value}T00:00:00.000Z`);
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    const rej = await panelGet(
      request,
      token,
      `/metrics/rejections?from=${day.value}&to=${nextDay.toISOString().slice(0, 10)}`,
    );
    const count = (reason: string) =>
      (rej.rows as { reason: string; count: number }[])
        .filter((r) => r.reason === reason)
        .reduce((n, r) => n + r.count, 0);
    expect(count("bot_user_agent")).toBeGreaterThanOrEqual(1);
    expect(count("spam_referrer")).toBeGreaterThanOrEqual(1);
    expect(count("duplicate")).toBeGreaterThanOrEqual(1);
    expect(count("visitor_rate_exceeded")).toBeGreaterThanOrEqual(20);
    // Los rechazos de LEADS (honeypot, Turnstile, 429) se cuentan en la tabla pero el contrato todavia no los muestra (ver matriz).
    expect(JSON.stringify(rej)).not.toContain("lead_");

    // Nada de campanas de esta prueba en A ni en B (cada tenant ve solo lo suyo).
    const tokenA = await loginAs(api, world, world.tenants.A.owner);
    const aView = await request.get(`${URLS.api}/api/v1/metrics/overview?preset=last_7_days`, {
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(await aView.text()).not.toContain("e2e07");
    run.panelBefore = JSON.stringify(byCampaign) + JSON.stringify(geo);
    expect(await rawCount(db, world.tenants.A.id, `"campaign" LIKE 'e2e07-%'`)).toBe(0);
  });

  test("cierre de la API del panel · utm-links, lookup de usuarios y leadCount/visits30d de la lista, con los numeros de esta corrida; nada de otro tenant", async ({
    request,
    api,
    world,
  }) => {
    const F = world.tenants.F;
    const token = await loginAs(api, world, F.owner);
    const call = (method: "get" | "post", path: string, bearer: string, data?: unknown) =>
      request.fetch(`${URLS.apiFeatures}/api/v1${path}`, {
        method,
        headers: { authorization: `Bearer ${bearer}` },
        ...(data === undefined ? {} : { data }),
      });

    // Generador de links con UTM (P7, RF-13): el link lleva el dominio de la inmobiliaria, la campana y el origen del lugar.
    const link = await call("post", "/utm-links", token, {
      destination: { kind: "listing", listingId: run.listing!.listingId },
      placement: "instagram_bio",
      campaign: "e2e07-link",
    });
    expect(link.status()).toBe(200);
    const url = ((await link.json()) as { data: { url: string } }).data.url;
    expect(url).toContain(F.domain as string);
    expect(url).toContain("utm_campaign=e2e07-link");
    expect(url).toContain("utm_source=instagram");
    // Otro destino de otro tenant: la publicacion de F no existe para A (sin pista).
    const tokenA = await loginAs(api, world, world.tenants.A.owner);
    const foreign = await call("post", "/utm-links", tokenA, {
      destination: { kind: "listing", listingId: run.listing!.listingId },
      placement: "instagram_bio",
    });
    expect([404, 422]).toContain(foreign.status());

    // Lookup de usuarios (reasignar, elegir agente): solo id y nombre de los ACTIVOS del mismo tenant, tambien para el agente.
    const agentToken = await loginAs(api, world, F.agent!);
    const lookup = await call("get", "/users/lookup", agentToken);
    expect(lookup.status()).toBe(200);
    const users = ((await lookup.json()) as { data: Record<string, unknown>[] }).data;
    expect(users.length).toBeGreaterThanOrEqual(3);
    for (const user of users) expect(Object.keys(user).sort()).toEqual(["id", "name"]);
    const ids = users.map((user) => String(user.id));
    for (const mine of [F.owner.id, F.admin!.id, F.agent!.id]) expect(ids).toContain(mine);
    for (const other of [world.tenants.A.owner.id, world.tenants.B.owner.id])
      expect(ids, "ningun usuario de otro tenant").not.toContain(other);

    // Lista de publicaciones: leadCount y visits30d de la publicacion de esta corrida (1 consulta; 1 vista resumida).
    const list = await call("get", "/listings?pageSize=100", token);
    expect(list.status()).toBe(200);
    const body = (await list.json()) as { data: unknown };
    const rows = (
      Array.isArray(body.data) ? body.data : (body.data as { items: unknown[] }).items
    ) as {
      id: string;
      leadCount?: number | null;
      visits30d?: number | null;
    }[];
    const mine = rows.find((row) => row.id === run.listing!.listingId);
    expect(mine, "la publicacion esta en la lista").toBeDefined();
    expect(mine!.leadCount).toBe(1);
    expect(mine!.visits30d).toBe(1);
  });

  test("P1 y P6 en pantalla: el dueño de F ve el origen con la campana, la geografia con el aviso de celdas ocultas y su consulta; B no ve nada de esto", async ({
    page,
    browser,
    world,
    smartpropUrl,
  }) => {
    await submitLogin(page, smartpropUrl, world.tenants.F.owner.email, world.password);
    await expect(page).toHaveURL(`${smartpropUrl}/panel`);
    await openHydrated(
      page,
      `${smartpropUrl}/panel/metricas?desde=${day.value}&hasta=${day.value}`,
    );
    await expect(page.getByRole("heading", { name: "Métricas", level: 1 })).toBeVisible();
    await expect(page.locator("main").getByRole("alert")).toHaveCount(0);
    const origin = page.getByRole("region", { name: "Origen del tráfico" });
    await expect(
      origin.getByRole("row", { name: new RegExp(`Instagram ${run.campaign} 2 2`) }),
    ).toBeVisible();
    const geo = page.getByRole("region", { name: "Visitas por país y dispositivo" });
    await expect(geo.getByTestId("hidden-cells-notice")).toContainText(
      "menos de 3 visitantes únicos",
    );
    await expect(geo.getByText("Uruguay")).toHaveCount(0);
    // La campana viene del visitante: se muestra como texto (escapada), nunca como marcado.
    await expect(page.locator("main script")).toHaveCount(0);

    // P1: la consulta del navegador esta entre las ultimas consultas de F.
    await openHydrated(page, `${smartpropUrl}/panel`);
    await expect(page.locator("main")).toContainText(run.leadName);

    // B: su panel no muestra la campana, el pais ni la consulta.
    const contextB = await browser.newContext();
    const pageB = await contextB.newPage();
    await submitLogin(pageB, smartpropUrl, world.tenants.B.owner.email, world.password);
    await openHydrated(
      pageB,
      `${smartpropUrl}/panel/metricas?desde=${day.value}&hasta=${day.value}`,
    );
    const textB = await pageB.locator("main").innerText();
    for (const leak of [run.campaign, run.campaignCl, "Chile", run.leadName])
      expect(textB).not.toContain(leak);
    await contextB.close();
  });

  test("MET-07 · retencion: a los 31 dias el crudo de F con resumen se borra, el resumen y el panel quedan IGUALES, y el crudo de B (sin resumen) no se toca", async ({
    request,
    api,
    world,
    db,
    worker,
  }) => {
    const F = world.tenants.F;
    const token = await loginAs(api, world, F.owner);
    const range = `from=${day.value}&to=${day.value}`;
    const summaryBefore = await summaryFingerprint(db, F.id, day.value);
    expect(await rawCount(db, F.id, `"campaign" = $2`, [run.campaignCl])).toBe(3);
    const bRaw = await rawCount(db, world.tenants.B.id);

    // 30 dias despues el crudo todavia se conserva (el limite es «mas de 30 dias»): se cumple el dia 31 UTC.
    worker.advance(29 * 24 * HOUR_MS);
    const keep = await worker.runMetricsSummary({ tenantIds: [F.id] });
    expect(keep.rawDeleted).toBe(0);
    expect(await rawCount(db, F.id, `"campaign" = $2`, [run.campaignCl])).toBe(3);

    worker.advance(3 * 24 * HOUR_MS);
    const purge = await worker.runMetricsSummary({ tenantIds: [F.id] });
    expect(purge.tenantErrors).toBe(0);
    expect(purge.rawDeleted).toBeGreaterThan(0);
    expect(
      await rawCount(db, F.id, `"campaign" = $2`, [run.campaignCl]),
      "el crudo de esa campana se borro",
    ).toBe(0);
    expect(await rawCount(db, F.id, `"campaign" = $2`, [run.campaign])).toBe(0);
    // El resumen es permanente: los mismos numeros en la base y en el panel.
    expect(await summaryFingerprint(db, F.id, day.value), "el resumen del dia no cambia").toBe(
      summaryBefore,
    );
    const byCampaign = await panelGet(request, token, `/metrics/traffic?${range}&groupBy=campaign`);
    const geo = await panelGet(request, token, `/metrics/traffic?${range}&groupBy=country,device`);
    expect(
      JSON.stringify(byCampaign) + JSON.stringify(geo),
      "el panel no cambia tras la retencion",
    ).toBe(run.panelBefore);
    // Otra pasada no borra nada mas ni resume de nuevo.
    expect(await worker.runMetricsSummary({ tenantIds: [F.id] })).toMatchObject({ rawDeleted: 0 });
    // B no participo: su crudo y sus resumenes no cambiaron.
    expect(await rawCount(db, world.tenants.B.id)).toBe(bRaw);
    expect(
      `${await summaryFingerprint(db, world.tenants.B.id)}|${await rawCount(db, world.tenants.B.id)}`,
    ).toBe(run.bSummaryBefore);
  });

  test("privacidad · la IP de ningun visitante de esta prueba esta en NINGUNA tabla (ni en el resumen), y la sal diaria de hoy es la unica que existe", async ({
    db,
  }) => {
    const tables = await db.rows<{ name: string }>(
      `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition ORDER BY 1`,
    );
    expect(tables.length).toBeGreaterThan(20);
    for (const ip of new Set(run.ips)) {
      for (const { name } of tables) {
        const hits = await db.count(
          `SELECT 1 FROM "${name}" t WHERE to_jsonb(t)::text LIKE '%' || $1 || '%'`,
          [ip],
        );
        expect(hits, `la IP ${ip} no esta en ${name}`).toBe(0);
      }
    }
    expect(
      await db.count(`SELECT 1 FROM "DailySalt" WHERE "day" < (now() AT TIME ZONE 'UTC')::date`),
    ).toBe(0);
  });
});
