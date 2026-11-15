import { TENANT_A } from "@smartprop/test-seed";
import { expect, test } from "../fixtures";
import { hasHorizontalOverflow, seriousViolations } from "../support/axe";
import { loginBackoffice, openBackofficeForm } from "../support/backoffice";
import { loginAs } from "../support/catalog";
import { submitLogin } from "../support/ui";

/**
 * E2E-12 · RF-16 · UC-13 · L09 · M9-04 · Backoffice B1: alta de una inmobiliaria desde la interfaz (genera el comando `onboard` y NO
 * pide ni guarda datos del titular: SEC-15), detalle (estado, suscripcion y salud, funcionalidades, remitente y dominio de
 * email, datos), compuerta de activacion (409 `ACTIVATION_BLOCKED` con lo que falta), onboarding con la checklist guiada de DNS,
 * email y Search Console (RT-18) y permisos (la API decide: un usuario del panel no entra ni por la interfaz ni por la API).
 *
 * Navegador real (Chromium) contra la API real, Postgres real con RLS y dos inmobiliarias (A y B) que NO deben cambiar.
 *
 * Diferencias con el prototipo B1 (declaradas): las columnas de la tabla son las del prototipo mas la salud; el estado se muestra en
 * español («Activa», «Pago vencido») y no con el codigo; «Editar sitio» y «Ver onboarding» se identifican por id y no por slug en la
 * URL (la API no resuelve por slug); el detalle (estado, funcionalidades, remitente, datos) y el onboarding son pantallas nuevas
 * que el prototipo no dibuja (el contrato de M9-01 las define).
 *
 * Que NO cubre (queda para QA M9-06): la activacion exitosa (necesita el smoke test de `onboard` en verde y el dominio de email
 * verificado: FUN-12/NF-06 la prueban con el script real y los fakes de Vercel y de email).
 *
 * Serial; corre en el proyecto `backoffice` (al final, solo).
 */
test.describe.configure({ mode: "serial", timeout: 240_000 });

const UNIQUE = Date.now().toString(36);
const SLUG = `alta-${UNIQUE}`;
const DOMAIN = `${SLUG}.test`;

let tenantId = "";

