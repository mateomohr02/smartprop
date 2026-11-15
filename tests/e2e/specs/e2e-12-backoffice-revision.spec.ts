import { randomUUID } from "node:crypto";
import { expect, test } from "../fixtures";
import { hasHorizontalOverflow, seriousViolations } from "../support/axe";
import { loginBackoffice } from "../support/backoffice";
import { envelope } from "../support/api";
import {
  adminAction,
  adminLogin,
  findLocality,
  loginAs,
  neighborhoodRow,
  propose,
} from "../support/catalog";
import { setLicense } from "../support/inventory";

/**
 * E2E-12 · B3 · L13 · D9 · D15 · D17 · M9-04 · Revision de ubicaciones pendientes, errores agrupados y envios fallidos del outbox, en
 * el navegador real contra la API real (Postgres real con RLS, A y B).
 *
 * Cubre: ubicaciones pendientes que propone A (aprobar y fusionar desde la interfaz; el creador se ve solo como el slug de su
 * inmobiliaria), errores con sus filtros (estado, app, inmobiliaria, busqueda) y el detalle con el stack REDACTADO mostrado como texto
 * (un stack con HTML no se interpreta), resolver y reabrir con nota (auditada), envios fallidos con reintento y nota, sin contenido del
 * envio (el DTO no trae `payload`), y que el superadmin nunca ve contactos, leads ni usuarios (SEC-15).
 *
 * Diferencias con el prototipo B3 (declaradas): «Ver stack» es una pagina de detalle (no un modal) y «Resuelto» se llama «Resolver»
 * y pide una nota; «Corregir» abre un dialogo con el nombre; las tres secciones tienen filtros y paginas propios en la URL; la lista de
 * errores muestra «Sin conteo» para los que no tienen inmobiliaria (D20: no cuentan repeticiones).
 *
 * Los errores y los envios se siembran en la base (rol `migrator`): la API los escribe solo ante fallas reales. Serial; proyecto
 * `backoffice`.
 */
test.describe.configure({ mode: "serial", timeout: 240_000 });

const UNIQUE = Date.now().toString(36);
const ERROR_TYPE = `TypeError${UNIQUE}`;
const STACK = `${ERROR_TYPE}: x\n    at render (app.js:1:1)\n<img src=x onerror="document.title='pwned'">`;
const SECRET_PAYLOAD = `payload-secreto-${UNIQUE}`;

const ids = {
  siteError: randomUUID(),
  apiError: randomUUID(),
  job: randomUUID(),
};

test.afterAll(async ({ db }) => {
  await db.exec(`DELETE FROM "ErrorLog" WHERE "id" = ANY($1::uuid[])`, [
    [ids.siteError, ids.apiError],
  ]);
  await db.exec(`DELETE FROM "OutboxJob" WHERE "id" = $1`, [ids.job]);
});

test("E2E-12 · B3 · ubicaciones pendientes: aprobar y fusionar desde la interfaz; el barrio fusionado queda como alias y B no cambia", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  await setLicense(db, A.id);
  const owner = await loginAs(api, world, A.owner);
  const bBefore = await db.fingerprint(B.id);
  const crespo = await findLocality(api, owner, "Crespo", "Entre Ríos");

  // Nombres casi iguales: el destino aparece entre los «Parecidos» del origen.
  const sourceName = `Villa Los Aromos ${UNIQUE}`;
  const targetName = `Villa Los Aromos ${UNIQUE}b`;
  const approveName = `Barrio Aprobar ${UNIQUE}`;
  const ids3: string[] = [];
  for (const name of [sourceName, targetName, approveName]) {
    const created = await propose(api, owner, crespo.id, name);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    ids3.push((envelope(created).data as { neighborhood: { id: string } }).neighborhood.id);
  }
  const [sourceId, targetId, approveId] = ids3 as [string, string, string];
  // El destino de una fusion tiene que estar aprobado: lo aprueba otra cuenta del superadmin por la API.
  const apiAdmin = await adminLogin(api, world, "revisionapi");
  expect((await api.post(adminAction(targetId, "approve"), { token: apiAdmin })).status).toBe(200);

  await loginBackoffice(page, smartpropUrl, world, "revision");
  await page.goto(`${smartpropUrl}/admin/revision`);
  const locations = page.getByRole("region", { name: "Ubicaciones pendientes" });
  const sourceRow = locations.getByRole("row").filter({ hasText: sourceName });
  // El creador se muestra solo por el slug de su inmobiliaria (D20: ningun dato de personas).
  await expect(sourceRow).toContainText(A.slug);
  await expect(sourceRow).toContainText("Crespo");
  await expect(sourceRow).toContainText(targetName);

  // Aprobar.
  await locations.getByRole("button", { name: `Aprobar: ${approveName}` }).click();
  await expect(page.getByText("Barrio aprobado.")).toBeVisible();
  expect((await neighborhoodRow(db, approveId)).reviewStatus).toBe("approved");

  // Fusionar: pide confirmacion; el origen queda como alias del destino.
  await locations.getByRole("button", { name: `Fusionar con «${targetName}»` }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(`Fusionar «${sourceName}» con «${targetName}»`)).toBeVisible();
  await dialog.getByRole("button", { name: "Sí, fusionar" }).click();
  await expect(page.getByText(/Barrios fusionados\./)).toBeVisible();
  const merged = await neighborhoodRow(db, sourceId);
  expect(merged.aliasOfId).toBe(targetId);
  expect(await db.fingerprint(B.id)).toBe(bBefore);
  await expect(locations.getByRole("row").filter({ hasText: sourceName })).toHaveCount(0);
});

