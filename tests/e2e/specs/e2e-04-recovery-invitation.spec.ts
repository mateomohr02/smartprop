import { randomBytes } from "node:crypto";
import { FORGOT_PASSWORD_MESSAGE } from "@smartprop/shared";
import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";
import { envelope } from "../support/api";
import { adoptInvitationToken, issueResetToken } from "../support/tokens";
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
 * E2E-04 (T8, RF-14, UC-11) · recuperacion de contraseña e invitacion de usuarios, de punta a punta por la
 * interfaz y la API reales. El email todavia no se envia (handler en M5): el token se emite con el atajo
 * documentado de `support/tokens.ts` (solo se guarda el hash, como hace el servicio) y el resto es real.
 */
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

  test("E2E-04 · T8 · restablecer: token de un uso, cierra las demás sesiones, la contraseña vieja deja de servir y la nueva entra", async ({
    page,
    world,
    db,
    api,
    smartpropUrl,
  }) => {
    const { A, B } = world.tenants;
    const user = A.extras.recovery!;
    const beforeB = await db.fingerprint(B.id);
    const fresh = newPassword();

    // Una sesion abierta antes del cambio.
    const old = await api.login(user.email, world.password);
    expect(old.result.status).toBe(200);

    const token = await issueResetToken(db, { tenantId: A.id, userId: user.id });
    await page.goto(`${smartpropUrl}/restablecer?token=${token}`);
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

    // Efecto en datos: token usado, aviso por outbox (solo IDs) y auditoria.
    const row = await db.one<{ used: boolean }>(
      `SELECT "usedAt" IS NOT NULL AS used FROM "PasswordResetToken" WHERE "userId" = $1`,
      [user.id],
    );
    expect(row.used).toBe(true);
    expect(
      await db.count(`SELECT 1 FROM "OutboxJob" WHERE "tenantId" = $1 AND "payload" = $2::jsonb`, [
        A.id,
        JSON.stringify({ template: "password_changed", userId: user.id }),
      ]),
    ).toBe(1);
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
    smartpropUrl,
  }) => {
    const { A, B } = world.tenants;
    const beforeB = await db.fingerprint(B.id);
    const email = `nora.nueva.${Date.now()}@example.com`;
    const owner = await api.login(A.owner.email, world.password);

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

    const token = await adoptInvitationToken(db, invitation.id);
    await page.goto(`${smartpropUrl}/invitacion?token=${token}`);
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
    await page.goto(`${smartpropUrl}/invitacion?token=${token}`);
    await waitForHydration(page);
    await chooseNewPassword(page, newPassword(), /Activar mi cuenta/);
    await expect(mainAlert(page)).toContainText(TEXT.invalidLink);
    expect(await db.fingerprint(B.id)).toBe(beforeB);
  });

  test("E2E-04 · RF-14 · invitación con un email que ya tiene cuenta en otra inmobiliaria: se rechaza al aceptar (409) y la cuenta ajena no cambia", async ({
    page,
    world,
    db,
    api,
    smartpropUrl,
  }) => {
    const { A, B } = world.tenants;
    const beforeB = await db.fingerprint(B.id);
    const owner = await api.login(A.owner.email, world.password);
    const invited = await api.post("/api/v1/users", {
      token: owner.access,
      data: { email: B.agent!.email, name: "Intruso Prueba", role: "admin" },
    });
    expect(invited.status).toBe(201);
    const invitation = envelope(invited).data as { id: string };
    const token = await adoptInvitationToken(db, invitation.id);

    await page.goto(`${smartpropUrl}/invitacion?token=${token}`);
    await waitForHydration(page);
    await chooseNewPassword(page, newPassword(), /Activar mi cuenta/);
    await expect(mainAlert(page)).toContainText("Ya existe una cuenta con ese email");
    // La cuenta de B sigue intacta (mismo rol, tenant y contraseña): RN-07.
    expect(await db.fingerprint(B.id)).toBe(beforeB);
    expect((await api.login(B.agent!.email, world.password)).result.status).toBe(200);
  });
});
