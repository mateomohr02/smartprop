import type { APIRequestContext } from "@playwright/test";
import { PLAN_FEATURES, buildFeaturesSnapshot } from "@smartprop/shared";
import { TENANT_A } from "@smartprop/test-seed";
import { URLS } from "../environment";
import { exclusiveWorker, expect, test } from "../fixtures";
import { hasHorizontalOverflow, seriousViolations } from "../support/axe";
import { loginBackoffice, openBackofficeForm } from "../support/backoffice";
import type { TestDb } from "../support/db";
import { waitForQuietSite } from "../support/revalidation-ledger";
import { invalidateSite, siteConfigFingerprint, siteUrlOf } from "../support/site";
import { SITE_EXPECTATIONS } from "../support/site-config";

/**
 * E2E-05 · UC-14 · L07 · M9-04 · El superadmin edita el borrador de A en el backoffice real (Chromium contra la API real, Postgres
 * real con RLS, dos inmobiliarias y el worker controlable) → vista previa protegida → publica → el sitio de A cambia y el de B no →
 * vuelve a una version anterior (con aviso de `discardDraft`) y el sitio de A vuelve a esa version.
 *
 * Que cubre ademas: validacion por campo con el schema compartido, conflicto de edicion (`expectedUpdatedAt`), versiones
 * permanentes en `TenantSiteVersion`, `OutboxJob` de revalidacion en la misma transaccion, auditoria sin datos personales, tokens
 * solo en cookies httpOnly (nada en localStorage), foco y teclado, axe sin errores graves y movil sin desborde.
 *
 * Diferencias con el prototipo B2 (declaradas): el prototipo dibuja la vista previa como un iframe y un selector de versiones en
 * la barra; la implementacion abre la direccion firmada de la vista previa en otra pestaña (la CSP del backoffice no admite un
 * origen externo en un frame y el token no debe quedar en el DOM) y lista las versiones en un panel con «Volver a esta version».
 * Las secciones se ordenan con botones «Subir/Bajar» en vez de arrastrar (accesible por teclado).
 *
 * Que NO cubre (queda para QA M9-06 / M9-05): seguir la direccion de la vista previa hasta el sitio (draft mode, M9-05: en la
 * corrida el sitio sirve por http y la API exige una direccion https), el plan real que bloquea una seccion (L07 «secciones
 * permitidas por el plan») y el segundo idioma.
 *
 * Serial, con el worker en exclusiva y en el proyecto `backoffice` (corre al final y solo: cambia la configuracion publicada de A
 * y la deja como estaba).
 */
test.describe.configure({ mode: "serial", timeout: 240_000 });
exclusiveWorker();

const UNIQUE = Date.now().toString(36);
const HEADLINE_ONE = `Titular uno ${UNIQUE}`;
const HEADLINE_TWO = `Titular dos ${UNIQUE}`;
const HEADLINE_THREE = `Titular tres ${UNIQUE}`;
const ORIGINAL_HEADLINE = SITE_EXPECTATIONS.A.headline;
const HEADLINE_FIELD = "Titular (Español, principal)";
const SAVE = "Guardar borrador";

interface SiteRow {
  publishedVersion: number;
  published: string;
  draft: string | null;
  hasDraftChanges: boolean;
}

const siteRow = (db: TestDb, tenantId: string): Promise<SiteRow> =>
  db.one<SiteRow>(
    `SELECT "publishedVersion",
            "publishedConfig"->'sections'->0->'props'->'headline'->>'es' AS published,
            "draftConfig"->'sections'->0->'props'->'headline'->>'es' AS draft,
            ("draftConfig" IS NOT NULL AND "draftConfig" IS DISTINCT FROM "publishedConfig") AS "hasDraftChanges"
     FROM "TenantSite" WHERE "tenantId" = $1`,
    [tenantId],
  );

const home = async (request: APIRequestContext, url: string) => (await request.get(url)).text();

let original: { config: unknown; version: number; siteUrl: string | null } | null = null;

/**
 * Plan de A al empezar, para devolverlo. Esta prueba NECESITA a A en el plan Base (sin segundo idioma: el portugues de su sitio
 * es lo que la API rechaza y la interfaz avisa), pero otros specs (billing, planes, i18n) le dejan a A una suscripcion Premium o
 * filas `TenantFeature`. Se fija de forma explicita al empezar y se restaura al terminar: no depende del orden de la corrida.
 */
let planOfA: {
  snapshots: { id: string; featuresSnapshot: unknown }[];
  features: { featureKey: string; enabled: boolean; source: string; config: unknown }[];
} | null = null;

