import type { Page } from "@playwright/test";
import { SCOPES } from "../../../apps/api/src/modules/auth/auth.config.js";
import { hashToken } from "../../../apps/api/src/shared/crypto/index.js";
import { hashRateLimitKey } from "../../../apps/api/src/shared/ratelimit/rate-limiter.js";
import { expect, test } from "../fixtures";
import { envelope } from "../support/api";
import type { TestDb } from "../support/db";
import { totpFor } from "../support/totp";
import type { World } from "../support/world";
import {
  clickAndWaitAction,
  cookiesByName,
  liveSessionCookies,
  loginForm,
  submitLogin,
  TEXT,
  waitForHydration,
} from "../support/ui";

/**
 * E2E-04 · L12 rama superadmin: contraseña → 2FA obligatorio → /admin.
 *
 * Hay UN superadmin y su 2FA es monotono (cada codigo sirve una vez y el paso debe ser mayor que el ultimo
 * aceptado), asi que estas pruebas corren una detras de otra en este archivo (`mode: "default"` desactiva
 * el paralelismo dentro del archivo) y, antes y despues de cada una, se deja `totpLastStep` en NULL y se
 * borran los contadores de rate limit del 2FA del superadmin. No se espera ningun intervalo de tiempo:
 * los codigos se calculan con el secreto sembrado.
 */
test.describe.configure({ mode: "default" });

async function resetSuperadminState(db: TestDb, world: World): Promise<void> {
  const { id } = world.superadmin;
  await db.exec(`UPDATE "User" SET "totpLastStep" = NULL WHERE "id" = $1`, [id]);
  const keys = [SCOPES.twoFactorUser, SCOPES.twoFactorFailures, SCOPES.twoFactorLock].map((scope) =>
    hashRateLimitKey(world.secrets.rateLimitSalt, scope, id),
  );
  await db.exec(`DELETE FROM "LoginRateLimit" WHERE "keyHash" = ANY($1::text[])`, [keys]);
}

test.beforeEach(async ({ db, world }) => {
  await resetSuperadminState(db, world);
});
test.afterEach(async ({ db, world }) => {
  await resetSuperadminState(db, world);
});

const auditCount = (db: TestDb, userId: string, action: string): Promise<number> =>
  db.count(
    `SELECT 1 FROM "AuditLog" WHERE "userId" = $1 AND "action" = $2 AND "tenantId" IS NULL`,
    [userId, action],
  );

/** Paso 1 (contraseña) hasta la pantalla 2FA ya hidratada. */
async function toTwoFactorScreen(page: Page, smartpropUrl: string, world: World): Promise<void> {
  await submitLogin(page, smartpropUrl, world.superadmin.email, world.password);
  await expect(page).toHaveURL(`${smartpropUrl}/ingresar/2fa`);
  await waitForHydration(page);
}

/** Escribe un codigo y lo envia; vuelve cuando la Server Action respondio. */
async function sendCode(page: Page, code: string): Promise<void> {
  await page.getByLabel("Código de verificación").fill(code);
  await clickAndWaitAction(page, page.getByRole("button", { name: "Verificar" }));
}

