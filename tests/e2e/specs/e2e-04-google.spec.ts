import type { Page } from "@playwright/test";
import { TEST_KEYS } from "../../../infra/fakes/src/services.js";
import { URLS } from "../environment";
import { expect, test } from "../fixtures";
import { hasHorizontalOverflow, seriousViolations } from "../support/axe";
import { liveSessionCookies, openHydrated } from "../support/ui";

/**
 * E2E-04 · UC-04 · L12 · D28 (inicio de sesion con Google). La API es la REAL (`GoogleOidcProvider`) apuntada al proveedor
 * OIDC falso del servidor de fakes: la firma RS256, `iss`, `aud`, `exp`, `nonce` y el PKCE se validan de verdad. Ningun
 * servicio externo. Cada escenario usa su propia cuenta de A (`extras.google*`); B no cambia.
 *
 * Seriales: los defectos del `id_token` que inyecta el fake son una cola global y las cuentas que ofrece su pantalla
 * tambien. Solo este archivo usa Google.
 */
test.describe.configure({ mode: "serial" });

/** Enlace del panel con el ticket (la API redirige ahi tras validar a Google). */
const TICKET_URL = /\/smartprop\/sesion\/google\?ticket=/;

const GENERIC_ERROR = "No pudimos iniciar sesión con Google";

interface FakeAccount {
  sub: string;
  email: string;
  name: string;
  emailVerified?: boolean;
}

async function offerAccounts(accounts: FakeAccount[]): Promise<void> {
  const res = await fetch(`${URLS.fakes}/google/__control/accounts`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ accounts }),
  });
  expect(res.status).toBe(200);
}

async function injectTokenFault(fault: string): Promise<void> {
  const res = await fetch(`${URLS.fakes}/google/__control/token-fault`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fault }),
  });
  expect(res.status).toBe(201);
}

/** Abre el login, hace clic en «Continuar con Google» y elige la cuenta en la pantalla del proveedor falso. */
async function continueWithGoogle(page: Page, smartpropUrl: string, account: FakeAccount) {
  await openHydrated(page, `${smartpropUrl}/ingresar`);
  await page.getByRole("link", { name: "Continuar con Google" }).click();
  await expect(page).toHaveURL(new RegExp(`^${URLS.fakes}/google/authorize`));
  await expect(page.getByRole("heading", { name: "Elegir una cuenta" })).toBeVisible();
  await page.getByRole("button", { name: new RegExp(account.email.replace(/\./g, "\\.")) }).click();
}

const googleSubOf = async (
  db: { one: <T extends object>(sql: string, params?: unknown[]) => Promise<T> },
  userId: string,
) =>
  (
    await db.one<{ googleSub: string | null }>(`SELECT "googleSub" FROM "User" WHERE "id" = $1`, [
      userId,
    ])
  ).googleSub;