test.beforeAll(async ({ worker, world, db }) => {
  const { A, B } = world.tenants;
  worker.revalidator.forwardTo({
    [A.domain ?? ""]: URLS.siteA,
    [B.domain ?? ""]: URLS.siteB,
  });
  planOfA = {
    snapshots: await db.rows(
      `SELECT "id", "featuresSnapshot" FROM "Subscription" WHERE "tenantId" = $1`,
      [A.id],
    ),
    features: await db.rows(
      `SELECT "featureKey", "enabled", "source", "config" FROM "TenantFeature" WHERE "tenantId" = $1`,
      [A.id],
    ),
  };
  await db.exec(`UPDATE "Subscription" SET "featuresSnapshot" = $2::jsonb WHERE "tenantId" = $1`, [
    A.id,
    JSON.stringify(buildFeaturesSnapshot("base", PLAN_FEATURES.base)),
  ]);
  await db.exec(`DELETE FROM "TenantFeature" WHERE "tenantId" = $1`, [A.id]);
});

test.afterAll(async ({ worker, db, world, request }) => {
  worker.revalidator.clearForwarding();
  const { A: tenantA } = world.tenants;
  if (planOfA !== null) {
    for (const row of planOfA.snapshots) {
      await db.exec(`UPDATE "Subscription" SET "featuresSnapshot" = $2::jsonb WHERE "id" = $1`, [
        row.id,
        JSON.stringify(row.featuresSnapshot),
      ]);
    }
    await db.exec(`DELETE FROM "TenantFeature" WHERE "tenantId" = $1`, [tenantA.id]);
    for (const row of planOfA.features) {
      await db.exec(
        `INSERT INTO "TenantFeature" ("tenantId","featureKey","enabled","source","config") VALUES ($1,$2,$3,$4,$5::jsonb)`,
        [tenantA.id, row.featureKey, row.enabled, row.source, JSON.stringify(row.config)],
      );
    }
  }
  if (original === null) return;
  // Deja a A como estaba (lo publicado, el borrador, el contador y las versiones que creo esta prueba).
  const { A } = world.tenants;
  await db.exec(
    `UPDATE "TenantSite" SET "publishedConfig" = $2::jsonb, "draftConfig" = $2::jsonb, "publishedVersion" = $3,
            "draftUpdatedAt" = NULL, "draftUpdatedBy" = NULL WHERE "tenantId" = $1`,
    [A.id, JSON.stringify(original.config), original.version],
  );
  await db.exec(`DELETE FROM "TenantSiteVersion" WHERE "tenantId" = $1 AND "version" > $2`, [
    A.id,
    original.version,
  ]);
  await db.execAsSuperadmin(`UPDATE "Tenant" SET "siteUrl" = $2 WHERE "id" = $1`, [
    A.id,
    original.siteUrl,
  ]);
  await invalidateSite(request, world, "A");
});

