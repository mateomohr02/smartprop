import { randomBytes } from "node:crypto";
import { FORGOT_PASSWORD_MESSAGE } from "@smartprop/shared";
import type { Page } from "@playwright/test";
import { hashToken } from "../../../apps/api/src/shared/crypto/index.js";
import { expect, exclusiveWorker, test } from "../fixtures";
import { accountLink, mailCount, newestMailTo } from "../support/account-emails";
import { envelope } from "../support/api";
import { expectThemedHtml, publishedPrimary } from "../support/email-theme";
import { loginAs } from "../support/catalog";
import { issueResetToken } from "../support/tokens";
import {
  clickAndWaitAction,
  liveSessionCookies,
  mainAlert,
  openHydrated,
  submitLogin,
  TEXT,
  waitForHydration,
} from "../support/ui";

/**
 * E2E-04 (T8, RF-14, UC-11, D29) · recuperacion de contraseña e invitacion de usuarios, de punta a punta por la
 * interfaz y la API reales. El WORKER genera el token al enviar el email (el outbox solo lleva IDs, la base guarda el hash):
 * la prueba corre el worker (`runOnce`), LEE EL EMAIL EN MAILPIT y abre el enlace que trae, como lo haria la persona.
 * El unico atajo que queda es el token YA VENCIDO (`support/tokens.ts`): la API usa el reloj del sistema y el vencimiento
 * a los 30 minutos con reloj inyectado esta probado en integracion (`auth-email.int.test.ts`).
 */
test.describe.configure({ mode: "serial" });
exclusiveWorker();

const newPassword = (): string => `${randomBytes(12).toString("base64url")}9!`;

async function chooseNewPassword(page: Page, password: string, submit: RegExp): Promise<void> {
  await page.getByLabel("Contraseña nueva").fill(password);
  await page.getByLabel("Repetir contraseña").fill(password);
  await clickAndWaitAction(page, page.getByRole("button", { name: submit }));
}

