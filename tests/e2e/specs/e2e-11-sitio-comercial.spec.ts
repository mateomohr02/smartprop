import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";
import { hasHorizontalOverflow, seriousViolations } from "../support/axe";

/**
 * E2E-11 (parte sitio, M10-01): el sitio comercial de smartbusiness.ar/smartprop con la API de consultas FALSA
 * (`COMMERCIAL_INQUIRY_DRIVER=fake`, ver `environment.ts`): el endpoint real lo construye M10-02 y QA (M10-03)
 * completa E2E-11 contra el.
 *  - Planes: Base y Premium con ambos precios de setup; Pro y Full "Proximamente".
 *  - Formulario: estados exito, error, limitado y exito simulado (honeypot); Turnstile solo carga al tocarlo.
 *  - Accesibilidad (axe) y sin desborde horizontal a 375 px; sin cookies ni storage.
 * Fuera de produccion el E2E no define `VERCEL_ENV`: todo lleva noindex; la indexacion de produccion la cubren las
 * pruebas unitarias.
 */
const TURNSTILE_URL = /^https:\/\/challenges\.cloudflare\.com\/turnstile\/v0\/api\.js/;
const TOKENS = {
  valid: "fake-turnstile-valid",
  unavailable: "fake-turnstile-unavailable",
  limited: "fake-turnstile-limited",
} as const;

const PAGES = ["", "/planes", "/como-funciona", "/contacto"] as const;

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

async function fillForm(page: Page): Promise<void> {
  await page.getByLabel("Nombre", { exact: true }).fill("Ana Pérez");
  await page.getByLabel("Email", { exact: true }).fill("ana@example.com");
  await page
    .getByLabel("Consulta", { exact: true })
    .fill("Quiero conocer SmartProp para mi inmobiliaria");
  await page.getByRole("checkbox").check();
}