test("E2E-05 · UC-14 · L07 · borrador de A → vista previa → publica (v+1) → el sitio de A cambia y el de B no → publica de nuevo (v+2)", async ({
  page,
  world,
  db,
  worker,
  request,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const before = await db.one<{ config: unknown; version: number; siteUrl: string | null }>(
    `SELECT s."publishedConfig" AS config, s."publishedVersion" AS version, t."siteUrl"
     FROM "TenantSite" s JOIN "Tenant" t ON t."id" = s."tenantId" WHERE s."tenantId" = $1`,
    [A.id],
  );
  original = before;
  const bBefore = await siteConfigFingerprint(db, B.id);
  const bHomeBefore = await home(request, siteUrlOf("B"));
  expect(await home(request, siteUrlOf("A"))).toContain(ORIGINAL_HEADLINE);

  await loginBackoffice(page, smartpropUrl, world, "editor");

  // B1 -> "Editar sitio" de A (prototipo B1): la fila de A lleva al editor.
  await page
    .getByRole("row")
    .filter({ hasText: TENANT_A.slug })
    .first()
    .getByRole("link", { name: "Editar sitio" })
    .click();
  await expect(page).toHaveURL(`${smartpropUrl}/admin/inmobiliarias/${A.id}/sitio`);
  const formName = `${TENANT_A.name} · sitio`;
  await openBackofficeForm(page, page.url(), formName);
  await expect(page.getByText("Sin cambios pendientes").first()).toBeVisible();
  await expect(page.getByText(`Versión publicada: v${before.version}`)).toBeVisible();

  // 1. Validacion por campo con el schema compartido: sin titular no se guarda y no se llama a la API.
  const headline = page.getByLabel(HEADLINE_FIELD);
  await headline.fill("");
  await page.getByRole("button", { name: SAVE }).first().click();
  // Sin texto en ningun idioma el schema compartido pide al menos uno.
  await expect(page.getByText("Cargá el texto en al menos un idioma")).toBeVisible();
  expect((await siteRow(db, A.id)).draft).toBe(ORIGINAL_HEADLINE);
  expect((await siteRow(db, A.id)).published).toBe(ORIGINAL_HEADLINE);
  // Con texto solo en portugues, falta el idioma principal (es el respaldo de los demas).
  await page.getByLabel("Titular (Portugués)").fill(`Titular em português ${UNIQUE}`);
  await page.getByRole("button", { name: SAVE }).first().click();
  await expect(page.getByText("Falta el texto en el idioma principal (es)")).toBeVisible();
  expect((await siteRow(db, A.id)).draft).toBe(ORIGINAL_HEADLINE);
  await page.getByLabel("Titular (Portugués)").fill("");

  // El sitio de A trae el portugues habilitado pero su plan no incluye el segundo idioma: la interfaz lo avisa (plan del cliente) y
  // la API no deja guardar ni publicar hasta que se deshabilite (L07 «secciones permitidas por el plan»).
  await expect(
    page.getByText("El segundo idioma no está incluido en el plan del cliente"),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Publicar" })).toBeDisabled();
  await headline.fill(HEADLINE_ONE);
  await page.getByRole("button", { name: SAVE }).first().click();
  await expect(
    page.getByText("El segundo idioma no está incluido en el plan del cliente").first(),
  ).toBeVisible();
  expect((await siteRow(db, A.id)).draft).toBe(ORIGINAL_HEADLINE);
  await page.getByRole("checkbox", { name: "Portugués" }).uncheck();

  // 2. Guardar el borrador: queda en `draftConfig`, lo publicado y el sitio NO cambian.
  await headline.fill(HEADLINE_ONE);
  await page.getByRole("button", { name: SAVE }).first().click();
  await expect(page.getByText("Borrador guardado.")).toBeVisible();
  await expect(page.getByText("Borrador sin publicar")).toBeVisible();
  const afterSave = await siteRow(db, A.id);
  expect(afterSave.draft).toBe(HEADLINE_ONE);
  expect(afterSave.published).toBe(ORIGINAL_HEADLINE);
  expect(afterSave.publishedVersion).toBe(before.version);
  expect(await home(request, siteUrlOf("A"))).toContain(ORIGINAL_HEADLINE);
  expect(
    await db.count(
      `SELECT 1 FROM "AuditLog" WHERE "action" = 'admin.site.draft_save' AND "entityId" = $1`,
      [A.id],
    ),
  ).toBeGreaterThan(0);

  // 3. Vista previa: un enlace firmado que abre en otra pestaña sin referrer. La API exige una direccion https: se carga la de A.
  await db.execAsSuperadmin(`UPDATE "Tenant" SET "siteUrl" = $2 WHERE "id" = $1`, [
    A.id,
    `https://${A.domain ?? "a.test"}`,
  ]);
  await page.getByRole("button", { name: "Vista previa" }).click();
  const preview = page.getByRole("link", { name: "Abrir la vista previa" });
  await expect(preview).toBeVisible();
  expect(await preview.getAttribute("href")).toMatch(
    new RegExp(`^https://${A.domain ?? "a.test"}/api/preview\\?`),
  );
  expect(await preview.getAttribute("target")).toBe("_blank");
  expect(await preview.getAttribute("rel")).toBe("noopener noreferrer");

  // El paso 5 afirma que el sitio sigue viejo hasta que corra el worker: no puede haber una segunda invalidacion de A pendiente de antes.
  await waitForQuietSite(siteUrlOf("A"));
  // Esa segunda invalidacion dejo la home sin cache: se la vuelve a generar (con el titular viejo) ANTES de publicar.
  expect(await home(request, siteUrlOf("A"))).toContain(ORIGINAL_HEADLINE);

  // 4. Publicar: confirmacion con nota; version nueva, auditoria y revalidacion en la misma transaccion (outbox).
  await page.getByRole("button", { name: "Publicar" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Nota de la versión (opcional)").fill(`Portada ${UNIQUE}`);
  await dialog.getByRole("button", { name: "Sí, publicar" }).click();
  const v1 = before.version + 1;
  await expect(page.getByText(`Versión ${v1} publicada.`, { exact: false })).toBeVisible();
  const published = await siteRow(db, A.id);
  expect(published.publishedVersion).toBe(v1);
  expect(published.published).toBe(HEADLINE_ONE);
  const versionRow = await db.one<{ status: string; note: string | null; restored: number | null }>(
    `SELECT "status", "note", "restoredFromVersion" AS restored FROM "TenantSiteVersion"
     WHERE "tenantId" = $1 AND "version" = $2`,
    [A.id, v1],
  );
  expect(versionRow).toEqual({ status: "published", note: `Portada ${UNIQUE}`, restored: null });
  expect(
    await db.count(
      `SELECT 1 FROM "OutboxJob" WHERE "tenantId" = $1 AND "type" = 'revalidate' AND "idempotencyKey" = $2`,
      [A.id, `${A.id}:site:${A.id}:v${v1}:revalidate`],
    ),
  ).toBe(1);

  // 5. Mientras el worker no corra el sitio sigue con la version vieja; despues del worker cambia en A y B no se entera.
  expect(await home(request, siteUrlOf("A"))).toContain(ORIGINAL_HEADLINE);
  const summary = await worker.runOnce({ tenantIds: [A.id] });
  expect(summary.failed).toBe(0);
  await expect
    .poll(() => home(request, siteUrlOf("A")), { timeout: 15_000 })
    .toContain(HEADLINE_ONE);
  expect(await home(request, siteUrlOf("B"))).toBe(bHomeBefore);
  expect(await siteConfigFingerprint(db, B.id)).toBe(bBefore);
  for (const call of worker.revalidator.calls) {
    if (call.host === A.domain) expect(JSON.stringify(call.tags)).not.toContain(B.id);
  }

  // 6. Segunda publicacion (v+2) para tener una version anterior a la que volver.
  await page.reload();
  await openBackofficeForm(page, page.url(), formName);
  await page.getByLabel(HEADLINE_FIELD).fill(HEADLINE_TWO);
  await page.getByRole("button", { name: SAVE }).first().click();
  await expect(page.getByText("Borrador guardado.")).toBeVisible();
  await page.getByRole("button", { name: "Publicar" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Sí, publicar" }).click();
  await expect(page.getByText(`Versión ${v1 + 1} publicada.`, { exact: false })).toBeVisible();
  expect((await siteRow(db, A.id)).publishedVersion).toBe(v1 + 1);

  // Seguridad: ningun token en el almacenamiento del navegador (solo cookies httpOnly).
  const exposed = await page.evaluate(() => ({
    local: { ...localStorage },
    session: { ...sessionStorage },
    cookie: document.cookie,
  }));
  expect(exposed).toEqual({ local: {}, session: {}, cookie: "" });
});

test("E2E-05 · UC-14 · L07 · conflicto de edicion, rollback con aviso de `discardDraft` (versiones nuevas e inmutables) y el sitio de A vuelve a la version elegida", async ({
  page,
  world,
  db,
  worker,
  request,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const bBefore = await siteConfigFingerprint(db, B.id);
  const bHomeBefore = await home(request, siteUrlOf("B"));
  const current = (await siteRow(db, A.id)).publishedVersion;
  const target = current - 1; // la publicada en el primer test (HEADLINE_ONE)
  const formName = `${TENANT_A.name} · sitio`;
  const editorUrl = `${smartpropUrl}/admin/inmobiliarias/${A.id}/sitio`;

  await loginBackoffice(page, smartpropUrl, world, "editor");
  await openBackofficeForm(page, editorUrl, formName);

  // Conflicto: otra persona guarda el borrador mientras este lo edita (`expectedUpdatedAt`).
  await page.getByLabel(HEADLINE_FIELD).fill("Cambio que no debe pisar");
  await db.exec(
    `UPDATE "TenantSite" SET "draftUpdatedAt" = now() + interval '1 second' WHERE "tenantId" = $1`,
    [A.id],
  );
  await page.getByRole("button", { name: SAVE }).first().click();
  await expect(page.getByText("Otra persona guardó el borrador", { exact: false })).toBeVisible();
  expect((await siteRow(db, A.id)).draft).toBe(HEADLINE_TWO);
  await expect(page.getByRole("button", { name: SAVE }).first()).toBeDisabled();
  await page.getByRole("button", { name: "Recargar el borrador" }).click();
  await expect(page.getByLabel(HEADLINE_FIELD)).toHaveValue(HEADLINE_TWO);

  // Un borrador con cambios sin publicar: volver a una version anterior pide confirmar que se descarta.
  await page.getByLabel(HEADLINE_FIELD).fill(HEADLINE_THREE);
  await page.getByRole("button", { name: SAVE }).first().click();
  await expect(page.getByText("Borrador guardado.")).toBeVisible();
  expect((await siteRow(db, A.id)).draft).toBe(HEADLINE_THREE);

  const versions = page.getByRole("region", { name: "Versiones" });
  await expect(versions.getByText("Vigente")).toBeVisible();
  await expect(
    versions.getByRole("button", { name: new RegExp(`Volver a esta versión: v${current}$`) }),
  ).toHaveCount(0);
  await versions
    .getByRole("button", { name: new RegExp(`Volver a esta versión: v${target}$`) })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(`¿Volver a la versión ${target}?`)).toBeVisible();
  await expect(dialog.getByRole("alert")).toContainText("se descartan");
  // Cancelar no toca nada.
  await dialog.getByRole("button", { name: "Cancelar" }).click();
  expect((await siteRow(db, A.id)).publishedVersion).toBe(current);
  await versions
    .getByRole("button", { name: new RegExp(`Volver a esta versión: v${target}$`) })
    .click();
  await page.getByRole("dialog").getByRole("button", { name: "Sí, volver" }).click();
  const next = current + 1;
  await expect(page.getByText(`la versión ${next} quedó vigente`, { exact: false })).toBeVisible();

  // Rollback = version NUEVA que copia la elegida; el historial no se reescribe; el borrador se reemplaza.
  const rolled = await siteRow(db, A.id);
  expect(rolled.publishedVersion).toBe(next);
  expect(rolled.published).toBe(HEADLINE_ONE);
  expect(rolled.draft).toBe(HEADLINE_ONE);
  const rows = await db.rows<{ version: number; status: string; restored: number | null }>(
    `SELECT "version", "status", "restoredFromVersion" AS restored FROM "TenantSiteVersion"
     WHERE "tenantId" = $1 AND "version" >= $2 ORDER BY "version"`,
    [A.id, target],
  );
  expect(rows).toEqual([
    { version: target, status: "published", restored: null },
    { version: current, status: "published", restored: null },
    { version: next, status: "rolled_back", restored: target },
  ]);
  await expect(page.getByLabel(HEADLINE_FIELD)).toHaveValue(HEADLINE_ONE);
  await expect(page.getByText("Sin cambios pendientes").first()).toBeVisible();
  await expect(versions.getByText(`Restaura la v${target}`)).toBeVisible();

  // El sitio de A vuelve a la version elegida tras el worker y B no cambia.
  await worker.runOnce({ tenantIds: [A.id] });
  await expect
    .poll(() => home(request, siteUrlOf("A")), { timeout: 15_000 })
    .toContain(HEADLINE_ONE);
  expect(await home(request, siteUrlOf("A"))).not.toContain(HEADLINE_TWO);
  expect(await home(request, siteUrlOf("B"))).toBe(bHomeBefore);
  expect(await siteConfigFingerprint(db, B.id)).toBe(bBefore);

  // Auditoria: sin datos personales (ni la configuracion completa) y solo del superadmin.
  const audit = await db.rows<{ after: unknown }>(
    `SELECT "after" FROM "AuditLog" WHERE "action" = 'admin.site.rollback' AND "entityId" = $1`,
    [A.id],
  );
  expect(audit.length).toBeGreaterThan(0);
  expect(JSON.stringify(audit)).not.toMatch(/@|"sections"|"legal"/);
});

test("E2E-05 · accesibilidad y movil del editor: axe sin errores graves, foco visible y sin desborde horizontal", async ({
  page,
  world,
  smartpropUrl,
}) => {
  const { A } = world.tenants;
  await loginBackoffice(page, smartpropUrl, world, "editor");
  await openBackofficeForm(
    page,
    `${smartpropUrl}/admin/inmobiliarias/${A.id}/sitio`,
    `${TENANT_A.name} · sitio`,
  );
  expect(await seriousViolations(page)).toEqual([]);

  // Teclado: el foco llega al primer control del formulario y se ve.
  await page.getByLabel("Nombre comercial").focus();
  const outline = await page.evaluate(
    () => getComputedStyle(document.activeElement as Element).outlineStyle,
  );
  expect(outline).not.toBe("none");

  await page.setViewportSize({ width: 375, height: 812 });
  await page.reload();
  await openBackofficeForm(page, page.url(), `${TENANT_A.name} · sitio`);
  expect(await hasHorizontalOverflow(page)).toBe(false);
  await page.goto(`${smartpropUrl}/admin`);
  expect(await hasHorizontalOverflow(page)).toBe(false);
});
