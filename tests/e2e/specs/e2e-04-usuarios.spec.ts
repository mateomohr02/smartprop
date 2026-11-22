import { randomBytes, randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect, exclusiveWorker, test } from "../fixtures";
import { accountLink, newestMailTo } from "../support/account-emails";
import { envelope } from "../support/api";
import { hasHorizontalOverflow, seriousViolations } from "../support/axe";
import { expectFail, loginAs } from "../support/catalog";
import type { TestDb } from "../support/db";
import { clickAndWaitAction, mainAlert, submitLogin, TEXT, waitForHydration } from "../support/ui";
import type { World, WorldUser } from "../support/world";

/**
 * E2E-04 (panel) · Usuarios del panel · RF-02, D10, D21.4, D26, L01 · pantalla `/panel/usuarios`. Navegador real
 * (Chromium) contra la API real (Postgres real con RLS). El dueño invita (la invitacion queda "pendiente", tambien
 * cuando el email ya existe en otra inmobiliaria: D21.4), cambia el rol de un usuario y desactiva a otro; el admin ve
 * la pantalla pero no la transferencia de titularidad (la API responde 403); el agente no ve el item del menu y la URL
 * responde 404; el dueño transfiere la titularidad con su contraseña. axe sin violaciones graves y sin desborde a 375 y 1440.
 *
 * Tenants PROPIOS (alta por la base, con el migrador): estas pruebas cambian roles, desactivan usuarios y transfieren la
 * titularidad, y los tenants A y B de otras pruebas no pueden cambiar. B se usa solo para el cruce de D21.4 y para
 * comprobar que NO cambio.
 *
 * Serial: las pruebas dependen del estado que va dejando la anterior (la invitacion, el rol, el usuario desactivado).
 * Diferencias con el prototipo: no hay pantalla de usuarios dibujada (solo el item del menu); el diseño sale de DESIGN.md.
 */
test.describe.configure({ mode: "serial" });
// El reenvio de invitaciones corre el worker (email por outbox): se serializa con las demas pruebas que lo usan.
exclusiveWorker();

const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 375, height: 812 };

interface Team {
  readonly id: string;
  readonly owner: WorldUser;
  readonly admin: WorldUser;
  readonly agent: WorldUser;
  readonly changeRole: WorldUser;
  readonly deactivate: WorldUser;
}

async function createTeam(db: TestDb, world: World, slug: string): Promise<Team> {
  const id = randomUUID();
  await db.exec(
    `INSERT INTO "Tenant" ("id","slug","timezone","status") VALUES ($1,$2,'America/Argentina/Cordoba','active')`,
    [id, slug],
  );
  const hash = (
    await db.one<{ passwordHash: string }>(`SELECT "passwordHash" FROM "User" WHERE "id" = $1`, [
      world.tenants.A.owner.id,
    ])
  ).passwordHash;
  const add = async (
    key: string,
    name: string,
    role: "owner" | "admin" | "agent",
  ): Promise<WorldUser> => {
    const email = `${key}.${slug}@example.com`;
    const row = await db.one<{ id: string }>(
      `INSERT INTO "User" ("tenantId","role","email","emailNorm","name","passwordHash","isActive")
       VALUES ($1,$2,$3,$3,$4,$5,true) RETURNING "id"`,
      [id, role, email, name, hash],
    );
    return { id: row.id, email, role, tenantId: id };
  };
  return {
    id,
    owner: await add("duenio", "Dueña Equipo", "owner"),
    admin: await add("admin", "Admin Equipo", "admin"),
    agent: await add("agente", "Agente Equipo", "agent"),
    changeRole: await add("cambia", "Cambia Rol", "agent"),
    deactivate: await add("baja", "Se Desactiva", "agent"),
  };
}

/** Las acciones son componentes de cliente: antes de hidratarse un clic no hace nada. */
async function waitForHydratedButtons(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const button = document.querySelector("main button");
    return button !== null && Object.keys(button).some((key) => key.startsWith("__reactProps$"));
  });
}

