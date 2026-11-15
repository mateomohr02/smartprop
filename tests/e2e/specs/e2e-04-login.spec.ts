import { randomBytes } from "node:crypto";
import { SCOPES } from "../../../apps/api/src/modules/auth/auth.config.js";
import { hashToken } from "../../../apps/api/src/shared/crypto/index.js";
import { hashRateLimitKey } from "../../../apps/api/src/shared/ratelimit/rate-limiter.js";
import { expect, test } from "../fixtures";
import { envelope } from "../support/api";
import {
  clickAndWaitAction,
  cookiesByName,
  liveSessionCookies,
  loginForm,
  openHydrated,
  submitLogin,
  TEXT,
} from "../support/ui";

/**
 * E2E-04 · UC-04 · L12 (login y redireccion por rol) y L01 (401 con refresh valido / invalido).
 * Todas las pruebas corren con A y B sembrados y comprueban que B no cambio (huella de sus tablas).
 * Las del superadmin (2FA) estan en `e2e-04-superadmin.spec.ts`; recuperacion e invitacion en
 * `e2e-04-recovery-invitation.spec.ts`; las ramas de la API (401/403/404/409/422) en `e2e-04-api-l01.spec.ts`.
 */
const wrongPassword = (): string => `${randomBytes(9).toString("base64url")}xX9`;

const ROLE_LABEL = { owner: "Dueño", admin: "Administrador", agent: "Agente" } as const;

