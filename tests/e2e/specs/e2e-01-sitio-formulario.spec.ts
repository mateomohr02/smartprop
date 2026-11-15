import { randomUUID } from "node:crypto";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { expect, test } from "../fixtures";
import { hasHorizontalOverflow, seriousViolations } from "../support/axe";
import { dataOf, publicCall } from "../support/site-api";
import {
  detailUrl,
  seedListing,
  siteUrlOf,
  stubExternalImages,
  uniqueTitle,
  type SeededListing,
} from "../support/site";
import type { TestDb } from "../support/db";
import type { World } from "../support/world";

/**
 * E2E-01 (parte del sitio, M5-04) · L03 · formulario de contacto del detalle (S3), con el sitio REAL de A, la API real y
 * Postgres con RLS. Turnstile: el navegador de la prueba no sale a internet, asi que el script de Cloudflare se
 * intercepta y se reemplaza por uno falso que entrega el token que la prueba elige (los que entiende el verificador falso
 * de la API: valido, invalido y "Cloudflare caido"). Los E2E completos de M5 (emails, panel, deduplicacion) son de M5-06.
 *
 * La IP del visitante la fija el servidor del sitio desde la cabecera de la plataforma (`CLIENT_IP_HEADER=x-real-ip` en
 * el entorno de pruebas); la prueba manda una distinta por test (`clientIp`) para que los contadores por IP no se pisen.
 */
const TURNSTILE_URL = /^https:\/\/challenges\.cloudflare\.com\/turnstile\/v0\/api\.js/;
const TOKENS = {
  valid: "fake-turnstile-valid",
  invalid: "fake-turnstile-invalid",
  unavailable: "fake-turnstile-unavailable",
} as const;

/** Reemplaza el script de Turnstile por uno falso y cuenta cuantas veces se pidio. */
async function stubTurnstile(
  page: Page,
  token: string = TOKENS.valid,
): Promise<{ requests: () => number }> {
  let count = 0;
  await page.route(TURNSTILE_URL, (route) => {
    count += 1;
    return route.fulfill({
      status: 200,
      contentType: "application/javascript",
      body: `(function () {
        var options = null;
        window.turnstile = {
          render: function (el, o) { options = o; return "w1"; },
          execute: function () { setTimeout(function () { options.callback(${JSON.stringify(token)}); }, 0); },
          reset: function () {},
          remove: function () {},
        };
      })();`,
    });
  });
  return { requests: () => count };
}

/** El navegador de la prueba manda su IP como la mandaria la plataforma. */
async function asVisitor(page: Page, ip: string): Promise<void> {
  await page.route("**/api/leads", (route) =>
    route.continue({ headers: { ...route.request().headers(), "x-real-ip": ip } }),
  );
}

const slot = (page: Page): Locator => page.locator('[data-slot="inquiry-form"]');

async function openDetail(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await page.waitForFunction(() => {
    const form = document.querySelector('[data-slot="inquiry-form"] form');
    return form !== null && Object.keys(form).some((key) => key.startsWith("__reactProps$"));
  });
}

async function fill(
  page: Page,
  values: { name?: string; email?: string; phone?: string; consent?: boolean },
): Promise<void> {
  const form = slot(page);
  if (values.name !== undefined) await form.getByLabel("Nombre").fill(values.name);
  if (values.email !== undefined) await form.getByLabel("Email").fill(values.email);
  if (values.phone !== undefined) await form.getByLabel("Teléfono").fill(values.phone);
  if (values.consent) await form.getByLabel(/Acepto que la inmobiliaria/).check();
}

const submit = (page: Page) => slot(page).getByRole("button", { name: /Enviar consulta|Enviando/ });
/** Telefono movil argentino valido y unico por corrida: no pisa el de otros contactos (la deduplicacion es por telefono). */
const uniquePhone = (): string =>
  `+54 9 343 ${String(4_000_000 + Math.floor(Math.random() * 5_000_000))}`;
const uniqueEmail = (label: string): string => `${label}-${randomUUID().slice(0, 8)}@example.com`;