test.describe("E2E-04 · recuperación de contraseña (T8)", () => {
  test("E2E-04 · T8 · olvidé mi contraseña: la respuesta es idéntica exista o no el email y el outbox solo lleva IDs", async ({
    page,
    world,
    db,
    smartpropUrl,
  }) => {
    const { A, B } = world.tenants;
    const user = A.extras.recovery!;
    const beforeB = await db.fingerprint(B.id);
    const resetJobs = (): Promise<number> =>
      db.count(
        `SELECT 1 FROM "OutboxJob" WHERE "tenantId" = $1 AND "payload"->>'template' = 'password_reset'`,
        [A.id],
      );
    const before = await resetJobs();

    const ask = async (email: string): Promise<void> => {
      await openHydrated(page, `${smartpropUrl}/recuperar`);
      await page.getByLabel("Email").fill(email);
      await clickAndWaitAction(page, page.getByRole("button", { name: "Enviar instrucciones" }));
      await expect(page.getByText(FORGOT_PASSWORD_MESSAGE)).toBeVisible();
    };

    // Email que no existe: misma respuesta, ningun trabajo en el outbox.
    await ask(`nadie.${Date.now()}@example.com`);
    expect(await resetJobs()).toBe(before);
    const unknownText = await page.locator("main").innerText();

    // Email que existe: la MISMA respuesta, y un trabajo con el ID del usuario (nunca el email ni un token).
    await ask(user.email);
    expect(await page.locator("main").innerText()).toBe(unknownText);
    expect(await resetJobs()).toBe(before + 1);
    const job = await db.one<{ payload: Record<string, unknown>; type: string; text: string }>(
      `SELECT "payload","type","payload"::text AS text FROM "OutboxJob"
       WHERE "tenantId" = $1 AND "payload"->>'template' = 'password_reset' AND "payload"->>'userId' = $2`,
      [A.id, user.id],
    );
    expect(job.type).toBe("email");
    expect(job.payload).toEqual({ template: "password_reset", userId: user.id });
    expect(job.text).not.toContain(user.email);
    expect(job.text.toLowerCase()).not.toContain("token");
    expect(await db.fingerprint(B.id)).toBe(beforeB);
  });

  test("E2E-04 · T8 · restablecer: el worker envía el enlace, token de un uso, cierra las demás sesiones, la contraseña vieja deja de servir y la nueva entra", async ({
    page,
    world,
    db,
    api,
    worker,
    smartpropUrl,
  }) => {
    const { A, B } = world.tenants;
    const user = A.extras.recovery!;
    const beforeB = await db.fingerprint(B.id);
    const fresh = newPassword();
    const bMailsBefore = {
      owner: await mailCount(B.owner.email),
      agent: await mailCount(B.agent!.email),
    };

    // Una sesion abierta antes del cambio.
    const old = await api.login(user.email, world.password);
    expect(old.result.status).toBe(200);

    // D29 · el pedido encola un trabajo con solo el ID; el token NO existe hasta que el worker envia el email.
    const delivered = await mailCount(user.email);
    expect(
      (await api.post("/api/v1/auth/password/forgot", { data: { email: user.email } })).status,
    ).toBe(200);
    await worker.runOnce({ tenantIds: [A.id] });
    const mail = await newestMailTo(user.email, delivered + 1);
    expect(mail.Subject).toBe("Restablecé tu contraseña de SmartProp");
    expect(mail.From.Address).toBe("avisos@smartprop.example.com");
    expectThemedHtml(mail.HTML, await publishedPrimary(db, A.id), { button: true });
    expect(mail.Text).toContain("30 minutos");
    const { url, token } = accountLink(mail, new URL(smartpropUrl).origin, "restablecer");

    // Solo el hash esta en la base (vence a los 30 min del reloj del worker); el token no esta en el outbox ni en la auditoria.
    const stored = await db.one<{ tokenHash: string; minutes: number }>(
      `SELECT "tokenHash", extract(epoch FROM ("expiresAt" - $2::timestamptz)) / 60 AS minutes
         FROM "PasswordResetToken" WHERE "userId" = $1 AND "usedAt" IS NULL ORDER BY "createdAt" DESC LIMIT 1`,
      [user.id, worker.clock.now().toISOString()],
    );
    expect(stored.tokenHash).toBe(hashToken(token));
    expect(Number(stored.minutes)).toBeGreaterThan(29);
    expect(Number(stored.minutes)).toBeLessThanOrEqual(30);
    expect(
      await db.count(`SELECT 1 FROM "OutboxJob" WHERE "payload"::text LIKE '%' || $1 || '%'`, [
        token,
      ]),
    ).toBe(0);
    expect(
      await db.count(
        `SELECT 1 FROM "AuditLog" WHERE "before"::text LIKE '%' || $1 || '%' OR "after"::text LIKE '%' || $1 || '%'`,
        [token],
      ),
    ).toBe(0);
    // Nada llego a los usuarios de B.
    expect(await mailCount(B.owner.email)).toBe(bMailsBefore.owner);
    expect(await mailCount(B.agent!.email)).toBe(bMailsBefore.agent);

    await page.goto(url);
    await waitForHydration(page);
    // El token se quita de la barra de direcciones y del historial apenas se lee.
    await expect(page).toHaveURL(`${smartpropUrl}/restablecer`);
    expect(await page.evaluate(() => window.location.href)).not.toContain(token);

    // Validacion del formulario: no coinciden / muy corta, sin llamar a la API.
    await page.getByLabel("Contraseña nueva").fill(fresh);
    await page.getByLabel("Repetir contraseña").fill(`${fresh}x`);
    await page.getByRole("button", { name: "Cambiar contraseña" }).click();
    await expect(page.getByText("Las contraseñas no coinciden")).toBeVisible();
    await page.getByLabel("Contraseña nueva").fill("corta");
    await page.getByLabel("Repetir contraseña").fill("corta");
    await page.getByRole("button", { name: "Cambiar contraseña" }).click();
    await expect(page.getByText("La contraseña debe tener al menos 10 caracteres")).toBeVisible();

    await chooseNewPassword(page, fresh, /Cambiar contraseña/);
    await expect(page.getByRole("status")).toContainText("Listo, cambiaste tu contraseña");

    // Efecto en datos: token usado, aviso por outbox (solo IDs) y auditoria. Se busca el token de ESTE email: la
    // prueba de "olvidé mi contraseña" corre en paralelo con el mismo usuario y su pedido puede dejar otro token
    // (el `runOnce` del worker procesa todos los trabajos pendientes de A).
    const row = await db.one<{ used: boolean }>(
      `SELECT "usedAt" IS NOT NULL AS used FROM "PasswordResetToken" WHERE "userId" = $1 AND "tokenHash" = $2`,
      [user.id, hashToken(token)],
    );
    expect(row.used).toBe(true);
    expect(
      await db.count(`SELECT 1 FROM "OutboxJob" WHERE "tenantId" = $1 AND "payload" = $2::jsonb`, [
        A.id,
        JSON.stringify({ template: "password_changed", userId: user.id }),
      ]),
    ).toBe(1);
    // D29 · el aviso de cambio de contraseña llega por email (sin token) cuando corre el worker.
    await worker.runOnce({ tenantIds: [A.id] });
    const notice = await newestMailTo(user.email, delivered + 2);
    expect(notice.Subject).toBe("Cambiaste tu contraseña de SmartProp");
    expect(notice.Text).not.toContain(token);
    expect(notice.Text).not.toContain("token=");
    expect(
      await db.count(
        `SELECT 1 FROM "AuditLog" WHERE "tenantId" = $1 AND "action" = 'auth.password_reset'`,
        [A.id],
      ),
    ).toBeGreaterThan(0);

    // La sesion anterior murio (refresh y access), la contraseña vieja ya no entra y la nueva si.
    expect(
      (await api.post("/api/v1/auth/refresh", { cookie: `sp_refresh=${old.refresh}` })).status,
    ).toBe(401);
    expect((await api.get("/api/v1/users", { token: old.access })).status).toBe(401);
    expect((await api.login(user.email, world.password)).result.status).toBe(401);

    await page.getByRole("link", { name: "Ingresar" }).click();
    await expect(page).toHaveURL(`${smartpropUrl}/ingresar?aviso=password-updated`);
    await expect(page.getByRole("status")).toHaveText(
      "Listo, cambiaste tu contraseña. Ingresá con la nueva.",
    );
    await submitLogin(page, smartpropUrl, user.email, fresh);
    await expect(page).toHaveURL(`${smartpropUrl}/panel`);

    // El mismo enlace no se puede usar dos veces.
    await page.context().clearCookies();
    await page.goto(`${smartpropUrl}/restablecer?token=${token}`);
    await waitForHydration(page);
    await chooseNewPassword(page, newPassword(), /Cambiar contraseña/);
    await expect(mainAlert(page)).toContainText(TEXT.invalidLink);
    expect(await db.fingerprint(B.id)).toBe(beforeB);
  });

  test("E2E-04 · T8 · restablecer: un token vencido o ausente no sirve", async ({
    page,
    world,
    db,
    smartpropUrl,
  }) => {
    const { A } = world.tenants;
    const user = A.extras.expired!;
    // Vencido (el plazo de 30 min se siembra ya cumplido: sin esperar).
    const expired = await issueResetToken(db, {
      tenantId: A.id,
      userId: user.id,
      expiresInMs: -60_000,
    });
    await page.goto(`${smartpropUrl}/restablecer?token=${expired}`);
    await waitForHydration(page);
    await chooseNewPassword(page, newPassword(), /Cambiar contraseña/);
    await expect(mainAlert(page)).toContainText(TEXT.invalidLink);
    await expect(page.getByRole("link", { name: "Pedir un enlace nuevo" })).toBeVisible();

    // Sin token en la URL: no hay formulario, solo el aviso.
    await page.goto(`${smartpropUrl}/restablecer`);
    await expect(mainAlert(page)).toContainText(TEXT.invalidLink);
    // La contraseña de esa cuenta no cambio.
    expect(await liveSessionCookies(page.context())).toEqual([]);
    await submitLogin(page, smartpropUrl, user.email, world.password);
    await expect(page).toHaveURL(`${smartpropUrl}/panel`);
  });
});