test.describe("E2E-04 · D28 · inicio de sesion con Google", () => {
  test("E2E-04 · D28 · L12 · cuenta existente: Google lleva al panel con la misma sesion y vincula el sub", async ({
    page,
    context,
    world,
    db,
    smartpropUrl,
  }) => {
    const { A, B } = world.tenants;
    const user = A.extras.google!;
    const account: FakeAccount = {
      sub: "e2e-sub-google-1",
      email: user.email,
      name: "Google Alfa",
    };
    await offerAccounts([account]);
    const beforeB = await db.fingerprint(B.id);

    // El boton esta, debajo del formulario y con el separador "o", sin violaciones graves y sin desborde en movil.
    await openHydrated(page, `${smartpropUrl}/ingresar`);
    const button = page.getByRole("link", { name: "Continuar con Google" });
    await expect(button).toBeVisible();
    await expect(page.getByRole("separator")).toHaveText("o");
    expect(await seriousViolations(page)).toEqual([]);
    await page.setViewportSize({ width: 375, height: 812 });
    expect(await hasHorizontalOverflow(page)).toBe(false);
    await page.setViewportSize({ width: 1280, height: 800 });

    await continueWithGoogle(page, smartpropUrl, account);
    await page.waitForURL(/\/smartprop\/panel/);
    expect(await liveSessionCookies(context)).toEqual(
      expect.arrayContaining(["sp_access", "sp_refresh", "sp_profile"]),
    );

    // Efecto en datos: el sub vinculado, la sesion en A y la auditoria con el metodo (sin email ni sub).
    expect(await googleSubOf(db, user.id)).toBe(account.sub);
    expect(await db.count(`SELECT 1 FROM "RefreshToken" WHERE "userId" = $1`, [user.id])).toBe(1);
    const audit = await db.rows<{ action: string; after: unknown }>(
      `SELECT "action", "after" FROM "AuditLog" WHERE "userId" = $1 AND "action" LIKE 'auth.%'`,
      [user.id],
    );
    expect(audit.map((row) => row.action)).toEqual(
      expect.arrayContaining(["auth.google_linked", "auth.login"]),
    );
    expect(JSON.stringify(audit)).not.toContain(user.email);
    expect(JSON.stringify(audit)).not.toContain(account.sub);
    expect(await db.fingerprint(B.id)).toBe(beforeB);

    // Una segunda vez entra con el mismo sub (sin sesion previa).
    await context.clearCookies();
    await continueWithGoogle(page, smartpropUrl, account);
    await page.waitForURL(/\/smartprop\/panel/);
  });

  test("E2E-04 · D28 · cuenta de Google sin usuario en SmartProp: mensaje generico, sin sesion y sin alta", async ({
    page,
    context,
    world,
    db,
    smartpropUrl,
  }) => {
    const { B } = world.tenants;
    const stranger: FakeAccount = {
      sub: "e2e-sub-desconocido",
      email: "desconocido.google@example.com",
      name: "Persona Desconocida",
    };
    await offerAccounts([stranger]);
    const beforeB = await db.fingerprint(B.id);
    const users = await db.count(`SELECT 1 FROM "User"`);

    await continueWithGoogle(page, smartpropUrl, stranger);
    await expect(page).toHaveURL(/\/smartprop\/ingresar\?error=google$/);
    await expect(page.getByRole("alert").filter({ hasText: GENERIC_ERROR })).toBeVisible();
    expect(await liveSessionCookies(context)).toEqual([]);
    expect(await db.count(`SELECT 1 FROM "User"`)).toBe(users);
    expect(await db.fingerprint(B.id)).toBe(beforeB);
  });

  test("E2E-04 · D28 · superadmin: no entra por Google (mismo mensaje generico, nada vinculado)", async ({
    page,
    context,
    world,
    db,
    smartpropUrl,
  }) => {
    const root: FakeAccount = {
      sub: "e2e-sub-root",
      email: world.superadmin.email,
      name: "Superadmin",
    };
    await offerAccounts([root]);
    await continueWithGoogle(page, smartpropUrl, root);
    await expect(page).toHaveURL(/\/smartprop\/ingresar\?error=google$/);
    await expect(page.getByRole("alert").filter({ hasText: GENERIC_ERROR })).toBeVisible();
    expect(await liveSessionCookies(context)).toEqual([]);
    expect(await googleSubOf(db, world.superadmin.id)).toBeNull();
  });

  test("E2E-04 · D28 · sub distinto en una cuenta ya vinculada: rechazo generico y el vinculo no cambia", async ({
    page,
    context,
    world,
    db,
    smartpropUrl,
  }) => {
    const user = world.tenants.A.extras.googleMismatch!;
    await db.exec(`UPDATE "User" SET "googleSub" = 'e2e-sub-original' WHERE "id" = $1`, [user.id]);
    const impostor: FakeAccount = {
      sub: "e2e-sub-impostor",
      email: user.email,
      name: "Otro Dueño",
    };
    await offerAccounts([impostor]);

    await continueWithGoogle(page, smartpropUrl, impostor);
    await expect(page).toHaveURL(/\/smartprop\/ingresar\?error=google$/);
    await expect(page.getByRole("alert").filter({ hasText: GENERIC_ERROR })).toBeVisible();
    expect(await liveSessionCookies(context)).toEqual([]);
    expect(await googleSubOf(db, user.id)).toBe("e2e-sub-original");
    expect(await db.count(`SELECT 1 FROM "RefreshToken" WHERE "userId" = $1`, [user.id])).toBe(0);
  });

  test("E2E-04 · D28 · email sin verificar en Google: rechazo generico", async ({
    page,
    world,
    db,
    smartpropUrl,
  }) => {
    const user = world.tenants.A.extras.googleFault!;
    const account: FakeAccount = {
      sub: "e2e-sub-sinverificar",
      email: user.email,
      name: "Sin Verificar",
      emailVerified: false,
    };
    await offerAccounts([account]);
    await continueWithGoogle(page, smartpropUrl, account);
    await expect(page).toHaveURL(/\/smartprop\/ingresar\?error=google$/);
    expect(await googleSubOf(db, user.id)).toBeNull();
  });

  for (const fault of ["bad_signature", "wrong_nonce", "wrong_audience", "expired"]) {
    test(`E2E-04 · D28 · id_token con ${fault}: la API lo rechaza con el mensaje generico y no vincula nada`, async ({
      page,
      context,
      world,
      db,
      smartpropUrl,
    }) => {
      const user = world.tenants.A.extras.googleFault!;
      const account: FakeAccount = {
        sub: `e2e-sub-${fault}`,
        email: user.email,
        name: "Con Falla",
      };
      await offerAccounts([account]);
      await injectTokenFault(fault);

      await continueWithGoogle(page, smartpropUrl, account);
      await expect(page).toHaveURL(/\/smartprop\/ingresar\?error=google$/);
      await expect(page.getByRole("alert").filter({ hasText: GENERIC_ERROR })).toBeVisible();
      expect(await liveSessionCookies(context)).toEqual([]);
      expect(await googleSubOf(db, user.id)).toBeNull();
    });
  }

  test("E2E-04 · D28 · cancelar en Google vuelve al login con el mensaje generico", async ({
    page,
    smartpropUrl,
  }) => {
    await openHydrated(page, `${smartpropUrl}/ingresar`);
    await page.getByRole("link", { name: "Continuar con Google" }).click();
    await page.getByRole("button", { name: "Cancelar" }).click();
    await expect(page).toHaveURL(/\/smartprop\/ingresar\?error=google$/);
    await expect(page.getByRole("alert").filter({ hasText: GENERIC_ERROR })).toBeVisible();
  });

  test("E2E-04 · D28 · el ticket del panel es de un solo uso: repetirlo (sin su binding) no abre otra sesion", async ({
    page,
    world,
    db,
    smartpropUrl,
    playwright,
  }) => {
    const user = world.tenants.A.extras.googleTicket!;
    const account: FakeAccount = { sub: "e2e-sub-ticket", email: user.email, name: "Con Ticket" };
    await offerAccounts([account]);
    const seen: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/smartprop/sesion/google?ticket=")) seen.push(request.url());
    });

    await continueWithGoogle(page, smartpropUrl, account);
    await page.waitForURL(/\/smartprop\/panel/);
    expect(seen).toHaveLength(1);
    // Una sola sesion, y repetir el mismo enlace (otro navegador, sin cookies) va al error generico.
    const sessions = await db.count(`SELECT 1 FROM "RefreshToken" WHERE "userId" = $1`, [user.id]);
    expect(sessions).toBe(1);
    const stranger = await playwright.request.newContext();
    const replay = await stranger.get(seen[0]!, { maxRedirects: 0 });
    expect(replay.status()).toBe(307);
    expect(replay.headers()["location"]).toMatch(/\/smartprop\/ingresar\?error=google$/);
    expect(replay.headers()["set-cookie"] ?? "").not.toContain("sp_access");
    expect(await db.count(`SELECT 1 FROM "RefreshToken" WHERE "userId" = $1`, [user.id])).toBe(
      sessions,
    );
    await stranger.dispose();
  });

  test("E2E-04 · D28 · login CSRF: el ticket de un navegador canjeado desde OTRO navegador falla (con o sin binding propio) y la victima aun puede canjearlo", async ({
    page,
    browser,
    world,
    db,
    smartpropUrl,
  }) => {
    const user = world.tenants.A.extras.googleBinding!;
    const account: FakeAccount = { sub: "e2e-sub-binding", email: user.email, name: "Con Binding" };
    await offerAccounts([account]);

    // La victima recorre el flujo en SU navegador hasta el ticket, pero SIN canjearlo: el navegador no sigue la ultima
    // redireccion (las llamadas van por el `request` del mismo contexto, con SUS cookies `sp_google_bind` y `sp_google`).
    await openHydrated(page, `${smartpropUrl}/ingresar`);
    await page.getByRole("link", { name: "Continuar con Google" }).click();
    await expect(page).toHaveURL(new RegExp(`^${URLS.fakes}/google/authorize`));
    const choose = new URL(page.url().replace("/authorize", "/choose"));
    choose.searchParams.set("account", account.email);
    const chosen = await page.context().request.get(choose.toString(), { maxRedirects: 0 });
    const callback = await page
      .context()
      .request.get(chosen.headers()["location"]!, { maxRedirects: 0 });
    const stolen = callback.headers()["location"]!;
    expect(stolen).toMatch(TICKET_URL);
    expect(await db.count(`SELECT 1 FROM "RefreshToken" WHERE "userId" = $1`, [user.id])).toBe(0);

    // (a) Otro navegador SIN binding (el atacante le pasa el enlace a otra persona): falla sin sesion.
    const bystander = await browser.newContext();
    const bystanderPage = await bystander.newPage();
    await bystanderPage.goto(stolen);
    await expect(bystanderPage).toHaveURL(/\/smartprop\/ingresar\?error=google$/);
    expect(await liveSessionCookies(bystander)).toEqual([]);

    // (b) Otro navegador CON su propio binding (el atacante inicio su flujo): el binding no coincide, falla sin sesion.
    const attacker = await browser.newContext();
    const attackerPage = await attacker.newPage();
    await attackerPage.goto(`${smartpropUrl}/sesion/google/inicio`); // fija SU binding y llega al Google falso
    await expect(attackerPage).toHaveURL(new RegExp(`^${URLS.fakes}/google/authorize`));
    await attackerPage.goto(stolen);
    await expect(attackerPage).toHaveURL(/\/smartprop\/ingresar\?error=google$/);
    expect(await liveSessionCookies(attacker)).toEqual([]);
    expect(await db.count(`SELECT 1 FROM "RefreshToken" WHERE "userId" = $1`, [user.id])).toBe(0);

    // El ticket de la victima no se quemo: en SU navegador (con SU binding) abre la sesion.
    await page.goto(stolen);
    await page.waitForURL(/\/smartprop\/panel/);
    expect(await db.count(`SELECT 1 FROM "RefreshToken" WHERE "userId" = $1`, [user.id])).toBe(1);
    await bystander.close();
    await attacker.close();
  });

  test("E2E-04 · D28 · sin configuracion de Google: providers dice false y el inicio responde 404 (el panel no muestra el boton)", async ({
    apiUrl,
  }) => {
    // `api`: la API SIN variables de Google. El panel solo muestra el boton si providers dice `true`.
    const providers = await fetch(`${apiUrl}/api/v1/auth/providers`);
    expect(providers.status).toBe(200);
    expect(await providers.json()).toMatchObject({ status: "success", data: { google: false } });
    const start = await fetch(`${apiUrl}/api/v1/auth/google/start`, { redirect: "manual" });
    expect(start.status).toBe(404);
    const callback = await fetch(`${apiUrl}/api/v1/auth/google/callback?code=a&state=b`, {
      redirect: "manual",
    });
    expect(callback.status).toBe(404);
    // Y la API a la que habla el panel SI lo tiene; el secreto de prueba nunca sale en la respuesta.
    const enabled = await fetch(`${URLS.apiFeatures}/api/v1/auth/providers`);
    const text = await enabled.text();
    expect(JSON.parse(text)).toMatchObject({ data: { google: true } });
    expect(text).not.toContain(TEST_KEYS.googleClientSecret);
  });
});