test.describe("E2E-04 · login de usuarios de una inmobiliaria", () => {
  test("E2E-04 · L12 · credenciales inválidas: el mismo mensaje genérico para email inexistente y contraseña errónea", async ({
    page,
    world,
    db,
    smartpropUrl,
    clientIp,
    context,
  }) => {
    const { A, B } = world.tenants;
    const target = A.extras.noSession!;
    const beforeB = await db.fingerprint(B.id);

    const form = loginForm(page);
    await submitLogin(page, smartpropUrl, `fantasma.${Date.now()}@example.com`, wrongPassword());
    await expect(form.alert).toHaveText(TEXT.invalidCredentials);
    const unknownEmailMessage = await form.alert.innerText();

    await submitLogin(page, smartpropUrl, target.email, wrongPassword());
    await expect(form.alert).toHaveText(TEXT.invalidCredentials);
    const wrongPasswordMessage = await form.alert.innerText();

    // Indistinguibles: mismo texto (y es el del prototipo P0, estado "Credenciales inválidas").
    expect(wrongPasswordMessage).toBe(unknownEmailMessage);
    expect(page.url()).toContain("/smartprop/ingresar");
    expect(await liveSessionCookies(context)).toEqual([]);

    // Efecto en datos: ninguna sesion para la cuenta existente.
    expect(await db.count(`SELECT 1 FROM "RefreshToken" WHERE "userId" = $1`, [target.id])).toBe(0);
    // La IP firmada por el servidor de SmartProp llego a la API (mismo SMARTPROP_SERVER_SECRET en ambos
    // lados): el contador por IP se llevo con la IP del visitante (2 intentos de esta prueba), no con la del
    // servidor de SmartProp (127.0.0.1, que comparten las llamadas directas de otras pruebas).
    const ipAttempts = await db.one<{ attempts: number }>(
      `SELECT sum("attempts")::int AS attempts FROM "LoginRateLimit" WHERE "keyHash" = $1`,
      [hashRateLimitKey(world.secrets.rateLimitSalt, SCOPES.loginIp, clientIp)],
    );
    expect(ipAttempts.attempts).toBe(2);
    expect(await db.fingerprint(B.id)).toBe(beforeB);
  });

  test("E2E-04 · L12 · usuario desactivado: sin acceso y con el mismo mensaje genérico", async ({
    page,
    world,
    db,
    smartpropUrl,
    context,
  }) => {
    const { A, B } = world.tenants;
    const inactive = A.extras.inactive!;
    const beforeB = await db.fingerprint(B.id);

    // Contraseña CORRECTA de una cuenta desactivada.
    await submitLogin(page, smartpropUrl, inactive.email, world.password);
    await expect(loginForm(page).alert).toHaveText(TEXT.invalidCredentials);
    expect(page.url()).toContain("/smartprop/ingresar");
    expect(await liveSessionCookies(context)).toEqual([]);
    expect(await db.count(`SELECT 1 FROM "RefreshToken" WHERE "userId" = $1`, [inactive.id])).toBe(
      0,
    );
    // Y tampoco entra por el panel directamente.
    await page.goto(`${smartpropUrl}/panel`);
    await expect(page).toHaveURL(/\/smartprop\/ingresar\?next=%2Fpanel$/);
    expect(await db.fingerprint(B.id)).toBe(beforeB);
  });

  test("E2E-04 · L12 · bloqueo temporal: tras los intentos fallidos llega el 429 (mensaje de espera, botón deshabilitado) y la contraseña correcta tampoco entra", async ({
    page,
    world,
    db,
    api,
    smartpropUrl,
    context,
  }) => {
    test.setTimeout(90_000);
    const { A, B } = world.tenants;
    const victim = A.extras.lockout!;
    const beforeB = await db.fingerprint(B.id);

    // Ventana deslizante (D21.2): contador ponderado de dos ventanas. Con 10 intentos o menos el peso nunca
    // pasa del limite, asi que el bloqueo no llega antes del 11; si los intentos cruzan un borde de ventana,
    // los de la ventana anterior pesan casi enteros (ya no se reinicia el contador) y el bloqueo llega en el
    // 11 o, si pasaron muchos segundos entre intentos, en uno posterior (a lo sumo el 20).
    const form = loginForm(page);
    await openHydrated(page, `${smartpropUrl}/ingresar`);
    let lockedAt = 0;
    for (let attempt = 1; attempt <= 20 && lockedAt === 0; attempt += 1) {
      await submitLogin(page, smartpropUrl, victim.email, wrongPassword());
      const text = await form.alert.innerText();
      if (text.startsWith(TEXT.lockedPrefix)) lockedAt = attempt;
      else expect(text).toBe(TEXT.invalidCredentials);
    }
    expect(lockedAt).toBeGreaterThanOrEqual(11);

    // Mensaje de espera (prototipo P0, "Bloqueo temporal") y boton deshabilitado.
    await expect(form.alert).toHaveText(
      /^Demasiados intentos\. Probá de nuevo en \d+ (minutos?|segundos?)\.$/,
    );
    await expect(form.submit).toBeDisabled();
    expect(await liveSessionCookies(context)).toEqual([]);

    // La contraseña CORRECTA tampoco entra mientras dura el bloqueo (el limite corre antes de mirarla).
    const correct = await api.login(victim.email, world.password);
    expect(correct.result.status).toBe(429);
    expect(Number(correct.result.headers["retry-after"])).toBeGreaterThan(0);
    expect(envelope(correct.result).code).toBe("RATE_LIMITED");
    expect(await db.count(`SELECT 1 FROM "RefreshToken" WHERE "userId" = $1`, [victim.id])).toBe(0);

    // El bloqueo es de ESA cuenta: el owner de B y los demas usuarios de A entran con normalidad.
    expect((await api.login(B.owner.email, world.password)).result.status).toBe(200);
    expect((await api.login(A.extras.noSession!.email, world.password)).result.status).toBe(200);
    expect(await db.fingerprint(B.id)).toBe(beforeB);
  });

  for (const role of ["owner", "admin", "agent"] as const) {
    test(`E2E-04 · L12 · ${role} de A → /panel, con cookies httpOnly y sin tokens en el navegador`, async ({
      page,
      world,
      db,
      smartpropUrl,
      context,
    }) => {
      const { A, B } = world.tenants;
      const user = A[role]!;
      const beforeB = await db.fingerprint(B.id);

      await submitLogin(page, smartpropUrl, user.email, world.password);
      await expect(page).toHaveURL(`${smartpropUrl}/panel`);
      // Shell del panel (P1): saludo con el nombre, rol, inmobiliaria y cierre de sesion.
      await expect(page.getByRole("heading", { name: `Hola, ${role}` })).toBeVisible();
      await expect(page.locator("header")).toContainText(ROLE_LABEL[role]);
      await expect(page.locator("header")).toContainText(A.slug);
      await expect(page.getByRole("button", { name: "Cerrar sesión" })).toBeVisible();

      // Cookies: httpOnly + Secure + SameSite=Lax en el path de la app.
      const jar = await cookiesByName(context);
      for (const name of ["sp_access", "sp_refresh", "sp_profile"]) {
        expect(jar[name], name).toMatchObject({
          httpOnly: true,
          secure: true,
          sameSite: "Lax",
          path: "/smartprop",
        });
        expect(jar[name]?.value).not.toBe("");
      }
      // Nada de tokens al alcance del JavaScript: ni storage, ni document.cookie, ni el HTML.
      const exposed = await page.evaluate(() => ({
        local: { ...localStorage },
        session: { ...sessionStorage },
        cookie: document.cookie,
        html: document.documentElement.outerHTML,
      }));
      expect(exposed.local).toEqual({});
      expect(exposed.session).toEqual({});
      expect(exposed.cookie).toBe("");
      expect(exposed.html).not.toContain(jar.sp_access!.value);
      expect(exposed.html).not.toContain(jar.sp_refresh!.value);

      // Efecto en datos: una sesion del tenant A para ese usuario, sin marca de 2FA; B intacto.
      const session = await db.one<{ tenantId: string; userId: string; mfa: Date | null }>(
        `SELECT "tenantId","userId","mfaVerifiedAt" AS mfa FROM "RefreshToken" WHERE "tokenHash" = $1`,
        [hashToken(jar.sp_refresh!.value)],
      );
      expect(session).toMatchObject({ tenantId: A.id, userId: user.id, mfa: null });
      expect(await db.fingerprint(B.id)).toBe(beforeB);
    });
  }

  test("E2E-04 · L12 · B entra a SU panel y no ve nada de A", async ({
    page,
    world,
    smartpropUrl,
  }) => {
    const { A, B } = world.tenants;
    await submitLogin(page, smartpropUrl, B.owner.email, world.password);
    await expect(page).toHaveURL(`${smartpropUrl}/panel`);
    await expect(page.locator("header")).toContainText(B.slug);
    await expect(page.locator("header")).not.toContainText(A.slug);
  });

  test("E2E-04 · L12 · rol equivocado en la URL: agente → /admin redirige a /panel; sin sesión → login con next", async ({
    page,
    world,
    smartpropUrl,
  }) => {
    const { A } = world.tenants;
    // Sin sesion: /panel y /admin llevan al login recordando a donde iba (L01: 401 sin token ni refresh).
    await page.goto(`${smartpropUrl}/panel`);
    await expect(page).toHaveURL(/\/smartprop\/ingresar\?next=%2Fpanel$/);
    await page.goto(`${smartpropUrl}/admin`);
    await expect(page).toHaveURL(/\/smartprop\/ingresar\?next=%2Fadmin$/);

    await submitLogin(page, smartpropUrl, A.agent!.email, world.password);
    await expect(page).toHaveURL(`${smartpropUrl}/panel`);
    await page.goto(`${smartpropUrl}/admin`);
    await expect(page).toHaveURL(`${smartpropUrl}/panel`);
    await page.goto(`${smartpropUrl}/admin/otra-seccion`);
    await expect(page).toHaveURL(`${smartpropUrl}/panel`);
  });

  test("E2E-04 · L12 · sesión iniciada: /ingresar rebota al panel; next válido se respeta y next externo se ignora", async ({
    page,
    world,
    smartpropUrl,
  }) => {
    const { A } = world.tenants;
    // `next` interno de la misma area: se respeta tras el login.
    await submitLogin(
      page,
      smartpropUrl,
      A.admin!.email,
      world.password,
      `?next=${encodeURIComponent("/panel/suscripcion")}`,
    );
    await expect(page).toHaveURL(`${smartpropUrl}/panel/suscripcion`);
    // Con sesion vigente, el login no muestra el formulario.
    await page.goto(`${smartpropUrl}/ingresar`);
    await expect(page).toHaveURL(`${smartpropUrl}/panel`);

    // Anti open redirect: un `next` hacia otro origen, o hacia el area equivocada, no se sigue.
    await page.context().clearCookies();
    await submitLogin(
      page,
      smartpropUrl,
      A.admin!.email,
      world.password,
      `?next=${encodeURIComponent("//evil.example.com/panel")}`,
    );
    await expect(page).toHaveURL(`${smartpropUrl}/panel`);
    await page.context().clearCookies();
    await submitLogin(
      page,
      smartpropUrl,
      A.admin!.email,
      world.password,
      `?next=${encodeURIComponent("/admin")}`,
    );
    await expect(page).toHaveURL(`${smartpropUrl}/panel`);
  });

  test("E2E-04 · L12 · cierre de sesión: borra las cookies, revoca la sesión y el panel vuelve a pedir login", async ({
    page,
    world,
    db,
    api,
    smartpropUrl,
    context,
  }) => {
    const { A, B } = world.tenants;
    const user = A.admin!;
    const beforeB = await db.fingerprint(B.id);
    await submitLogin(page, smartpropUrl, user.email, world.password);
    await expect(page).toHaveURL(`${smartpropUrl}/panel`);
    const jar = await cookiesByName(context);
    const access = jar.sp_access!.value;
    const refresh = jar.sp_refresh!.value;
    const before = await api.get("/api/v1/users", { token: access });
    expect(before.status).toBe(200);

    await clickAndWaitAction(page, page.getByRole("button", { name: "Cerrar sesión" }));
    await expect(page).toHaveURL(/\/smartprop\/ingresar$/);
    expect(await liveSessionCookies(context)).toEqual([]);
    await page.goto(`${smartpropUrl}/panel`);
    await expect(page).toHaveURL(/\/smartprop\/ingresar\?next=%2Fpanel$/);

    // Efecto en la API/datos: la familia queda revocada; ni el refresh ni el access sirven mas (SEC-05).
    const row = await db.one<{ revoked: boolean }>(
      `SELECT "revokedAt" IS NOT NULL AS revoked FROM "RefreshToken" WHERE "tokenHash" = $1`,
      [hashToken(refresh)],
    );
    expect(row.revoked).toBe(true);
    const refreshed = await api.post("/api/v1/auth/refresh", { cookie: `sp_refresh=${refresh}` });
    expect(refreshed.status).toBe(401);
    const stale = await api.get("/api/v1/users", { token: access });
    expect(stale.status).toBe(401);
    expect(envelope(stale).status).toBe("fail");
    expect(await db.fingerprint(B.id)).toBe(beforeB);
  });

  test("E2E-04 · L01 · token vencido con refresh válido: se renueva sola, rota el refresh y el panel carga", async ({
    page,
    world,
    db,
    smartpropUrl,
    context,
  }) => {
    const { A, B } = world.tenants;
    const beforeB = await db.fingerprint(B.id);
    await submitLogin(page, smartpropUrl, A.owner.email, world.password);
    await expect(page).toHaveURL(`${smartpropUrl}/panel`);
    const first = (await cookiesByName(context)).sp_refresh!.value;

    // El navegador descarta una cookie vencida: sin `sp_access` pero con `sp_refresh` el access "vencio".
    await context.clearCookies({ name: "sp_access" });
    expect((await cookiesByName(context)).sp_access).toBeUndefined();
    await page.goto(`${smartpropUrl}/panel`);
    await expect(page).toHaveURL(`${smartpropUrl}/panel`);
    await expect(page.getByRole("heading", { name: "Hola, owner" })).toBeVisible();

    const jar = await cookiesByName(context);
    expect(jar.sp_access?.value ?? "").not.toBe("");
    expect(jar.sp_refresh!.value).not.toBe(first);
    // Rotacion: el refresh anterior quedo revocado y el nuevo pertenece a la misma familia.
    const [oldRow, newRow] = await Promise.all([
      db.one<{ revoked: boolean; familyId: string }>(
        `SELECT "revokedAt" IS NOT NULL AS revoked, "familyId" FROM "RefreshToken" WHERE "tokenHash" = $1`,
        [hashToken(first)],
      ),
      db.one<{ revoked: boolean; familyId: string }>(
        `SELECT "revokedAt" IS NOT NULL AS revoked, "familyId" FROM "RefreshToken" WHERE "tokenHash" = $1`,
        [hashToken(jar.sp_refresh!.value)],
      ),
    ]);
    expect(oldRow.revoked).toBe(true);
    expect(newRow.revoked).toBe(false);
    expect(newRow.familyId).toBe(oldRow.familyId);
    expect(await db.fingerprint(B.id)).toBe(beforeB);
  });

  test("E2E-04 · L01 · token vencido con refresh inválido: 401, se borran las cookies y se vuelve al login", async ({
    page,
    world,
    smartpropUrl,
    context,
  }) => {
    const { A } = world.tenants;
    await submitLogin(page, smartpropUrl, A.agent!.email, world.password);
    await expect(page).toHaveURL(`${smartpropUrl}/panel`);

    await context.clearCookies({ name: "sp_access" });
    const jar = await cookiesByName(context);
    // Un refresh que la API no conoce (misma forma, valor inventado).
    await context.addCookies([
      { ...jar.sp_refresh!, value: randomBytes(32).toString("base64url"), expires: -1 },
    ]);
    await page.goto(`${smartpropUrl}/panel`);
    await expect(page).toHaveURL(/\/smartprop\/ingresar\?next=%2Fpanel$/);
    // El borrado de las cookies llega con la respuesta que lleva al login; se espera esa CONDICION, no un instante.
    await expect.poll(() => liveSessionCookies(context)).toEqual([]);
  });

  for (const key of ["blocked", "pastDue", "siteSuspended", "canceled"] as const) {
    test(`E2E-04 · L12 · tenant ${key}: el login entra y el panel muestra el estado de suscripción que corresponde`, async ({
      page,
      world,
      smartpropUrl,
    }) => {
      const tenant = world.tenants[key];
      await submitLogin(page, smartpropUrl, tenant.owner.email, world.password);
      await expect(page).toHaveURL(`${smartpropUrl}/panel`);
      const main = page.locator("main");
      if (key === "pastDue") {
        // active / past_due: panel completo con el aviso de pago (prototipo P1, estado "Pago vencido").
        await expect(main.getByRole("alert")).toContainText("No pudimos cobrar tu suscripción");
        await expect(page.getByRole("heading", { name: "Hola, owner" })).toBeVisible();
        return;
      }
      // blocked / site_suspended / canceled: en `/panel` solo la pantalla de pago bloqueado (M8-05: el aviso con el unico camino,
      // el enlace a P8; el boton de pago vive en P8, `/panel/suscripcion`, y lo cubre E2E-06); el panel no se ve.
      const title =
        key === "canceled" ? "Tu suscripción fue dada de baja" : "Tu suscripción está vencida";
      await expect(page.getByRole("heading", { name: title })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Hola, owner" })).toHaveCount(0);
      await expect(page.getByRole("link", { name: "Inicio" })).toHaveCount(0);
      await expect(page.getByRole("link", { name: "Suscripción" })).toBeVisible();
      await page.getByRole("link", { name: "Ir a la pantalla de pago" }).click();
      await expect(page).toHaveURL(`${smartpropUrl}/panel/suscripcion`);
      // P8 es la UNICA pantalla disponible: el aviso del estado (L11) y sin el resto del menu activo.
      await expect(main.getByRole("alert").first()).toContainText(
        key === "blocked"
          ? "el panel está bloqueado"
          : key === "siteSuspended"
            ? "Tu sitio está suspendido por falta de pago"
            : "fue dada de baja",
      );
      await expect(page.getByRole("link", { name: "Inicio" })).toHaveCount(0);
    });
  }

  test("E2E-04 · seguridad · cabeceras de las páginas de login, recuperación e invitación", async ({
    request,
    smartpropUrl,
  }) => {
    for (const path of ["/ingresar", "/recuperar", "/restablecer", "/invitacion"]) {
      const response = await request.get(`${smartpropUrl}${path}`);
      expect(response.status(), path).toBe(200);
      const headers = response.headers();
      const csp = headers["content-security-policy"] ?? "";
      expect(csp, path).toContain("default-src 'self'");
      expect(csp, path).toContain("frame-ancestors 'none'");
      expect(csp, path).toContain("connect-src 'self'");
      expect(csp, path).toContain("form-action 'self'");
      expect(csp, path).toContain("object-src 'none'");
      expect(headers["x-frame-options"], path).toBe("DENY");
      expect(headers["x-content-type-options"], path).toBe("nosniff");
      expect(headers["strict-transport-security"], path).toContain("max-age=63072000");
      expect(headers["permissions-policy"], path).toContain("camera=()");
      // Sin cache en pantallas con sesion; y sin Referer donde la URL lleva un token de un solo uso.
      expect(headers["cache-control"], path).toContain("no-store");
      expect(headers["referrer-policy"], path).toBe(
        path === "/restablecer" || path === "/invitacion"
          ? "no-referrer"
          : "strict-origin-when-cross-origin",
      );
      expect(headers["x-robots-tag"], path).toBe("noindex, nofollow");
    }
  });

  test("E2E-04 · pantalla P0 contra el prototipo: título, campos, enlace y texto de error", async ({
    page,
    smartpropUrl,
  }) => {
    await openHydrated(page, `${smartpropUrl}/ingresar`);
    // docs/prototipo/index.html#p0: "Ingresar a SmartProp", Email, Contraseña, Ingresar, Olvidé mi contraseña.
    await expect(page.getByRole("heading", { name: TEXT.loginTitle })).toBeVisible();
    const form = loginForm(page);
    await expect(form.email).toHaveAttribute("type", "email");
    await expect(form.email).toHaveAttribute("autocomplete", "username");
    await expect(form.password).toHaveAttribute("type", "password");
    await expect(form.password).toHaveAttribute("autocomplete", "current-password");
    await expect(form.submit).toBeVisible();
    await expect(page.getByRole("link", { name: "Olvidé mi contraseña" })).toBeVisible();
  });
});