test.describe("E2E-04 · invitación de usuarios (RF-14, UC-11)", () => {
  test("E2E-04 · RF-14 · el dueño invita, el invitado acepta con su enlace de un uso y entra con el rol invitado", async ({
    page,
    world,
    db,
    api,
    worker,
    smartpropUrl,
  }) => {
    const { A, B } = world.tenants;
    const beforeB = await db.fingerprint(B.id);
    const email = `nora.nueva.${Date.now()}@example.com`;
    const bMailsBefore = { owner: await mailCount(B.owner.email), agent: 0 };
    // Sesion compartida del dueno de A (un login por vida del token, no uno por prueba): ver support/login-budget.ts.
    const owner = { access: await loginAs(api, world, A.owner) };

    const invited = await api.post("/api/v1/users", {
      token: owner.access,
      data: { email, name: "Nora Nueva", role: "agent" },
    });
    expect(invited.status).toBe(201);
    const invitation = envelope(invited).data as { id: string; email: string; role: string };
    expect(invitation).toMatchObject({ email, role: "agent" });

    // Outbox: un trabajo de email con el ID de la invitacion; ni el email ni el token estan en el.
    const job = await db.one<{ payload: Record<string, unknown>; text: string }>(
      `SELECT "payload","payload"::text AS text FROM "OutboxJob"
       WHERE "tenantId" = $1 AND "payload"->>'invitationId' = $2`,
      [A.id, invitation.id],
    );
    expect(job.payload).toEqual({ template: "user_invitation", invitationId: invitation.id });
    expect(job.text).not.toContain(email);

    // D29 · el token no existe hasta que el worker envia el email; se lee de Mailpit y solo el hash queda en la base.
    await worker.runOnce({ tenantIds: [A.id] });
    const mail = await newestMailTo(email);
    expect(mail.Subject).toBe("Te invitaron a SmartProp");
    expect(mail.From.Address).toBe("avisos@smartprop.example.com");
    expectThemedHtml(mail.HTML, await publishedPrimary(db, A.id), { button: true });
    expect(mail.Text).toContain("Hola, Nora Nueva:");
    expect(mail.Text).toContain(A.slug);
    expect(mail.Text).toContain("rol de agente");
    const { url, token } = accountLink(mail, new URL(smartpropUrl).origin, "invitacion");
    // D29 · el ENLACE vence a los 30 min; la INVITACION conserva su vigencia de dias.
    const stored = await db.one<{ tokenHash: string; minutes: number; inviteDays: number }>(
      `SELECT "tokenHash",
              extract(epoch FROM ("tokenExpiresAt" - $2::timestamptz)) / 60 AS minutes,
              extract(epoch FROM ("expiresAt" - $2::timestamptz)) / 86400 AS "inviteDays"
         FROM "Invitation" WHERE "id" = $1`,
      [invitation.id, worker.clock.now().toISOString()],
    );
    expect(Number(stored.inviteDays)).toBeGreaterThan(6);
    expect(stored.tokenHash).toBe(hashToken(token));
    expect(Number(stored.minutes)).toBeGreaterThan(29);
    expect(Number(stored.minutes)).toBeLessThanOrEqual(30);
    expect(
      await db.count(`SELECT 1 FROM "OutboxJob" WHERE "payload"::text LIKE '%' || $1 || '%'`, [
        token,
      ]),
    ).toBe(0);
    expect(await mailCount(B.owner.email)).toBe(bMailsBefore.owner);

    await page.goto(url);
    await waitForHydration(page);
    await expect(page).toHaveURL(`${smartpropUrl}/invitacion`);
    await expect(page.getByRole("heading", { name: "Te invitaron a SmartProp" })).toBeVisible();

    const password = newPassword();
    await chooseNewPassword(page, password, /Activar mi cuenta/);
    await expect(page.getByRole("status")).toContainText("Tu cuenta quedó activa.");
    // Aceptar NO abre sesion: despues se hace login.
    expect(await liveSessionCookies(page.context())).toEqual([]);

    const created = await db.one<{ tenantId: string; role: string; name: string; active: boolean }>(
      `SELECT "tenantId","role","name","isActive" AS active FROM "User" WHERE "emailNorm" = $1`,
      [email],
    );
    expect(created).toEqual({ tenantId: A.id, role: "agent", name: "Nora Nueva", active: true });
    expect(
      await db.count(`SELECT 1 FROM "Invitation" WHERE "id" = $1 AND "acceptedAt" IS NOT NULL`, [
        invitation.id,
      ]),
    ).toBe(1);

    await page.getByRole("link", { name: "Ingresar" }).click();
    await expect(page).toHaveURL(`${smartpropUrl}/ingresar?aviso=account-created`);
    await expect(page.getByRole("status")).toContainText("Tu cuenta quedó activa");
    await submitLogin(page, smartpropUrl, email, password);
    await expect(page).toHaveURL(`${smartpropUrl}/panel`);
    await expect(page.getByRole("heading", { name: "Hola, Nora" })).toBeVisible();
    await expect(page.locator("header")).toContainText("Agente");
    await expect(page.locator("header")).toContainText(A.slug);

    // El enlace es de un solo uso.
    await page.context().clearCookies();
    await page.goto(url);
    await waitForHydration(page);
    await chooseNewPassword(page, newPassword(), /Activar mi cuenta/);
    await expect(mainAlert(page)).toContainText(TEXT.invalidLink);
    expect(await db.fingerprint(B.id)).toBe(beforeB);
  });

  test("E2E-04 · D29 · reenviar la invitación invalida el enlace anterior: solo el último email sirve", async ({
    page,
    world,
    db,
    api,
    worker,
    smartpropUrl,
  }) => {
    const { A, B } = world.tenants;
    const beforeB = await db.fingerprint(B.id);
    const email = `reenvio.${Date.now()}@example.com`;
    const origin = new URL(smartpropUrl).origin;
    // Sesion compartida del dueno de A (un login por vida del token, no uno por prueba): ver support/login-budget.ts.
    const owner = { access: await loginAs(api, world, A.owner) };
    const invite = async (): Promise<{ id: string }> => {
      const res = await api.post("/api/v1/users", {
        token: owner.access,
        data: { email, name: "Rita Reenvio", role: "admin" },
      });
      expect(res.status).toBe(201);
      return envelope(res).data as { id: string };
    };

    await invite();
    await worker.runOnce({ tenantIds: [A.id] });
    const first = accountLink(await newestMailTo(email, 1), origin, "invitacion");
    // Reenviar = invitar de nuevo al mismo email (no hace falta un endpoint nuevo): la anterior deja de servir.
    const second = await invite();
    await worker.runOnce({ tenantIds: [A.id] });
    const link = accountLink(await newestMailTo(email, 2), origin, "invitacion");
    expect(link.token).not.toBe(first.token);

    await page.goto(first.url);
    await waitForHydration(page);
    await chooseNewPassword(page, newPassword(), /Activar mi cuenta/);
    await expect(mainAlert(page)).toContainText(TEXT.invalidLink);
    expect(await db.count(`SELECT 1 FROM "User" WHERE "emailNorm" = $1`, [email])).toBe(0);

    await page.goto(link.url);
    await waitForHydration(page);
    await chooseNewPassword(page, newPassword(), /Activar mi cuenta/);
    await expect(page.getByRole("status")).toContainText("Tu cuenta quedó activa.");
    expect(
      await db.count(`SELECT 1 FROM "Invitation" WHERE "id" = $1 AND "acceptedAt" IS NOT NULL`, [
        second.id,
      ]),
    ).toBe(1);
    expect(await db.fingerprint(B.id)).toBe(beforeB);
  });

  test("E2E-04 · RF-14 · invitación con un email que ya tiene cuenta en otra inmobiliaria: se rechaza al aceptar (409) y la cuenta ajena no cambia", async ({
    page,
    world,
    db,
    api,
    worker,
    smartpropUrl,
  }) => {
    const { A, B } = world.tenants;
    const beforeB = await db.fingerprint(B.id);
    const delivered = await mailCount(B.agent!.email);
    // Sesion compartida del dueno de A (un login por vida del token, no uno por prueba): ver support/login-budget.ts.
    const owner = { access: await loginAs(api, world, A.owner) };
    const invited = await api.post("/api/v1/users", {
      token: owner.access,
      data: { email: B.agent!.email, name: "Intruso Prueba", role: "admin" },
    });
    expect(invited.status).toBe(201);
    await worker.runOnce({ tenantIds: [A.id] });
    const { url } = accountLink(
      await newestMailTo(B.agent!.email, delivered + 1),
      new URL(smartpropUrl).origin,
      "invitacion",
    );

    await page.goto(url);
    await waitForHydration(page);
    await chooseNewPassword(page, newPassword(), /Activar mi cuenta/);
    await expect(mainAlert(page)).toContainText("Ya existe una cuenta con ese email");
    // La cuenta de B sigue intacta (mismo rol, tenant y contraseña): RN-07.
    expect(await db.fingerprint(B.id)).toBe(beforeB);
    expect((await api.login(B.agent!.email, world.password)).result.status).toBe(200);
  });
});