test("E2E-12 · B3 · errores: filtros, detalle con stack redactado como texto, resolver y reabrir con nota (auditada)", async ({
  page,
  world,
  db,
  smartpropUrl,
}) => {
  const { A } = world.tenants;
  await db.exec(
    `INSERT INTO "ErrorLog" ("id","fingerprint","source","errorType","message","stack","route","method","tenantId","release","count")
     VALUES ($1,$2,'site',$3,'Cannot read properties of undefined',$7,'/propiedades/[slug]','GET',$4,'a1b2c3d',37),
            ($5,$6,'api',$3,'Falla sin inmobiliaria',NULL,'/api/v1/x','POST',NULL,'a1b2c3d',1)`,
    [ids.siteError, `fp-site-${UNIQUE}`, ERROR_TYPE, A.id, ids.apiError, `fp-api-${UNIQUE}`, STACK],
  );

  await loginBackoffice(page, smartpropUrl, world, "revision");
  await page.goto(`${smartpropUrl}/admin/revision?q=${ERROR_TYPE}`);
  const errors = page.getByRole("region", { name: "Errores" });
  const siteRow = errors.getByRole("row").filter({ hasText: "Cannot read properties" });
  await expect(siteRow).toContainText(A.slug);
  await expect(siteRow).toContainText("37");
  await expect(siteRow).toContainText("Sitio");
  const apiRow = errors.getByRole("row").filter({ hasText: "Falla sin inmobiliaria" });
  await expect(apiRow).toContainText("Sin conteo");

  // Filtros: por app y por «sin inmobiliaria».
  await page.goto(`${smartpropUrl}/admin/revision?q=${ERROR_TYPE}&app=api`);
  await expect(errors.getByRole("row").filter({ hasText: "Cannot read properties" })).toHaveCount(
    0,
  );
  await expect(errors.getByRole("row").filter({ hasText: "Falla sin inmobiliaria" })).toHaveCount(
    1,
  );
  await page.goto(`${smartpropUrl}/admin/revision?q=${ERROR_TYPE}&inmobiliaria=sin`);
  await expect(errors.getByRole("row").filter({ hasText: "Falla sin inmobiliaria" })).toHaveCount(
    1,
  );
  await expect(errors.getByRole("row").filter({ hasText: "Cannot read properties" })).toHaveCount(
    0,
  );

  // Detalle: el stack se muestra como texto y no se interpreta.
  await page.goto(`${smartpropUrl}/admin/revision?q=${ERROR_TYPE}`);
  await errors
    .getByRole("row")
    .filter({ hasText: "Cannot read properties" })
    .getByRole("link", { name: /^Ver stack/ })
    .click();
  await expect(page).toHaveURL(new RegExp(`/admin/revision/errores/${ids.siteError}$`));
  await expect(page.getByRole("heading", { name: "Detalle del error", level: 1 })).toBeVisible();
  await expect(page.locator("pre")).toContainText(`<img src=x onerror=`);
  expect(await page.locator("main img").count()).toBe(0);
  expect(await page.title()).not.toBe("pwned");
  expect(await seriousViolations(page)).toEqual([]);

  // Resolver exige una nota de 5 caracteres o mas.
  await page.getByRole("button", { name: /^Marcar como resuelto/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Nota").fill("ok");
  await dialog.getByRole("button", { name: "Marcar como resuelto" }).click();
  await expect(dialog.getByText(/al menos 5 caracteres/)).toBeVisible();
  await dialog.getByLabel("Nota").fill(`Corregido ${UNIQUE}`);
  await dialog.getByRole("button", { name: "Marcar como resuelto" }).click();
  await expect(page.getByText("Error resuelto.")).toBeVisible();
  expect(
    (
      await db.one<{ status: string }>(`SELECT "status" FROM "ErrorLog" WHERE "id" = $1`, [
        ids.siteError,
      ])
    ).status,
  ).toBe("resolved");
  const audit = await db.rows<{ after: { to: string; note: string } }>(
    `SELECT "after" FROM "AuditLog" WHERE "action" = 'admin.error.resolve' AND "entityId" = $1`,
    [ids.siteError],
  );
  expect(audit).toHaveLength(1);
  expect(audit[0]?.after).toMatchObject({ to: "resolved", note: `Corregido ${UNIQUE}` });

  // Reabrir con nota la vuelve a «Abierto».
  await page.reload();
  await page.getByRole("button", { name: /^Reabrir el error/ }).click();
  await page.getByRole("dialog").getByLabel("Nota").fill("Volvió a ocurrir en producción");
  await page.getByRole("dialog").getByRole("button", { name: "Reabrir el error" }).click();
  await expect(page.getByText("Error reabierto.")).toBeVisible();
  expect(
    (
      await db.one<{ status: string }>(`SELECT "status" FROM "ErrorLog" WHERE "id" = $1`, [
        ids.siteError,
      ])
    ).status,
  ).toBe("open");

  // Un id que no existe: pantalla propia, no un error generico.
  await page.goto(`${smartpropUrl}/admin/revision/errores/${randomUUID()}`);
  await expect(page.getByRole("heading", { name: "No encontramos ese error" })).toBeVisible();
});

test("E2E-12 · B3 · envios fallidos: solo ids y estado (sin contenido), reintento con nota (auditado) y el superadmin no ve personas", async ({
  page,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const bBefore = await db.fingerprint(B.id);
  const key = `site:${A.id}:v${900_000 + (Date.now() % 90_000)}:revalidate`;
  await db.exec(
    `INSERT INTO "OutboxJob" ("id","tenantId","type","payload","idempotencyKey","status","attempts","lastError")
     VALUES ($1,$2,'revalidate',$3::jsonb,$4,'failed',6,'timeout')`,
    [ids.job, A.id, JSON.stringify({ secret: SECRET_PAYLOAD }), key],
  );

  await loginBackoffice(page, smartpropUrl, world, "revision");
  await page.goto(`${smartpropUrl}/admin/revision?env_tipo=revalidate`);
  const outbox = page.getByRole("region", { name: "Envíos fallidos (outbox)" });
  const row = outbox.getByRole("row").filter({ hasText: key });
  await expect(row).toContainText("Actualización del sitio");
  await expect(row).toContainText(A.slug);
  await expect(row).toContainText("6");
  await expect(row).toContainText("timeout");
  // Solo ids y estado: el contenido del envio no llega a la pantalla (el DTO no lo trae).
  expect(await page.locator("body").innerText()).not.toContain(SECRET_PAYLOAD);
  // El superadmin nunca ve contactos, leads ni usuarios (SEC-15): nada de emails de personas en la pantalla.
  expect(await page.locator("main").innerText()).not.toMatch(/[\w.+-]+@example\.com/);

  await row.getByRole("button", { name: /^Reintentar/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Nota (queda en la auditoría)").fill("El sitio ya responde");
  await dialog.getByRole("button", { name: "Reintentar" }).click();
  await expect(outbox.getByRole("row").filter({ hasText: key })).toHaveCount(0);
  const job = await db.one<{ status: string; attempts: number }>(
    `SELECT "status", "attempts" FROM "OutboxJob" WHERE "id" = $1`,
    [ids.job],
  );
  expect(job).toEqual({ status: "pending", attempts: 0 });
  expect(
    await db.count(
      `SELECT 1 FROM "AuditLog" WHERE "action" = 'admin.outbox.retry' AND "entityId" = $1`,
      [ids.job],
    ),
  ).toBe(1);
  expect(await db.fingerprint(B.id)).toBe(bBefore);
});

test("E2E-12 · B3 · accesibilidad y movil: axe sin errores graves y sin desborde horizontal", async ({
  page,
  world,
  smartpropUrl,
}) => {
  await loginBackoffice(page, smartpropUrl, world, "revision");
  await page.goto(`${smartpropUrl}/admin/revision`);
  await expect(page.getByRole("heading", { name: "Revisión y errores", level: 1 })).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);
  // Teclado: los controles se alcanzan con Tab y el foco se ve.
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("BODY");
  await page.setViewportSize({ width: 375, height: 812 });
  await page.reload();
  expect(await hasHorizontalOverflow(page)).toBe(false);
});