async function leadsOf(db: TestDb, tenantId: string, email: string) {
  return db.rows<{ listingId: string | null; status: string; source: string; textVersion: number }>(
    `SELECT l."listingId", l."status", l."source",
            (SELECT cs."textVersion" FROM "Consent" cs WHERE cs."contactId" = c."id" AND cs."tenantId" = c."tenantId"
              ORDER BY cs."acceptedAt" DESC LIMIT 1) AS "textVersion"
       FROM "Lead" l JOIN "Contact" c ON c."id" = l."contactId" AND c."tenantId" = l."tenantId"
      WHERE l."tenantId" = $1 AND c."emailNorm" = $2`,
    [tenantId, email],
  );
}

const crmCount = (db: TestDb, tenantId: string): Promise<number> =>
  db.count(
    `SELECT 1 FROM "Contact" WHERE "tenantId" = $1 UNION ALL SELECT 1 FROM "Lead" WHERE "tenantId" = $1`,
    [tenantId],
  );

async function privacyVersion(request: APIRequestContext, world: World): Promise<number> {
  const reply = await publicCall(request, world, {
    path: "/site",
    signWith: "A",
    declare: "A",
  });
  return dataOf<{ legal: { privacy: { version: number } } }>(reply).legal.privacy.version;
}

async function seedDetail(
  deps: Parameters<typeof seedListing>[0],
  label: string,
): Promise<SeededListing> {
  return seedListing(deps, "A", { title: uniqueTitle(label) });
}