test.describe("E2E-04 · login del superadmin con 2FA", () => {
  test("E2E-04 · L12 · superadmin: contraseña → pantalla 2FA (todavía sin sesión) → código correcto → /admin", async ({
    page,
    world,
    db,
    smartpropUrl,
    context,
  }) => {
    const { B } = world.tenants;
    const beforeB = await db.fingerprint(B.id);
    const loginsBefore = await auditCount(db, world.superadmin.id, "auth.superadmin_login");

    await toTwoFactorScreen(page, smartpropUrl, world);
    await expect(page.getByRole("heading", { name: "Verificación en dos pasos" })).toBeVisible();
    // Prototipo P0, estado "2FA superadmin": campo de codigo numerico de 6 digitos y boton Verificar.
    const code = page.getByLabel("Código de verificación");
    await expect(code).toHaveAttribute("inputmode", "numeric");
    await expect(code).toHaveAttribute("autocomplete", "one-time-code");
    await expect(page.getByRole("button", { name: "Verificar" })).toBeVisible();

    // Solo el desafio: ni tokens ni acceso al backoffice todavia.
    const challengeJar = await cookiesByName(context);
    expect(challengeJar.sp_2fa).toMatchObject({ httpOnly: true, secure: true, sameSite: "Lax" });
    expect(challengeJar.sp_access).toBeUndefined();
    expect(challengeJar.sp_refresh).toBeUndefined();
    await page.goto(`${smartpropUrl}/admin`);
    await expect(page).toHaveURL(/\/smartprop\/ingresar\?next=%2Fadmin$/);
    await page.goto(`${smartpropUrl}/ingresar/2fa`);
    await waitForHydration(page);

    await sendCode(page, totpFor(world.superadmin.totpSecretBase32));
    await expect(page).toHaveURL(`${smartpropUrl}/admin`);
    await expect(page.getByRole("heading", { name: "Inmobiliarias" })).toBeVisible();
    await expect(page.locator("header")).toContainText("Backoffice");
    await expect(page.locator("header")).toContainText("Superadmin");

    const jar = await cookiesByName(context);
    for (const name of ["sp_access", "sp_refresh"]) {
      expect(jar[name], name).toMatchObject({ httpOnly: true, secure: true, sameSite: "Lax" });
    }
    expect(await liveSessionCookies(context)).not.toContain("sp_2fa");
    const exposed = await page.evaluate(() => ({
      local: { ...localStorage },
      session: { ...sessionStorage },
      cookie: document.cookie,
    }));
    expect(exposed).toEqual({ local: {}, session: {}, cookie: "" });

    // Efecto en datos: sesion sin tenant con la marca de 2FA, y su auditoria (sin tenant, sin codigo).
    const session = await db.one<{ tenantId: string | null; mfa: Date | null }>(
      `SELECT "tenantId","mfaVerifiedAt" AS mfa FROM "RefreshToken" WHERE "tokenHash" = $1`,
      [hashToken(jar.sp_refresh!.value)],
    );
    expect(session.tenantId).toBeNull();
    expect(session.mfa).not.toBeNull();
    expect(await auditCount(db, world.superadmin.id, "auth.2fa_succeeded")).toBeGreaterThan(0);
    expect(await auditCount(db, world.superadmin.id, "auth.superadmin_login")).toBe(
      loginsBefore + 1,
    );
    // El superadmin no toca a ningun tenant: ninguna auditoria suya lleva tenantId, y B no cambia. (A se
    // modifica en paralelo por otras pruebas, asi que solo se mira lo que este usuario escribio.)
    expect(
      await db.count(`SELECT 1 FROM "AuditLog" WHERE "userId" = $1 AND "tenantId" IS NOT NULL`, [
        world.superadmin.id,
      ]),
    ).toBe(0);
    expect(await db.fingerprint(B.id)).toBe(beforeB);
  });

  test("E2E-04 · L12 · código incorrecto: mensaje genérico, desafío nuevo para reintentar y luego entra", async ({
    page,
    world,
    db,
    smartpropUrl,
    context,
  }) => {
    const { B } = world.tenants;
    const beforeB = await db.fingerprint(B.id);
    const failedBefore = await auditCount(db, world.superadmin.id, "auth.2fa_failed");
    const secret = world.superadmin.totpSecretBase32;

    await toTwoFactorScreen(page, smartpropUrl, world);
    const firstChallenge = (await cookiesByName(context)).sp_2fa!.value;

    // 5 pasos de distancia: fuera de la ventana de +-1 paso que acepta la API.
    await sendCode(page, totpFor(secret, 5));
    await expect(loginForm(page).alert).toContainText(TEXT.invalidCode);
    await expect(page).toHaveURL(`${smartpropUrl}/ingresar/2fa`);
    expect(await liveSessionCookies(context)).toEqual(["sp_2fa"]);
    // Cada desafio sirve para UN intento: la respuesta trae uno nuevo para reintentar sin la contraseña.
    const retryChallenge = (await cookiesByName(context)).sp_2fa!.value;
    expect(retryChallenge).not.toBe(firstChallenge);
    expect(await auditCount(db, world.superadmin.id, "auth.2fa_failed")).toBe(failedBefore + 1);
    await expect(page.getByLabel("Código de verificación")).toHaveValue("");

    await sendCode(page, totpFor(secret));
    await expect(page).toHaveURL(`${smartpropUrl}/admin`);
    expect(await db.fingerprint(B.id)).toBe(beforeB);
  });

  test("E2E-04 · L12 · un código ya usado no sirve de nuevo, aunque siga dentro de su ventana", async ({
    page,
    world,
    smartpropUrl,
    context,
  }) => {
    const secret = world.superadmin.totpSecretBase32;
    const used = totpFor(secret);
    await toTwoFactorScreen(page, smartpropUrl, world);
    await sendCode(page, used);
    await expect(page).toHaveURL(`${smartpropUrl}/admin`);
    await clickAndWaitAction(page, page.getByRole("button", { name: "Cerrar sesión" }));
    await expect(page).toHaveURL(/\/smartprop\/ingresar$/);
    expect(await liveSessionCookies(context)).toEqual([]);

    // Segundo login: el MISMO codigo (mismo paso) es rechazado con el mensaje generico...
    await toTwoFactorScreen(page, smartpropUrl, world);
    await sendCode(page, used);
    await expect(loginForm(page).alert).toContainText(TEXT.invalidCode);
    expect(await liveSessionCookies(context)).toEqual(["sp_2fa"]);
    // ...y uno de un paso posterior (dentro de la ventana) si entra.
    await sendCode(page, totpFor(secret, 1));
    await expect(page).toHaveURL(`${smartpropUrl}/admin`);
  });

  test("E2E-04 · L12 · sin desafío pendiente la pantalla 2FA vuelve al primer paso con aviso", async ({
    page,
    smartpropUrl,
  }) => {
    await page.goto(`${smartpropUrl}/ingresar/2fa`);
    await expect(page).toHaveURL(`${smartpropUrl}/ingresar?aviso=two-factor-expired`);
    await expect(loginForm(page).alert).toHaveText(
      "La verificación venció. Volvé a ingresar con tu email y contraseña.",
    );
  });

  test("E2E-04 · L12 · rol equivocado: superadmin → /panel redirige a /admin; su token no sirve en la API del panel (403)", async ({
    page,
    world,
    api,
    smartpropUrl,
    context,
  }) => {
    await toTwoFactorScreen(page, smartpropUrl, world);
    await sendCode(page, totpFor(world.superadmin.totpSecretBase32));
    await expect(page).toHaveURL(`${smartpropUrl}/admin`);

    await page.goto(`${smartpropUrl}/panel`);
    await expect(page).toHaveURL(`${smartpropUrl}/admin`);
    await page.goto(`${smartpropUrl}/panel/suscripcion`);
    await expect(page).toHaveURL(`${smartpropUrl}/admin`);
    // Con sesion de superadmin vigente, el login tampoco muestra el formulario.
    await page.goto(`${smartpropUrl}/ingresar`);
    await expect(page).toHaveURL(`${smartpropUrl}/admin`);

    // L01 · 403 de audiencia: el access token del backoffice (aud admin) no abre rutas del panel.
    const access = (await cookiesByName(context)).sp_access!.value;
    const denied = await api.get("/api/v1/users", { token: access });
    expect(denied.status).toBe(403);
    expect(envelope(denied).status).toBe("fail");
  });

  test("E2E-04 · L12 · rate limit del 2FA (API): el intento siguiente a los permitidos da 429 con Retry-After y ni el código correcto entra", async ({
    world,
    db,
    api,
  }) => {
    const sessions = (): Promise<number> =>
      db.count(`SELECT 1 FROM "RefreshToken" WHERE "userId" = $1`, [world.superadmin.id]);
    const sessionsBefore = await sessions();
    const wrong = totpFor(world.superadmin.totpSecretBase32, 5);
    let challenge = (await api.login(world.superadmin.email, world.password)).challenge;
    expect(challenge).not.toBe("");

    // 5 intentos por ventana deslizante de 5 min (D21.2: contador ponderado de dos ventanas). Con 5 intentos o
    // menos el peso nunca pasa del limite, asi que el bloqueo no llega antes del 6.o; si los intentos cruzan
    // un borde de ventana, los anteriores pesan casi enteros y el bloqueo llega en el 6.o o poco despues.
    let lockedAt = 0;
    for (let attempt = 1; attempt <= 12 && lockedAt === 0; attempt += 1) {
      const result = await api.post("/api/v1/auth/login/2fa", {
        cookie: `sp_2fa=${challenge}`,
        data: { code: wrong },
      });
      if (result.status === 429) {
        lockedAt = attempt;
        expect(Number(result.headers["retry-after"])).toBeGreaterThan(0);
        expect(envelope(result).code).toBe("RATE_LIMITED");
        continue;
      }
      expect(result.status).toBe(401);
      // Cada fallo entrega un desafio NUEVO para reintentar.
      expect(result.setCookies.sp_2fa?.value).toBeTruthy();
      expect(result.setCookies.sp_2fa?.value).not.toBe(challenge);
      challenge = result.setCookies.sp_2fa!.value;
    }
    expect(lockedAt).toBeGreaterThanOrEqual(6);

    // Bloqueado: con un desafio nuevo, ni el codigo CORRECTO entra, y no se abrio ninguna sesion.
    const fresh = (await api.login(world.superadmin.email, world.password)).challenge;
    const blocked = await api.post("/api/v1/auth/login/2fa", {
      cookie: `sp_2fa=${fresh}`,
      data: { code: totpFor(world.superadmin.totpSecretBase32) },
    });
    expect(blocked.status).toBe(429);
    expect(blocked.setCookies.sp_access).toBeUndefined();
    expect(await sessions()).toBe(sessionsBefore);
  });

  test("E2E-04 · L12 · rate limit del 2FA (UI): el aviso 'Demasiados intentos' se queda en pantalla con el botón deshabilitado", async ({
    page,
    world,
    smartpropUrl,
  }) => {
    // La API contesta 429 y BORRA el desafio: la pantalla se queda en /ingresar/2fa gracias a la marca
    // `sp_2fa_lock` (prototipo P0 "Bloqueo temporal", L12 B1) y no cae en "La verificacion vencio".
    await toTwoFactorScreen(page, smartpropUrl, world);
    const form = loginForm(page);
    for (let attempt = 1; attempt <= 12; attempt += 1) {
      if (!page.url().endsWith("/ingresar/2fa")) break;
      await sendCode(page, totpFor(world.superadmin.totpSecretBase32, 5));
      // La alerta se vacia al enviar y se vuelve a llenar al responder.
      await expect(form.alert).toHaveText(/\S/);
      if ((await form.alert.innerText()).startsWith(TEXT.lockedPrefix)) break;
    }
    // Se espera a que la pagina se asiente (la Server Action refresca la ruta y puede redirigir).
    await page
      .waitForURL((url) => !url.pathname.endsWith("/ingresar/2fa"), { timeout: 3_000 })
      .catch(() => undefined);
    await expect(page).toHaveURL(`${smartpropUrl}/ingresar/2fa`);
    await expect(form.alert).toContainText(TEXT.lockedPrefix);
    await expect(form.alert).toContainText(/Probá de nuevo en \d+ (segundos?|minutos?|horas?)/);
    await expect(form.alert).not.toContainText("venció");
    await expect(page.getByRole("button", { name: "Verificar" })).toBeDisabled();
    // Recargar (el desafio ya no existe) conserva el aviso: la marca del bloqueo sigue vigente.
    await page.reload();
    await expect(page).toHaveURL(`${smartpropUrl}/ingresar/2fa`);
    await expect(form.alert).toContainText(TEXT.lockedPrefix);
    await expect(page.getByRole("button", { name: "Verificar" })).toBeDisabled();
  });

  test("E2E-04 · L12 · contraseña incorrecta de la cuenta de superadmin: mismo 401 genérico, sin desafío y con auditoría", async ({
    page,
    world,
    db,
    smartpropUrl,
    context,
  }) => {
    const before = await auditCount(db, world.superadmin.id, "auth.superadmin_login_failed");
    await submitLogin(page, smartpropUrl, world.superadmin.email, `${world.password}x`);
    await expect(loginForm(page).alert).toHaveText(TEXT.invalidCredentials);
    expect(await liveSessionCookies(context)).toEqual([]);
    expect(await auditCount(db, world.superadmin.id, "auth.superadmin_login_failed")).toBe(
      before + 1,
    );
  });
});