test("E2E-12 · alta desde B1: crea la inmobiliaria en «En alta», muestra el comando onboard y no guarda ni pide datos de personas", async ({
  page,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const aBefore = await db.fingerprint(A.id);
  const bBefore = await db.fingerprint(B.id);
  const usersBefore = await db.count(`SELECT 1 FROM "User"`);
  const invitationsBefore = await db.count(`SELECT 1 FROM "Invitation"`);

  await loginBackoffice(page, smartpropUrl, world, "alta");
  // Prototipo B1: la lista con las inmobiliarias de la corrida y el boton de alta.
  const table = page.getByRole("table");
  await expect(table.getByRole("row").filter({ hasText: TENANT_A.slug }).first()).toBeVisible();
  await page.getByRole("button", { name: "+ Alta (genera comando onboard)" }).click();
  const dialog = page.getByRole("dialog");
  // SEC-15: el formulario no tiene ningun campo de personas.
  await expect(dialog.getByLabel(/email|titular|dueño/i)).toHaveCount(0);
  await dialog.getByLabel("Identificador").fill(SLUG);
  await dialog.getByLabel("Dominio propio").fill(DOMAIN);
  await dialog.getByRole("button", { name: "Crear inmobiliaria" }).click();
  await expect(dialog.getByLabel("Comando de onboarding")).toHaveText(`pnpm onboard ${SLUG}`);

  const row = await db.one<{ id: string; status: string; domain: string; wave: string }>(
    `SELECT "id", "status", "domain", "wave" FROM "Tenant" WHERE "slug" = $1`,
    [SLUG],
  );
  expect(row).toMatchObject({ status: "provisioning", domain: DOMAIN, wave: "1" });
  tenantId = row.id;

  // Efecto en datos: ni usuarios ni invitaciones nuevos (el titular se invita desde el script); auditoria sin datos de personas.
  expect(await db.count(`SELECT 1 FROM "User"`)).toBe(usersBefore);
  expect(await db.count(`SELECT 1 FROM "Invitation"`)).toBe(invitationsBefore);
  const audit = await db.rows<{ after: unknown }>(
    `SELECT "after" FROM "AuditLog" WHERE "action" = 'admin.tenant.create' AND "entityId" = $1`,
    [tenantId],
  );
  expect(audit).toHaveLength(1);
  expect(JSON.stringify(audit)).not.toMatch(/@/);
  expect(await db.fingerprint(A.id)).toBe(aBefore);
  expect(await db.fingerprint(B.id)).toBe(bBefore);

  // El mismo identificador otra vez: error de campo de la API en el campo, sin crear nada.
  await dialog.getByRole("button", { name: "Cerrar" }).click();
  await page.getByRole("button", { name: "+ Alta (genera comando onboard)" }).click();
  await page.getByRole("dialog").getByLabel("Identificador").fill(SLUG);
  await page.getByRole("dialog").getByLabel("Dominio propio").fill(`otro-${DOMAIN}`);
  await page.getByRole("dialog").getByRole("button", { name: "Crear inmobiliaria" }).click();
  await expect(page.getByRole("dialog").getByText(/Ya existe una inmobiliaria/)).toBeVisible();
  expect(await db.count(`SELECT 1 FROM "Tenant" WHERE "slug" = $1`, [SLUG])).toBe(1);

  // Validacion por campo con el schema compartido (sin llamar a la API).
  await page.getByRole("dialog").getByLabel("Identificador").fill("admin");
  await page.getByRole("dialog").getByRole("button", { name: "Crear inmobiliaria" }).click();
  await expect(
    page.getByRole("dialog").getByText("Ese identificador está reservado"),
  ).toBeVisible();
});

test("E2E-12 · detalle: estado, funcionalidades, remitente y dominio de email, datos; la compuerta de activacion lista lo que falta", async ({
  page,
  world,
  db,
  smartpropUrl,
}) => {
  expect(tenantId).not.toBe("");
  const { A, B } = world.tenants;
  const aBefore = await db.fingerprint(A.id);
  const bBefore = await db.fingerprint(B.id);
  await loginBackoffice(page, smartpropUrl, world, "alta");
  await openBackofficeForm(
    page,
    `${smartpropUrl}/admin/inmobiliarias/${tenantId}`,
    "Estado de la inmobiliaria",
  );

  await expect(page.getByRole("heading", { name: SLUG, level: 1 })).toBeVisible();
  await expect(page.getByText("En alta").first()).toBeVisible();
  await expect(page.getByText("Piloto exento: no tiene suscripción ni cobro (D24).")).toBeVisible();
  // SEC-15: nada de personas en el detalle.
  const text = (await page.locator("main").innerText()).toLowerCase();
  expect(text).not.toMatch(/titular|propietario|usuarios|leads|contactos/);

  // Compuerta de activacion (L09): la API responde 409 ACTIVATION_BLOCKED y la interfaz lista cada bloqueo.
  const status = page.getByRole("form", { name: "Estado de la inmobiliaria" });
  await status.getByLabel("Nuevo estado").selectOption("active");
  await status.getByLabel("Motivo del cambio").fill("Prueba de la compuerta de activación");
  await status.getByRole("button", { name: "Cambiar estado" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Sí, cambiar" }).click();
  await expect(page.getByText("No se puede activar todavía")).toBeVisible();
  await expect(page.getByText("El script onboard no terminó todos sus pasos")).toBeVisible();
  await expect(page.getByText("El smoke test de onboarding no está en verde")).toBeVisible();
  expect(
    (await db.one<{ status: string }>(`SELECT "status" FROM "Tenant" WHERE "id" = $1`, [tenantId]))
      .status,
  ).toBe("provisioning");

  // Funcionalidades: se suma el blog como complemento (la lista completa viaja a la API).
  const features = page.getByRole("region", { name: "Funcionalidades" });
  await features.getByRole("checkbox", { name: "Blog" }).check();
  await features.getByRole("button", { name: "Guardar funcionalidades" }).click();
  await expect(features.getByText("Funcionalidades actualizadas.")).toBeVisible();
  const feature = await db.one<{ enabled: boolean; source: string }>(
    `SELECT "enabled", "source" FROM "TenantFeature" WHERE "tenantId" = $1 AND "featureKey" = 'blog'`,
    [tenantId],
  );
  expect(feature).toEqual({ enabled: true, source: "addon" });

  // Remitente: fuera del dominio de la inmobiliaria la API lo rechaza en el campo; dentro, se guarda «Sin verificar».
  const email = page.getByRole("region", { name: "Remitente de email" });
  await email.getByLabel("Dirección remitente").fill("info@otrodominio.com");
  await email.getByLabel("Nombre visible").fill("Alta de prueba");
  await email.getByRole("button", { name: "Guardar remitente" }).click();
  await expect(
    email.getByText(/debe ser una direcci[oó]n del dominio de la inmobiliaria/),
  ).toBeVisible();
  await email.getByLabel("Dirección remitente").fill(`consultas@${DOMAIN}`);
  await email.getByRole("button", { name: "Guardar remitente" }).click();
  await expect(email.getByText(/Remitente actualizado/)).toBeVisible();
  const sender = await db.one<{ addr: string; st: string }>(
    `SELECT "emailFromAddress" AS addr, "emailDomainStatus" AS st FROM "Tenant" WHERE "id" = $1`,
    [tenantId],
  );
  expect(sender).toEqual({ addr: `consultas@${DOMAIN}`, st: "unverified" });
  // Marcar el dominio como verificado pide confirmacion (manual en el MVP-A, RT-18).
  await email.getByRole("button", { name: "Marcar como verificado" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Sí, marcar" }).click();
  await expect(email.getByRole("button", { name: "Marcar como sin verificar" })).toBeVisible();
  expect(
    (
      await db.one<{ st: string }>(
        `SELECT "emailDomainStatus" AS st FROM "Tenant" WHERE "id" = $1`,
        [tenantId],
      )
    ).st,
  ).toBe("verified");

  // Datos: solo viaja lo que cambio.
  const data = page.getByRole("region", { name: "Datos de la inmobiliaria" });
  await data.getByLabel("Razón social").fill(`Alta ${UNIQUE} SRL`);
  await data.getByRole("button", { name: "Guardar datos" }).click();
  await expect(data.getByText("Datos actualizados.")).toBeVisible();
  expect(
    (
      await db.one<{ n: string }>(`SELECT "legalName" AS n FROM "Tenant" WHERE "id" = $1`, [
        tenantId,
      ])
    ).n,
  ).toBe(`Alta ${UNIQUE} SRL`);
  await data.getByLabel("Dominio propio").fill("mohr.vercel.app");
  await data.getByRole("button", { name: "Guardar datos" }).click();
  await expect(data.getByText(/dominio propio de la inmobiliaria/)).toBeVisible();

  // Auditoria de cada cambio, sin datos de personas ni valores de datos legales; A y B no cambian.
  const audits = await db.rows<{ action: string; after: unknown }>(
    `SELECT "action", "after" FROM "AuditLog" WHERE "entityId" = $1 AND "action" LIKE 'admin.tenant.%'`,
    [tenantId],
  );
  expect(audits.map((a) => a.action).sort()).toEqual(
    expect.arrayContaining([
      "admin.tenant.email_domain_status",
      "admin.tenant.email_sender_update",
      "admin.tenant.features_update",
      "admin.tenant.update",
    ]),
  );
  expect(JSON.stringify(audits)).not.toContain(`Alta ${UNIQUE} SRL`);
  expect(await db.fingerprint(A.id)).toBe(aBefore);
  expect(await db.fingerprint(B.id)).toBe(bBefore);

  expect(await seriousViolations(page)).toEqual([]);
});

test("E2E-12 · onboarding: pasos del script (sin corrida: el comando) y checklist guiada de DNS, email y Search Console con «No aplica» y nota (RT-18)", async ({
  page,
  world,
  db,
  smartpropUrl,
}) => {
  expect(tenantId).not.toBe("");
  await loginBackoffice(page, smartpropUrl, world, "alta");
  await page.goto(`${smartpropUrl}/admin/inmobiliarias/${tenantId}/onboarding`);
  await expect(
    page.getByRole("heading", { name: new RegExp(`Onboarding · ${SLUG}`), level: 1 }),
  ).toBeVisible();
  await expect(page.getByText("Todavía no se ejecutó el onboarding")).toBeVisible();
  await expect(page.getByLabel("Comando")).toHaveText(`pnpm onboard ${SLUG}`);

  const checklist = page.getByRole("region", {
    name: "Checklist guiada de DNS, email y Search Console",
  });
  // El dominio de email quedo verificado en la prueba anterior: ese item se deriva del estado del dominio (una sola fuente de verdad).
  await expect(checklist.getByText("1 de 14 resueltos")).toBeVisible();
  await expect(checklist.getByRole("listitem")).toHaveCount(14);
  for (const group of [
    "DNS y dominio",
    "Email desde el dominio de la inmobiliaria",
    "Search Console",
    "Revisión del cliente",
  ]) {
    await expect(checklist.getByRole("heading", { name: group, exact: true })).toBeVisible();
  }

  await checklist.getByRole("button", { name: /^Marcar hecho: Tenés acceso al DNS/ }).click();
  await expect(checklist.getByText("2 de 14 resueltos")).toBeVisible();
  const done = await db.one<{ status: string; by: string | null }>(
    `SELECT "status", "completedBy" AS by FROM "OnboardingChecklistItem" WHERE "tenantId" = $1 AND "item" = 'dns_access'`,
    [tenantId],
  );
  expect(done.status).toBe("done");
  expect(done.by).not.toBeNull();

  // «No aplica» exige una nota; con una nota corta no se guarda.
  await checklist.getByRole("button", { name: /^No aplica: Propiedad de Search Console/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Nota").fill("no");
  await dialog.getByRole("button", { name: "Marcar «No aplica»" }).click();
  await expect(dialog.getByText(/Explicá por qué el ítem no aplica/).first()).toBeVisible();
  await dialog.getByLabel("Nota").fill("El cliente ya la tenía verificada");
  await dialog.getByRole("button", { name: "Marcar «No aplica»" }).click();
  await expect(checklist.getByText("3 de 14 resueltos")).toBeVisible();
  expect(
    await db.one<{ status: string; note: string | null }>(
      `SELECT "status", "note" FROM "OnboardingChecklistItem" WHERE "tenantId" = $1 AND "item" = 'search_console_property'`,
      [tenantId],
    ),
  ).toEqual({ status: "not_applicable", note: "El cliente ya la tenía verificada" });

  // Deshacer vuelve el item a pendiente.
  await checklist.getByRole("button", { name: /^Deshacer: Tenés acceso al DNS/ }).click();
  await expect(checklist.getByText("2 de 14 resueltos")).toBeVisible();
  expect(
    (
      await db.one<{ status: string }>(
        `SELECT "status" FROM "OnboardingChecklistItem" WHERE "tenantId" = $1 AND "item" = 'dns_access'`,
        [tenantId],
      )
    ).status,
  ).toBe("pending");

  expect(await seriousViolations(page)).toEqual([]);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.reload();
  expect(await hasHorizontalOverflow(page)).toBe(false);
});

test("E2E-12 · permisos: un usuario del panel no entra al backoffice por la interfaz ni por la API (la API decide, no los botones ocultos)", async ({
  page,
  api,
  world,
  smartpropUrl,
}) => {
  const { A } = world.tenants;
  expect(tenantId).not.toBe("");
  const owner = await loginAs(api, world, A.owner);
  for (const [method, path] of [
    ["get", "/api/v1/admin/tenants"],
    ["get", `/api/v1/admin/tenants/${tenantId}`],
    ["get", `/api/v1/admin/tenants/${tenantId}/site/draft`],
    ["get", "/api/v1/admin/errors"],
    ["get", "/api/v1/admin/outbox"],
  ] as const) {
    const result = await api[method](path, { token: owner });
    expect([401, 403], `${method} ${path}`).toContain(result.status);
  }
  const post = await api.post(`/api/v1/admin/tenants/${tenantId}/status`, {
    token: owner,
    data: { to: "canceled", note: "No debería poder" },
  });
  expect([401, 403]).toContain(post.status);

  // Por la interfaz: el panel lo lleva a su area.
  await submitLogin(page, smartpropUrl, A.owner.email, world.password);
  await expect(page).toHaveURL(`${smartpropUrl}/panel`);
  await page.goto(`${smartpropUrl}/admin/inmobiliarias/${tenantId}`);
  await expect(page).toHaveURL(`${smartpropUrl}/panel`);
  await page.goto(`${smartpropUrl}/admin/revision`);
  await expect(page).toHaveURL(`${smartpropUrl}/panel`);
});