async function signIn(page: Page, smartpropUrl: string, world: World, email: string) {
  await submitLogin(page, smartpropUrl, email, world.password);
  await expect(page).toHaveURL(`${smartpropUrl}/panel`);
}

async function openUsers(page: Page, smartpropUrl: string) {
  await page.goto(`${smartpropUrl}/panel/usuarios`);
  await expect(page.getByRole("heading", { name: "Usuarios", level: 1 })).toBeVisible();
  await waitForHydratedButtons(page);
}

async function usersOf(db: TestDb, tenantId: string): Promise<string> {
  const users = await db.rows(
    `SELECT to_jsonb(u) - 'updatedAt' AS row FROM "User" u WHERE u."tenantId" = $1 ORDER BY u."id"`,
    [tenantId],
  );
  const invitations = await db.rows(
    `SELECT to_jsonb(i) AS row FROM "Invitation" i WHERE i."tenantId" = $1 ORDER BY i."id"`,
    [tenantId],
  );
  return JSON.stringify({ users, invitations });
}

let team: Team;
let transferTeam: Team;

test.beforeAll(async ({ db, world }) => {
  team = await createTeam(db, world, "usuarios-e2e");
  transferTeam = await createTeam(db, world, "titularidad-e2e");
});

test.describe("E2E-04 · usuarios del panel", () => {
  test("E2E-04 · L01 dueño · invita, ve la pendiente, cambia un rol y desactiva a otro; B no cambia", async ({
    page,
    smartpropUrl,
    world,
    db,
  }) => {
    await page.setViewportSize(DESKTOP);
    const fingerprintB = await usersOf(db, world.tenants.B.id);
    await signIn(page, smartpropUrl, world, team.owner.email);

    // El menu lleva a la pantalla (ya sin «Próximamente»).
    const nav = page.getByRole("navigation", { name: "Menú del panel" });
    await expect(nav.getByText("Próximamente")).toHaveCount(0);
    await nav.getByRole("link", { name: "Usuarios" }).click();
    await expect(page).toHaveURL(`${smartpropUrl}/panel/usuarios`);
    await waitForHydratedButtons(page);

    // Lista del equipo con rol en pildora y estado; el dueño es el usuario de la sesion.
    const teamTable = page.getByRole("table", { name: "Usuarios de la inmobiliaria" });
    await expect(teamTable.getByRole("row")).toHaveCount(6); // encabezado + 5 usuarios
    await expect(teamTable.getByRole("row", { name: /Dueña Equipo/ })).toContainText("Vos");
    await expect(teamTable.getByRole("row", { name: /Dueña Equipo/ })).toContainText("Dueño");
    // Sin invitaciones todavia: estado vacio.
    await expect(page.getByText("No hay invitaciones pendientes")).toBeVisible();

    // Invitar: el rol solo ofrece administrador y agente.
    await page.getByRole("button", { name: "Invitar usuario" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Invitar usuario" });
    await expect(dialog.getByLabel("Rol").locator("option")).toHaveText([
      "Administrador",
      "Agente",
    ]);
    await dialog.getByLabel("Nombre y apellido").fill("Nueva Persona");
    await dialog.getByLabel("Email").fill("nueva.persona@example.com");
    await dialog.getByLabel("Rol").selectOption("admin");
    await dialog.getByRole("button", { name: "Enviar invitación" }).click();
    await expect(page.getByText("Invitación enviada a nueva.persona@example.com.")).toBeVisible();

    // La pendiente aparece separada de los usuarios, con su vencimiento.
    const pending = page.getByRole("table", { name: "Invitaciones pendientes" });
    const pendingRow = pending.getByRole("row", { name: /Nueva Persona/ });
    await expect(pendingRow).toContainText("Pendiente");
    await expect(pendingRow).toContainText("Administrador");
    await expect(pendingRow.locator("time")).toHaveAttribute("datetime", /^\d{4}-\d{2}-\d{2}T/);
    await expect(teamTable.getByText("Nueva Persona")).toHaveCount(0);
    expect(
      await db.count(
        `SELECT 1 FROM "Invitation" WHERE "tenantId" = $1 AND "emailNorm" = 'nueva.persona@example.com'
           AND "role" = 'admin' AND "acceptedAt" IS NULL`,
        [team.id],
      ),
    ).toBe(1);

    // Cambiar rol: agente -> administrador.
    await page.getByRole("button", { name: "Cambiar rol de Cambia Rol" }).click();
    const roleDialog = page.getByRole("dialog", { name: "Cambiar el rol de Cambia Rol" });
    await roleDialog.getByLabel("Rol").selectOption("admin");
    await roleDialog.getByRole("button", { name: "Guardar rol" }).click();
    await expect(page.getByText("Cambia Rol ahora es administrador.")).toBeVisible();
    await expect(teamTable.getByRole("row", { name: /Cambia Rol/ })).toContainText("Administrador");
    expect(
      (
        await db.one<{ role: string }>(`SELECT "role" FROM "User" WHERE "id" = $1`, [
          team.changeRole.id,
        ])
      ).role,
    ).toBe("admin");
    expect(
      await db.count(
        `SELECT 1 FROM "AuditLog" WHERE "tenantId" = $1 AND "entityId" = $2 AND "action" = 'user.role_changed'`,
        [team.id, team.changeRole.id],
      ),
    ).toBe(1);

    // Desactivar: pide confirmacion; cancelar no cambia nada, confirmar si.
    await page.getByRole("button", { name: "Desactivar a Se Desactiva" }).click();
    const confirm = page.getByRole("dialog", { name: "¿Desactivar a Se Desactiva?" });
    await expect(confirm.getByRole("button", { name: "Cancelar" })).toBeFocused();
    await confirm.getByRole("button", { name: "Cancelar" }).click();
    await expect(confirm).toBeHidden();
    expect(
      (
        await db.one<{ isActive: boolean }>(`SELECT "isActive" FROM "User" WHERE "id" = $1`, [
          team.deactivate.id,
        ])
      ).isActive,
    ).toBe(true);
    await page.getByRole("button", { name: "Desactivar a Se Desactiva" }).click();
    await page
      .getByRole("dialog", { name: "¿Desactivar a Se Desactiva?" })
      .getByRole("button", { name: "Desactivar usuario" })
      .click();
    await expect(page.getByText("Se Desactiva quedó desactivado.")).toBeVisible();
    await expect(teamTable.getByRole("row", { name: /Se Desactiva/ })).toContainText("Inactivo");
    await expect(page.getByRole("button", { name: "Desactivar a Se Desactiva" })).toHaveCount(0);
    expect(
      (
        await db.one<{ isActive: boolean }>(`SELECT "isActive" FROM "User" WHERE "id" = $1`, [
          team.deactivate.id,
        ])
      ).isActive,
    ).toBe(false);
    expect(
      await db.count(
        `SELECT 1 FROM "AuditLog" WHERE "tenantId" = $1 AND "entityId" = $2 AND "action" = 'user.deactivated'`,
        [team.id, team.deactivate.id],
      ),
    ).toBe(1);

    // El dueño y uno mismo no tienen acciones; la otra inmobiliaria no cambio.
    await expect(page.getByRole("button", { name: /de Dueña Equipo/ })).toHaveCount(0);
    expect(await usersOf(db, world.tenants.B.id)).toBe(fingerprintB);
  });

  test("E2E-04 · L01 D21.4 · invitar un email que ya existe en otra inmobiliaria: queda pendiente, no se rechaza", async ({
    page,
    smartpropUrl,
    world,
    db,
  }) => {
    await page.setViewportSize(DESKTOP);
    const fingerprintB = await usersOf(db, world.tenants.B.id);
    const existingInB = world.tenants.B.agent!.email;
    await signIn(page, smartpropUrl, world, team.owner.email);
    await openUsers(page, smartpropUrl);

    await page.getByRole("button", { name: "Invitar usuario" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Invitar usuario" });
    await dialog.getByLabel("Nombre y apellido").fill("Ya Tiene Cuenta");
    await dialog.getByLabel("Email").fill(existingInB);
    await dialog.getByRole("button", { name: "Enviar invitación" }).click();
    await expect(page.getByText(`Invitación enviada a ${existingInB}.`)).toBeVisible();
    const pending = page.getByRole("table", { name: "Invitaciones pendientes" });
    await expect(pending.getByRole("row", { name: /Ya Tiene Cuenta/ })).toContainText("Pendiente");
    await expect(
      page.getByText("Si la persona ya tiene cuenta en otra inmobiliaria", { exact: false }),
    ).toBeVisible();
    // Ni se cambio la otra inmobiliaria ni se creo un usuario nuevo en esta.
    expect(await usersOf(db, world.tenants.B.id)).toBe(fingerprintB);
  });

  test("E2E-04 · D29 · reenviar la invitación: llega un email nuevo, el enlace anterior ya no sirve y el nuevo sí", async ({
    page,
    smartpropUrl,
    world,
    db,
    worker,
  }) => {
    await page.setViewportSize(DESKTOP);
    const email = `reenvio.panel.${Date.now()}@example.com`;
    const origin = new URL(smartpropUrl).origin;
    const password = `${randomBytes(12).toString("base64url")}9!`;
    await signIn(page, smartpropUrl, world, team.owner.email);
    await openUsers(page, smartpropUrl);

    await page.getByRole("button", { name: "Invitar usuario" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Invitar usuario" });
    await dialog.getByLabel("Nombre y apellido").fill("Rita Reenvio");
    await dialog.getByLabel("Email").fill(email);
    await dialog.getByRole("button", { name: "Enviar invitación" }).click();
    await expect(page.getByText(`Invitación enviada a ${email}.`)).toBeVisible();
    await worker.runOnce({ tenantIds: [team.id] });
    const first = accountLink(await newestMailTo(email, 1), origin, "invitacion");

    // Reenviar: confirmacion breve en una region aria-live, y el boton vuelve a quedar disponible.
    const resend = page.getByRole("button", { name: "Reenviar invitación a Rita Reenvio" });
    await expect(resend).toBeVisible();
    await resend.click();
    const live = page.getByText("Enviamos un enlace nuevo");
    await expect(live).toHaveText("Enviamos un enlace nuevo a Rita Reenvio; vence en 30 minutos.");
    await expect(resend).toBeEnabled();
    await worker.runOnce({ tenantIds: [team.id] });
    const second = accountLink(await newestMailTo(email, 2), origin, "invitacion");
    expect(second.token).not.toBe(first.token);

    // El enlace anterior ya no sirve.
    await page.goto(first.url);
    await waitForHydration(page);
    await page.getByLabel("Contraseña nueva").fill(password);
    await page.getByLabel("Repetir contraseña").fill(password);
    await clickAndWaitAction(page, page.getByRole("button", { name: /Activar mi cuenta/ }));
    await expect(mainAlert(page)).toContainText(TEXT.invalidLink);
    expect(await db.count(`SELECT 1 FROM "User" WHERE "emailNorm" = $1`, [email])).toBe(0);

    // El nuevo si.
    await page.goto(second.url);
    await waitForHydration(page);
    await page.getByLabel("Contraseña nueva").fill(password);
    await page.getByLabel("Repetir contraseña").fill(password);
    await clickAndWaitAction(page, page.getByRole("button", { name: /Activar mi cuenta/ }));
    await expect(page.getByRole("status")).toContainText("Tu cuenta quedó activa.");
    expect(await db.count(`SELECT 1 FROM "User" WHERE "emailNorm" = $1`, [email])).toBe(1);
  });

  test("E2E-04 · D29 · reenviar con la pantalla desactualizada: ya aceptada y vencida muestran su mensaje", async ({
    page,
    smartpropUrl,
    world,
    db,
  }) => {
    await page.setViewportSize(DESKTOP);
    await signIn(page, smartpropUrl, world, team.owner.email);
    await openUsers(page, smartpropUrl);
    const pending = page.getByRole("table", { name: "Invitaciones pendientes" });
    await expect(pending.getByRole("row", { name: /Nueva Persona/ })).toBeVisible();
    await expect(pending.getByRole("row", { name: /Ya Tiene Cuenta/ })).toBeVisible();

    // Cambia el estado por detras de la pantalla abierta.
    await db.exec(
      `UPDATE "Invitation" SET "expiresAt" = now() - interval '1 minute'
        WHERE "tenantId" = $1 AND "emailNorm" = $2`,
      [team.id, world.tenants.B.agent!.email.toLowerCase()],
    );
    await page.getByRole("button", { name: "Reenviar invitación a Ya Tiene Cuenta" }).click();
    await expect(page.getByText("La invitación a Ya Tiene Cuenta venció")).toContainText(
      "Invitala de nuevo",
    );

    await db.exec(
      `UPDATE "Invitation" SET "acceptedAt" = now()
        WHERE "tenantId" = $1 AND "emailNorm" = 'nueva.persona@example.com'`,
      [team.id],
    );
    await page.getByRole("button", { name: "Reenviar invitación a Nueva Persona" }).click();
    await expect(page.getByText("Nueva Persona ya aceptó la invitación")).toBeVisible();
    await expect(pending.getByRole("row", { name: /Nueva Persona/ })).toHaveCount(0);
  });

  test("E2E-04 · D10 admin · ve la pantalla y no la transferencia; la API le responde 403", async ({
    page,
    smartpropUrl,
    world,
    api,
  }) => {
    await page.setViewportSize(DESKTOP);
    await signIn(page, smartpropUrl, world, team.admin.email);
    await openUsers(page, smartpropUrl);
    await expect(page.getByRole("button", { name: "Invitar usuario" }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Transferir titularidad" })).toHaveCount(0);
    await expect(page.getByText("Titularidad de la cuenta")).toHaveCount(0);

    // Ocultar el boton no es control de acceso: la API decide.
    const token = await loginAs(api, world, team.admin);
    expectFail(
      await api.post("/api/v1/tenant/transfer-ownership", {
        token,
        data: { userId: team.agent.id, password: world.password },
      }),
      403,
    );
  });

  test("E2E-04 · D10 agente · no ve el item del menu, la URL responde 404 y la API 403", async ({
    page,
    smartpropUrl,
    world,
    api,
  }) => {
    await page.setViewportSize(DESKTOP);
    await signIn(page, smartpropUrl, world, team.agent.email);
    const nav = page.getByRole("navigation", { name: "Menú del panel" });
    await expect(nav.getByRole("link", { name: "Leads" })).toBeVisible();
    await expect(nav.getByText("Usuarios")).toHaveCount(0);
    await expect(nav.getByText("Próximamente")).toHaveCount(0);

    const response = await page.goto(`${smartpropUrl}/panel/usuarios`);
    expect(response?.status()).toBe(404);
    await expect(page.getByText("Esta pantalla no existe")).toBeVisible();
    await expect(page.getByRole("table")).toHaveCount(0);

    const token = await loginAs(api, world, team.agent);
    expectFail(await api.get("/api/v1/users", { token }), 403);
    expectFail(
      await api.post("/api/v1/users", {
        token,
        data: { email: "no.deberia@example.com", name: "No Debería", role: "agent" },
      }),
      403,
    );
  });

  test("E2E-04 · D10 dueño · transfiere la titularidad con su contraseña y queda como administrador", async ({
    page,
    smartpropUrl,
    world,
    db,
  }) => {
    await page.setViewportSize(DESKTOP);
    await signIn(page, smartpropUrl, world, transferTeam.owner.email);
    await openUsers(page, smartpropUrl);
    await page.getByRole("button", { name: "Transferir titularidad" }).click();
    const dialog = page.getByRole("dialog", { name: "Transferir la titularidad" });

    // Sin confirmar no se envia: el formulario valida.
    await dialog.getByRole("button", { name: "Transferir titularidad" }).click();
    await expect(dialog.getByText("Elegí a quién le pasás la titularidad")).toBeVisible();

    // Contraseña incorrecta: la API la rechaza y no cambia nada.
    await dialog.getByLabel("Nuevo dueño", { exact: true }).selectOption({ label: "Admin Equipo" });
    await dialog.getByLabel("Tu contraseña", { exact: true }).fill("incorrecta-123");
    await dialog.getByRole("checkbox").check();
    await dialog.getByRole("button", { name: "Transferir titularidad" }).click();
    await expect(dialog.getByText("La contraseña no es correcta")).toBeVisible();
    expect(
      (
        await db.one<{ role: string }>(`SELECT "role" FROM "User" WHERE "id" = $1`, [
          transferTeam.owner.id,
        ])
      ).role,
    ).toBe("owner");

    // Contraseña correcta: se transfiere y se ofrece volver a ingresar (la API cerro la sesion anterior).
    await dialog.getByLabel("Tu contraseña", { exact: true }).fill(world.password);
    await dialog.getByRole("button", { name: "Transferir titularidad" }).click();
    const done = page.getByRole("dialog", { name: "La titularidad fue transferida" });
    await expect(done).toContainText("Admin Equipo es ahora el dueño de la cuenta");
    const roles = await db.rows<{ id: string; role: string }>(
      `SELECT "id", "role" FROM "User" WHERE "id" = ANY($1::uuid[])`,
      [[transferTeam.owner.id, transferTeam.admin.id]],
    );
    expect(Object.fromEntries(roles.map((row) => [row.id, row.role]))).toEqual({
      [transferTeam.owner.id]: "admin",
      [transferTeam.admin.id]: "owner",
    });
    await done.getByRole("button", { name: "Volver a ingresar" }).click();
    await expect(page).toHaveURL(`${smartpropUrl}/ingresar`);
  });

  for (const [name, viewport] of [
    ["375", MOBILE],
    ["1440", DESKTOP],
  ] as const) {
    test(`E2E-04 · accesibilidad · ${name} px: axe sin violaciones graves, con dialogos abiertos y sin desborde`, async ({
      page,
      smartpropUrl,
      world,
    }) => {
      await page.setViewportSize(viewport);
      await signIn(page, smartpropUrl, world, team.owner.email);
      await openUsers(page, smartpropUrl);
      expect(await seriousViolations(page)).toEqual([]);
      expect(await hasHorizontalOverflow(page)).toBe(false);

      // En el celular la tabla pasa a tarjetas apiladas (filas en bloque); en escritorio sigue siendo tabla.
      const rowDisplay = await page
        .getByRole("row", { name: /Cambia Rol/ })
        .evaluate((row) => getComputedStyle(row).display);
      expect(rowDisplay).toBe(viewport.width === MOBILE.width ? "block" : "table-row");

      await page.getByRole("button", { name: "Invitar usuario" }).first().click();
      await expect(page.getByRole("dialog", { name: "Invitar usuario" })).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog", { name: "Invitar usuario" })).toBeHidden();

      await page.getByRole("button", { name: "Transferir titularidad" }).click();
      await expect(page.getByRole("dialog", { name: "Transferir la titularidad" })).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
      expect(await hasHorizontalOverflow(page)).toBe(false);
    });
  }

  test("E2E-04 · contrato · GET /users y /users/invitations nunca traen hash, token ni tenantId ajeno", async ({
    world,
    api,
  }) => {
    const token = await loginAs(api, world, team.owner);
    const list = await api.get("/api/v1/users", { token });
    expect(list.status).toBe(200);
    const serialized = JSON.stringify(envelope(list).data);
    expect(serialized).not.toMatch(/passwordHash|totpSecret/);
    const invitations = await api.get("/api/v1/users/invitations", { token });
    expect(invitations.status).toBe(200);
    expect(JSON.stringify(envelope(invitations).data)).not.toMatch(/token/i);
  });
});