test.describe("E2E-01 · L03 · el formulario del detalle", () => {
  test.describe.configure({ timeout: 60_000 });
  test("contacto nuevo: la consulta llega como lead de A con su consentimiento; B no cambia y Turnstile solo carga al tocar el formulario", async ({
    api,
    world,
    db,
    request,
    page,
    clientIp,
  }) => {
    const listing = await seedDetail({ api, world, db }, "Casa formulario");
    const email = uniqueEmail("nuevo");
    const bBefore = await crmCount(db, world.tenants.B.id);
    const turnstile = await stubTurnstile(page);
    await asVisitor(page, clientIp);
    await stubExternalImages(page);

    const response = await page.goto(detailUrl("A", listing));
    // La CSP deja pasar a Turnstile (script y frame) y a nadie mas.
    const csp = response?.headers()["content-security-policy"] ?? "";
    expect(csp).toContain("frame-src https://challenges.cloudflare.com");
    expect(csp).toMatch(/script-src [^;]*https:\/\/challenges\.cloudflare\.com/);
    await page.waitForFunction(() => {
      const form = document.querySelector('[data-slot="inquiry-form"] form');
      return form !== null && Object.keys(form).some((key) => key.startsWith("__reactProps$"));
    });
    expect(turnstile.requests(), "Turnstile no se carga con la pagina").toBe(0);

    await fill(page, { name: "Maria Gomez", email, consent: true });
    // El primer toque del formulario descarga el script (una sola vez, aunque se toquen varios campos).
    await expect.poll(() => turnstile.requests()).toBe(1);
    await submit(page).click();

    await expect(slot(page).getByRole("status")).toContainText("¡Recibimos tu consulta!");
    await expect(slot(page).getByRole("status")).toContainText("confirmación por email");
    expect(turnstile.requests(), "el script se descarga una sola vez").toBe(1);

    const leads = await leadsOf(db, world.tenants.A.id, email);
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({
      listingId: listing.listingId,
      status: "new",
      source: "form",
      textVersion: await privacyVersion(request, world),
    });
    expect(await leadsOf(db, world.tenants.B.id, email), "B no recibe nada").toEqual([]);
    expect(await crmCount(db, world.tenants.B.id), "B no cambio").toBe(bBefore);
  });

  test("honeypot lleno: el visitante ve exito y no se guarda nada (200 simulado)", async ({
    api,
    world,
    db,
    page,
    clientIp,
  }) => {
    const listing = await seedDetail({ api, world, db }, "Casa honeypot");
    const email = uniqueEmail("bot");
    await stubTurnstile(page);
    await asVisitor(page, clientIp);
    await stubExternalImages(page);
    await openDetail(page, detailUrl("A", listing));

    await fill(page, { name: "Bot Spam", email, consent: true });
    await page.locator('[data-slot="inquiry-form"] input[name="website"]').evaluate((el) => {
      (el as HTMLInputElement).value = "http://spam.example";
    });
    await submit(page).click();

    await expect(slot(page).getByRole("status")).toContainText("¡Recibimos tu consulta!");
    expect(await leadsOf(db, world.tenants.A.id, email)).toEqual([]);
  });

  test("token de Turnstile invalido: exito simulado y no se guarda nada", async ({
    api,
    world,
    db,
    page,
    clientIp,
  }) => {
    const listing = await seedDetail({ api, world, db }, "Casa token invalido");
    const email = uniqueEmail("invalido");
    await stubTurnstile(page, TOKENS.invalid);
    await asVisitor(page, clientIp);
    await stubExternalImages(page);
    await openDetail(page, detailUrl("A", listing));

    await fill(page, { name: "Persona", email, consent: true });
    await submit(page).click();

    await expect(slot(page).getByRole("status")).toContainText("¡Recibimos tu consulta!");
    expect(await leadsOf(db, world.tenants.A.id, email)).toEqual([]);
  });

  test("Cloudflare caido (503 de la API): el visitante ve el mensaje y el respaldo de WhatsApp y telefono", async ({
    api,
    world,
    db,
    page,
    clientIp,
  }) => {
    const listing = await seedDetail({ api, world, db }, "Casa API caida");
    const email = uniqueEmail("caido");
    await stubTurnstile(page, TOKENS.unavailable);
    await asVisitor(page, clientIp);
    await stubExternalImages(page);
    await openDetail(page, detailUrl("A", listing));

    await fill(page, { name: "Persona", email, consent: true });
    await submit(page).click();

    await expect(slot(page).getByRole("alert")).toContainText("No pudimos enviar tu consulta");
    // El respaldo (S3, D15 punto 8) esta en la misma tarjeta, sobre el formulario, y no se pierde lo escrito.
    const card = page.locator("#consulta");
    await expect(card.getByRole("link", { name: "WhatsApp" })).toBeVisible();
    await expect(slot(page).getByLabel("Email")).toHaveValue(email);
    await expect(submit(page)).toBeEnabled();
    expect(await leadsOf(db, world.tenants.A.id, email)).toEqual([]);
  });

  test("validacion: errores por campo en el formulario, sin llamar al servidor, con foco y aria-invalid", async ({
    api,
    world,
    db,
    page,
    clientIp,
  }) => {
    const listing = await seedDetail({ api, world, db }, "Casa validacion");
    let posts = 0;
    await page.route("**/api/leads", (route) => {
      posts += 1;
      return route.continue({ headers: { ...route.request().headers(), "x-real-ip": clientIp } });
    });
    await stubTurnstile(page);
    await stubExternalImages(page);
    await openDetail(page, detailUrl("A", listing));

    await submit(page).click();

    const form = slot(page);
    await expect(form.getByText("Ingresá tu nombre.")).toBeVisible();
    await expect(form.getByText("Ingresá un email válido o un teléfono.")).toBeVisible();
    await expect(form.getByText("Tenés que aceptar para enviar la consulta.")).toBeVisible();
    await expect(form.getByLabel("Nombre")).toHaveAttribute("aria-invalid", "true");
    await expect(form.getByLabel("Nombre")).toBeFocused();
    expect(posts).toBe(0);

    // Corregir los errores deja enviar: el mismo formulario, sin recargar.
    await fill(page, { name: "Ana", phone: uniquePhone(), consent: true });
    await submit(page).click();
    await expect(form.getByRole("status")).toContainText("¡Recibimos tu consulta!");
    expect(posts).toBe(1);
  });

  test("el tenant lo decide el servidor: un tenantId del navegador se ignora y el lead es de A", async ({
    api,
    world,
    db,
    request,
    clientIp,
  }) => {
    const listing = await seedDetail({ api, world, db }, "Casa tenant");
    const email = uniqueEmail("tenant");
    const reply = await request.post(`${siteUrlOf("A")}/api/leads`, {
      headers: { "x-real-ip": clientIp },
      data: {
        name: "Persona",
        email,
        listingId: listing.listingId,
        locale: "es",
        consent: true,
        consentTextVersion: await privacyVersion(request, world),
        website: "",
        turnstileToken: TOKENS.valid,
        tenantId: world.tenants.B.id,
      },
    });
    expect(reply.status()).toBe(200);
    expect(await leadsOf(db, world.tenants.A.id, email)).toHaveLength(1);
    expect(await leadsOf(db, world.tenants.B.id, email)).toEqual([]);
  });

  test("un pedido de otro origen al formulario se rechaza", async ({ request, clientIp }) => {
    const reply = await request.post(`${siteUrlOf("A")}/api/leads`, {
      headers: { "x-real-ip": clientIp, origin: "https://sitio-malicioso.example" },
      data: { name: "x", locale: "es", consent: true, consentTextVersion: 1, turnstileToken: "x" },
    });
    expect(reply.status()).toBe(403);
  });

  test("rate limit por IP: tras el limite el visitante ve el estado 'limitado' con Retry-After", async ({
    world,
    request,
    clientIp,
  }) => {
    const version = await privacyVersion(request, world);
    const send = (email: string) =>
      request.post(`${siteUrlOf("A")}/api/leads`, {
        headers: { "x-real-ip": clientIp },
        data: {
          name: "Persona",
          email,
          locale: "es",
          consent: true,
          consentTextVersion: version,
          website: "",
          turnstileToken: TOKENS.valid,
        },
      });
    let limited: Awaited<ReturnType<typeof send>> | undefined;
    for (let i = 0; i < 14 && !limited; i++) {
      const reply = await send(uniqueEmail(`limite${i}`));
      if (reply.status() === 429) limited = reply;
      else expect(reply.status()).toBe(200);
    }
    expect(limited, "la API tiene que limitar al visitante").toBeDefined();
    expect(Number(limited!.headers()["retry-after"])).toBeGreaterThan(0);
    const body = (await limited!.json()) as {
      state: { status: string; retryAfterSeconds: number };
    };
    expect(body.state.status).toBe("rate_limited");
    expect(body.state.retryAfterSeconds).toBeGreaterThan(0);
  });

  test("rate limit en pantalla: el visitante ve el mensaje 'limitado' y puede volver a intentar", async ({
    api,
    world,
    db,
    page,
  }) => {
    const listing = await seedDetail({ api, world, db }, "Casa limitada");
    await stubTurnstile(page);
    await stubExternalImages(page);
    await page.route("**/api/leads", (route) =>
      route.fulfill({
        status: 429,
        headers: { "retry-after": "180" },
        contentType: "application/json",
        body: JSON.stringify({ state: { status: "rate_limited", retryAfterSeconds: 180 } }),
      }),
    );
    await openDetail(page, detailUrl("A", listing));
    await fill(page, { name: "Persona", email: uniqueEmail("pantalla"), consent: true });
    await submit(page).click();
    await expect(slot(page).getByRole("alert")).toContainText("Probá de nuevo en 3 min");
    await expect(submit(page)).toBeEnabled();
  });
});

test.describe("E2E-Q · formulario de contacto: accesibilidad y sin desborde a 375 px", () => {
  test("en reposo y con errores: sin errores graves de axe ni desborde horizontal", async ({
    api,
    world,
    db,
    page,
  }) => {
    const listing = await seedDetail({ api, world, db }, "Casa axe formulario");
    await page.setViewportSize({ width: 375, height: 812 });
    await stubTurnstile(page);
    await stubExternalImages(page);
    await openDetail(page, detailUrl("A", listing));

    expect(await seriousViolations(page), "formulario en reposo").toEqual([]);
    expect(await hasHorizontalOverflow(page), "desborde en reposo").toBe(false);

    await submit(page).click();
    await expect(slot(page).getByText("Ingresá tu nombre.")).toBeVisible();
    expect(await seriousViolations(page), "formulario con errores").toEqual([]);
    expect(await hasHorizontalOverflow(page), "desborde con errores").toBe(false);
  });
});