test.describe("E2E-11 · sitio comercial (parte sitio)", () => {
  test("las paginas comerciales responden, con noindex fuera de produccion y sin cookies", async ({
    request,
    smartpropUrl,
  }) => {
    for (const path of PAGES) {
      const res = await request.get(`${smartpropUrl}${path}`);
      expect(res.status(), path).toBe(200);
      expect(res.headers()["x-robots-tag"], path).toBe("noindex, nofollow");
      expect(res.headers()["set-cookie"], `${path} no crea cookies`).toBeUndefined();
    }
    const sitemap = await request.get(`${smartpropUrl}/sitemap.xml`);
    expect(sitemap.status()).toBe(200);
    const text = await sitemap.text();
    for (const path of ["/planes", "/como-funciona", "/contacto"]) expect(text).toContain(path);
    expect(text).not.toMatch(/\/panel|\/admin|\/ingresar/);
    expect((await request.get(`${smartpropUrl}/robots.txt`)).status()).toBe(200);
  });

  test("planes: Base y Premium con ambos precios de setup; Pro y Full Proximamente", async ({
    page,
    smartpropUrl,
  }) => {
    await page.goto(`${smartpropUrl}/planes`);
    await expect(page.getByRole("heading", { level: 1, name: "Elegí tu plan" })).toBeVisible();
    await expect(page.getByText(/valores de prueba/)).toBeVisible();
    for (const slug of ["base", "premium"]) {
      const card = page.locator(`[data-plan="${slug}"]`);
      await expect(card.getByText("Setup contratando en la llamada")).toBeVisible();
      await expect(card.getByText("Setup sin llamada")).toBeVisible();
      await expect(card.getByTestId(`price-${slug}-monthly`)).toContainText("$");
      await expect(card.getByTestId(`price-${slug}-setup-call`)).toContainText("$");
      await expect(card.getByTestId(`price-${slug}-setup-nocall`)).toContainText("$");
      await expect(card.getByText("Próximamente")).toHaveCount(0);
    }
    for (const slug of ["pro", "full"]) {
      const card = page.locator(`[data-plan="${slug}"]`);
      await expect(card.getByText("Próximamente")).toBeVisible();
      await expect(card.getByText("Abono mensual")).toHaveCount(0);
    }
    // El boton de un plan lleva al formulario.
    await page
      .locator('[data-plan="base"]')
      .getByRole("link", { name: /Pedí una demo/ })
      .click();
    await expect(page).toHaveURL(/\/smartprop\/contacto$/);
  });

  test("CSP: solo /contacto admite Turnstile", async ({ request, smartpropUrl }) => {
    const contact = (await request.get(`${smartpropUrl}/contacto`)).headers()[
      "content-security-policy"
    ];
    expect(contact).toContain("https://challenges.cloudflare.com");
    for (const path of ["", "/planes", "/como-funciona", "/ingresar", "/panel"]) {
      const csp = (await request.get(`${smartpropUrl}${path}`)).headers()[
        "content-security-policy"
      ];
      expect(csp, path).toBeTruthy();
      expect(csp, path).not.toContain("challenges.cloudflare.com");
    }
  });

  test("contacto: Turnstile solo carga al tocar el formulario y la consulta se envia", async ({
    page,
    smartpropUrl,
    clientIp,
  }) => {
    await page.setExtraHTTPHeaders({ "x-real-ip": clientIp });
    const turnstile = await stubTurnstile(page);
    await page.goto(`${smartpropUrl}/contacto`);
    await expect(page.getByRole("heading", { level: 1, name: "Pedí una demo" })).toBeVisible();
    expect(turnstile.requests(), "Turnstile no se carga con la pagina").toBe(0);

    await page.getByLabel("Nombre", { exact: true }).focus();
    await expect.poll(() => turnstile.requests()).toBe(1);
    await fillForm(page);
    await page.getByRole("button", { name: "Enviar consulta" }).click();
    await expect(page.getByText("¡Gracias! Recibimos tu consulta.")).toBeVisible();
    expect(turnstile.requests(), "el script se descarga una sola vez").toBe(1);
  });

  test("contacto: validacion en espanol sin enviar nada", async ({ page, smartpropUrl }) => {
    const turnstile = await stubTurnstile(page);
    await page.goto(`${smartpropUrl}/contacto`);
    await page.getByRole("button", { name: "Enviar consulta" }).click();
    await expect(page.getByText("El nombre es obligatorio")).toBeVisible();
    await expect(page.getByText("Tenés que aceptarlo para poder enviar la consulta")).toBeVisible();
    // Solo se descargo por el toque; no se pidio ningun desafio ni se envio.
    expect(turnstile.requests()).toBeLessThanOrEqual(1);
    await expect(page.getByText("¡Gracias! Recibimos tu consulta.")).toHaveCount(0);
  });

  test("contacto: API no disponible muestra el error con el contacto alternativo", async ({
    page,
    smartpropUrl,
    clientIp,
  }) => {
    await page.setExtraHTTPHeaders({ "x-real-ip": clientIp });
    await stubTurnstile(page, TOKENS.unavailable);
    await page.goto(`${smartpropUrl}/contacto`);
    await fillForm(page);
    await page.getByRole("button", { name: "Enviar consulta" }).click();
    const alert = page.locator("form").getByRole("alert");
    await expect(alert).toContainText("No pudimos enviar tu consulta");
    await expect(alert.getByRole("link", { name: "WhatsApp" })).toHaveAttribute(
      "href",
      /^https:\/\/wa\.me\//,
    );
    await expect(alert.getByRole("link", { name: "email" })).toHaveAttribute("href", /^mailto:/);
    // El formulario conserva lo escrito.
    await expect(page.getByLabel("Nombre", { exact: true })).toHaveValue("Ana Pérez");
    expect(await seriousViolations(page)).toEqual([]);
  });

  test("contacto: limite de envios (429) bloquea el boton y avisa cuanto esperar", async ({
    page,
    smartpropUrl,
  }) => {
    await stubTurnstile(page, TOKENS.limited);
    await page.goto(`${smartpropUrl}/contacto`);
    await fillForm(page);
    await page.getByRole("button", { name: "Enviar consulta" }).click();
    await expect(page.locator("form").getByRole("alert")).toContainText("en 2 minutos");
    await expect(page.getByRole("button", { name: "Enviar consulta" })).toBeDisabled();
  });

  test("contacto: honeypot lleno da exito simulado (el servidor no revela el filtro)", async ({
    page,
    smartpropUrl,
  }) => {
    await stubTurnstile(page, TOKENS.unavailable);
    await page.goto(`${smartpropUrl}/contacto`);
    await fillForm(page);
    // Un bot completa el campo oculto; una persona no puede llegar a el.
    await page.locator("#inquiry-website").fill("http://spam.example", { force: true });
    await page.getByRole("button", { name: "Enviar consulta" }).click();
    await expect(page.getByText("¡Gracias! Recibimos tu consulta.")).toBeVisible();
  });

  test("accesibilidad: sin violaciones graves y sin desborde a 375 px en cada pagina", async ({
    page,
    smartpropUrl,
  }) => {
    for (const width of [1280, 375]) {
      await page.setViewportSize({ width, height: 800 });
      for (const path of PAGES) {
        await page.goto(`${smartpropUrl}${path}`);
        expect(await seriousViolations(page), `${path} @${width}`).toEqual([]);
        expect(await hasHorizontalOverflow(page), `${path} @${width} desborda`).toBe(false);
      }
    }
  });

  test("teclado: el foco es visible y el formulario se puede completar sin mouse", async ({
    page,
    smartpropUrl,
  }) => {
    await stubTurnstile(page);
    await page.goto(`${smartpropUrl}/contacto`);
    await page.keyboard.press("Tab"); // enlace "Saltar al contenido"
    await expect(page.getByRole("link", { name: "Saltar al contenido" })).toBeFocused();
    await page.getByLabel("Nombre", { exact: true }).focus();
    const outline = await page
      .getByLabel("Nombre")
      .evaluate((el) => getComputedStyle(el).outlineStyle);
    expect(outline).not.toBe("none");
    await page.keyboard.type("Ana Pérez");
    await page.keyboard.press("Tab");
    await page.keyboard.type("ana@example.com");
    await page.keyboard.press("Tab"); // telefono
    await page.keyboard.press("Tab"); // consulta
    await page.keyboard.type("Quiero conocer SmartProp para mi inmobiliaria");
    await page.keyboard.press("Tab"); // el honeypot se saltea: sigue el consentimiento
    await expect(page.getByRole("checkbox")).toBeFocused();
    await page.keyboard.press("Space");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Enviar consulta" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByText("¡Gracias! Recibimos tu consulta.")).toBeVisible();
  });

  test("sin cookies ni storage de analitica tras recorrer el sitio", async ({
    page,
    context,
    smartpropUrl,
  }) => {
    await stubTurnstile(page);
    for (const path of PAGES) await page.goto(`${smartpropUrl}${path}`);
    expect(await context.cookies()).toEqual([]);
    const storage = await page.evaluate(() => ({
      local: window.localStorage.length,
      session: window.sessionStorage.length,
    }));
    expect(storage).toEqual({ local: 0, session: 0 });
    await expect(page.getByText(/cookies/i)).toHaveCount(0);
  });
});
