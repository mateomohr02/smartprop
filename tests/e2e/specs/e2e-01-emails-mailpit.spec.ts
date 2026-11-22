import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect, exclusiveWorker, test } from "../fixtures";
import { createApi } from "../support/api";
import { loginAs } from "../support/catalog";
import type { TestDb } from "../support/db";
import {
  asVisitor,
  clearFaults,
  failResend,
  fillInquiry,
  inquirySlot,
  inquirySubmit,
  openInquiry,
  stubTurnstile,
} from "../support/inquiry";
import { accountLink, newestMailTo } from "../support/account-emails";
import { expectThemedHtml, publishedPrimary } from "../support/email-theme";
import { fullMailsTo, mailsTo, type Mail } from "../support/mailpit";
import {
  detailUrl,
  seedListing,
  stubExternalImages,
  uniqueTitle,
  type SeededListing,
} from "../support/site";
import { openHydrated, submitLogin } from "../support/ui";
import { WORKER_DEFAULTS } from "../support/worker";

/**
 * E2E-01 COMPLETO (M5-06) · L03 · consulta desde el sitio → lead en el panel → EMAILS REALES en Mailpit. El worker de la
 * prueba es el mismo codigo del worker real con el reloj de prueba (`runOnce`, `advance`: sin esperas fijas) y envia por
 * `ResendEmailSender` REAL contra el fake de Resend, que reenvia a Mailpit (ver `support/worker.ts` y `support/mailpit.ts`).
 * Se leen los correos (destinatarios, remitente, Reply-To, asunto, cuerpo de texto y que no haya HTML).
 *
 * Cubre: aviso a la inmobiliaria (al agente asignado, o a owner y admins) < 1 minuto, confirmacion al visitante SOLO en el
 * primer contacto del lead, remitente del dominio del tenant verificado vs. respaldo de SmartProp (y la regla del dominio
 * exacto), Reply-To solo en lo que recibe el visitante, escape de contenido hostil (SEC-06 en mensajes: sin marcado ni
 * enlaces), el panel mostrando el mismo contenido como texto, reintento con espera creciente sin duplicar (FUN-02), agotamiento
 * (`failed` + `admin_alert` por email) y el aislamiento (nada llega a los usuarios de B; B no cambia).
 *
 * Serial y con el worker en exclusiva; corre en el proyecto `catalogo` (despues del resto). El tenant A cambia su remitente
 * (columnas `Tenant.email*`, que hoy fija el superadmin y todavia no tiene pantalla: M9) y se restaura al terminar.
 */
test.describe.configure({ mode: "serial" });
exclusiveWorker();

const FALLBACK_FROM = "avisos@smartprop.example.com";
const ALERT_TO = "alertas@smartprop.example.com";
const TENANT_FROM = "consultas@alfa.example.com";
const TENANT_NAME = "Inmobiliaria Alfa";
const TENANT_REPLY_TO = "contacto@alfa.example.com";

const uniqueEmail = (label: string): string => `${label}-${randomUUID().slice(0, 8)}@example.com`;

async function setSender(
  db: TestDb,
  tenantId: string,
  config: { address: string | null; name: string | null; replyTo: string | null; status: string },
): Promise<void> {
  // Como lo deja el superadmin en el onboarding (hoy sin pantalla: M9): el trigger `tenant_protect_columns` solo deja
  // tocar estas columnas con `app.role = 'superadmin'`.
  await db.exec("BEGIN");
  try {
    await db.exec(`SELECT set_config('app.role', 'superadmin', true)`);
    await db.exec(
      `UPDATE "Tenant" SET "emailFromAddress" = $2, "emailFromName" = $3, "emailReplyTo" = $4,
              "emailDomainStatus" = $5 WHERE "id" = $1`,
      [tenantId, config.address, config.name, config.replyTo, config.status],
    );
    await db.exec("COMMIT");
  } catch (error) {
    await db.exec("ROLLBACK");
    throw error;
  }
}

const unverified = { address: null, name: null, replyTo: null, status: "unverified" } as const;
const verified = {
  address: TENANT_FROM,
  name: TENANT_NAME,
  replyTo: TENANT_REPLY_TO,
  status: "verified",
} as const;

/** Mensajes de la bandeja que mencionan `needle` en el asunto o el cuerpo, para destinatarios fijos (A.owner, A.admin). */
async function mailsAbout(address: string, needle: string): Promise<Mail[]> {
  return (await fullMailsTo(address)).filter(
    (mail) => mail.Subject.includes(needle) || mail.Text.includes(needle),
  );
}

async function leadIdOf(db: TestDb, tenantId: string, email: string): Promise<string> {
  return (
    await db.one<{ id: string }>(
      `SELECT l."id" FROM "Lead" l JOIN "Contact" c ON c."id" = l."contactId" AND c."tenantId" = l."tenantId"
        WHERE l."tenantId" = $1 AND c."emailNorm" = $2`,
      [tenantId, email.toLowerCase()],
    )
  ).id;
}

const jobsOf = (db: TestDb, leadId: string) =>
  db.rows<{ template: string; status: string; attempts: number }>(
    `SELECT "payload"->>'template' AS "template", "status", "attempts" FROM "OutboxJob"
      WHERE "type" = 'email' AND "payload"->>'leadId' = $1 ORDER BY "createdAt","id"`,
    [leadId],
  );

async function submitForm(
  page: Page,
  url: string,
  ip: string,
  values: { name: string; email: string; message?: string; phone?: string },
): Promise<void> {
  await stubTurnstile(page);
  await asVisitor(page, ip);
  await stubExternalImages(page);
  await openInquiry(page, url);
  await fillInquiry(page, { ...values, consent: true });
  await inquirySubmit(page).click();
  await expect(inquirySlot(page).getByRole("status")).toContainText("¡Recibimos tu consulta!");
}

/** Leads de B cuyo contacto es este visitante (otros specs escriben en la cola de B en paralelo: solo se miran SUS datos). */
const leadsOfVisitorInB = (db: TestDb, tenantId: string, email: string): Promise<number> =>
  db.count(
    `SELECT 1 FROM "Lead" l JOIN "Contact" c ON c."id" = l."contactId" AND c."tenantId" = l."tenantId"
      WHERE l."tenantId" = $1 AND c."emailNorm" = $2`,
    [tenantId, email.toLowerCase()],
  );

test.describe("E2E-01 · emails de la consulta (Mailpit)", () => {
  test.describe.configure({ timeout: 90_000 });
  let listing: SeededListing;
  let agentListing: SeededListing;

  test.beforeAll(async ({ playwright, world, db }) => {
    const api = createApi(playwright);
    await setSender(db, world.tenants.A.id, unverified);
    listing = await seedListing({ api, world, db }, "A", {
      title: uniqueTitle("Casa emails general"),
    });
    agentListing = await seedListing({ api, world, db }, "A", {
      title: uniqueTitle("Casa emails del agente"),
      agentId: world.tenants.A.agent?.id as string,
    });
  });

  test.afterAll(async ({ db, world }) => {
    await clearFaults();
    await setSender(db, world.tenants.A.id, unverified);
  });
  test.afterEach(async () => {
    await clearFaults();
  });

  test("E2E-01 · formulario → lead en el panel → aviso a owner y admin de A y confirmacion al visitante (remitente de respaldo, solo texto, contenido hostil neutralizado); B no recibe nada", async ({
    page,
    world,
    db,
    worker,
    clientIp,
    smartpropUrl,
  }) => {
    const { A, B } = world.tenants;
    const visitor = uniqueEmail("visitante");
    const unique = randomUUID().slice(0, 8);
    const name = `Ana <b>Perez</b> ${unique}`;
    const token = `msg${unique}`;
    const message = `Hola <script>alert(1)</script> mire https://evil.example.test/phish?x=1 y www.otro-sitio.test, "mailto:robo@example.com" ${token}`;
    const t0 = Date.now();
    const primaryA = await publishedPrimary(db, A.id);

    await submitForm(page, detailUrl("A", listing), clientIp, { name, email: visitor, message });
    const leadId = await leadIdOf(db, A.id, visitor);

    // Panel: el lead esta en P4 y el nombre hostil se muestra COMO TEXTO (sin marcado ni scripts).
    const dialogs: string[] = [];
    page.on("dialog", (dialog) => {
      dialogs.push(dialog.message());
      void dialog.dismiss();
    });
    await submitLogin(page, smartpropUrl, A.owner.email, world.password);
    await expect(page).toHaveURL(`${smartpropUrl}/panel`);
    await openHydrated(page, `${smartpropUrl}/panel/leads/${leadId}`);
    await expect(page.locator("main")).toContainText("<b>Perez</b>");
    await expect(page.locator("main")).toContainText("<script>alert(1)</script>");
    await expect(page.locator("main script")).toHaveCount(0);
    await expect(page.locator("main b", { hasText: "Perez" })).toHaveCount(0);
    expect(dialogs, "ningun script del visitante se ejecuta en el panel").toEqual([]);

    // Worker: una pasada del outbox del tenant A (reloj de prueba, sin esperas) → los correos salen por Resend → Mailpit.
    await worker.runOnce({ tenantIds: [A.id] });
    expect((await jobsOf(db, leadId)).map((job) => `${job.template}:${job.status}`).sort()).toEqual(
      ["lead_new:done", "lead_visitor_confirmation:done"],
    );

    // Aviso: sin agente asignado va al owner y al admin activos (un mensaje por destinatario, cada uno ve solo su direccion).
    for (const recipient of [A.owner.email, A.admin!.email]) {
      const [notice, ...rest] = await mailsAbout(recipient, unique);
      expect(rest, `${recipient}: un solo aviso`).toEqual([]);
      expect(notice, `${recipient}: recibio el aviso`).toBeDefined();
      expect(notice!.To.map((to) => to.Address)).toEqual([recipient]);
      expect(notice!.From.Address, "sin dominio verificado: respaldo de SmartProp").toBe(
        FALLBACK_FROM,
      );
      expect(notice!.Subject).toContain(listing.title.slice(0, 40));
      expect(notice!.Subject, "el asunto nunca lleva texto del visitante").not.toContain(token);
      // Con estilo de la inmobiliaria: HTML con el primario de A en el encabezado y el boton "Ver consultas".
      expectThemedHtml(notice!.HTML, primaryA, { button: true });
      expect(notice!.HTML, "el HTML muestra el mensaje del visitante como texto").toContain(token);
      expect(notice!.HTML, "el HTML tampoco trae el marcado del visitante").not.toMatch(
        /<script|<b>|evil\.example\.test/,
      );
      expect(notice!.ReplyTo ?? [], "el aviso no lleva Reply-To").toEqual([]);
      // SEC-06 (mensajes): sin angulos, sin enlaces ni dominios del visitante; el contenido sigue legible.
      expect(notice!.Text).not.toMatch(/[<>]/);
      expect(notice!.Text).not.toContain("evil.example.test");
      expect(notice!.Text).not.toContain("otro-sitio.test");
      expect(notice!.Text).not.toContain("robo@example.com");
      expect(notice!.Text).toContain("[enlace omitido]");
      expect(notice!.Text).toContain("Perez");
      expect(notice!.Text).toContain(visitor);
      // < 1 minuto desde el envio del formulario hasta el correo (objetivo del MVP, L03).
      expect(Date.parse(notice!.Date) - t0, "aviso en menos de 1 minuto").toBeLessThan(60_000);
    }

    // Confirmacion al visitante: respaldo con el nombre de la inmobiliaria, sin repetir el mensaje ni enlaces.
    const confirmations = await fullMailsTo(visitor);
    expect(confirmations).toHaveLength(1);
    const [confirmation] = confirmations;
    expect(confirmation!.Subject).toBe("Recibimos tu consulta");
    expect(confirmation!.From.Address).toBe(FALLBACK_FROM);
    expect(
      confirmation!.From.Name,
      "el nombre visible es el de la inmobiliaria, no texto del visitante",
    ).toBe(A.slug);
    expectThemedHtml(confirmation!.HTML, primaryA);
    expect(confirmation!.HTML, "la confirmacion tampoco repite el mensaje").not.toContain(token);
    expect(confirmation!.Text, "la confirmacion no repite el mensaje").not.toContain(token);
    expect(confirmation!.Text).not.toMatch(/[<>]|https?:|www\./);

    // B no cambio: sin trabajos nuevos y ningun correo de esta consulta llego a sus usuarios.
    expect(await leadsOfVisitorInB(db, B.id, visitor), "B no recibe la consulta de A").toBe(0);
    for (const user of [B.owner, B.admin!, B.agent!])
      expect(await mailsAbout(user.email, unique), `${user.email}: nada de A`).toEqual([]);
  });

  test("E2E-01 · segunda consulta del MISMO lead: nuevo aviso, SIN segunda confirmacion (solo el primer contacto confirma)", async ({
    page,
    world,
    db,
    worker,
    clientIp,
  }) => {
    const A = world.tenants.A;
    const visitor = uniqueEmail("repite");
    const unique = randomUUID().slice(0, 8);
    await submitForm(page, detailUrl("A", agentListing), clientIp, {
      name: `Repite ${unique}`,
      email: visitor,
      message: `primera ${unique}`,
    });
    await worker.runOnce({ tenantIds: [A.id] });
    expect(await mailsTo(visitor)).toHaveLength(1);
    const agentNotices = () => mailsAbout(A.agent!.email, unique);
    await expect.poll(async () => (await agentNotices()).length).toBe(1);

    // Misma persona, misma publicacion: se suma al lead abierto.
    await submitForm(page, detailUrl("A", agentListing), clientIp, {
      name: `Repite ${unique}`,
      email: visitor,
      message: `segunda ${unique}`,
    });
    await worker.runOnce({ tenantIds: [A.id] });
    const leadId = await leadIdOf(db, A.id, visitor);
    expect((await jobsOf(db, leadId)).map((job) => job.template).sort()).toEqual([
      "lead_new",
      "lead_new",
      "lead_visitor_confirmation",
    ]);
    await expect.poll(async () => (await agentNotices()).length).toBe(2);
    expect(await mailsTo(visitor), "el visitante recibio UNA sola confirmacion").toHaveLength(1);
    // El aviso va al agente asignado a la publicacion, no a owner ni admin.
    expect(await mailsAbout(A.owner.email, unique)).toEqual([]);
    expect(await mailsAbout(A.admin!.email, unique)).toEqual([]);
  });

  test("E2E-01 · remitente: con el dominio del tenant VERIFICADO el aviso y la confirmacion salen de su direccion (Reply-To solo en lo que recibe el visitante); un subdominio o un dominio sin verificar usan el respaldo", async ({
    page,
    world,
    db,
    worker,
    clientIp,
  }) => {
    const A = world.tenants.A;
    const run = async (label: string) => {
      const visitor = uniqueEmail(label);
      const unique = randomUUID().slice(0, 8);
      await submitForm(page, detailUrl("A", agentListing), clientIp, {
        name: `${label} ${unique}`,
        email: visitor,
      });
      await worker.runOnce({ tenantIds: [A.id] });
      await expect.poll(async () => (await mailsAbout(A.agent!.email, unique)).length).toBe(1);
      const [notice] = await mailsAbout(A.agent!.email, unique);
      const [confirmation] = await fullMailsTo(visitor);
      return { notice: notice!, confirmation: confirmation! };
    };

    await setSender(db, A.id, verified);
    const ok = await run("verificado");
    expect(ok.notice.From.Address).toBe(TENANT_FROM);
    expect(ok.notice.From.Name).toBe(TENANT_NAME);
    expect(ok.notice.ReplyTo ?? [], "el aviso interno no lleva Reply-To").toEqual([]);
    expect(ok.confirmation.From.Address).toBe(TENANT_FROM);
    expect(ok.confirmation.ReplyTo?.map((r) => r.Address)).toEqual([TENANT_REPLY_TO]);

    // Un subdominio del dominio del tenant NO vale (el dominio debe ser EXACTAMENTE `Tenant.domain`).
    await setSender(db, A.id, { ...verified, address: "consultas@mail.alfa.example.com" });
    const sub = await run("subdominio");
    expect(sub.notice.From.Address).toBe(FALLBACK_FROM);
    expect(sub.confirmation.From.Address).toBe(FALLBACK_FROM);

    // Direccion del dominio correcto pero SIN verificar (`unverified`): respaldo.
    await setSender(db, A.id, { ...verified, status: "unverified" });
    const pending = await run("pendiente");
    expect(pending.notice.From.Address).toBe(FALLBACK_FROM);
    expect(pending.confirmation.From.Address).toBe(FALLBACK_FROM);
    await setSender(db, A.id, unverified);
  });

  test("E2E-01 · el proveedor rechaza (4xx) el remitente del tenant: el mismo intento reintenta UNA vez con el respaldo y el visitante recibe un solo correo", async ({
    page,
    world,
    db,
    worker,
    clientIp,
  }) => {
    const A = world.tenants.A;
    await setSender(db, A.id, verified);
    const visitor = uniqueEmail("rechazo");
    const unique = randomUUID().slice(0, 8);
    await submitForm(page, detailUrl("A", agentListing), clientIp, {
      name: `Rechazo ${unique}`,
      email: visitor,
    });
    // Una sola falla 422: solo el primer intento de un mensaje del tenant la consume; el reintento (respaldo) pasa.
    await failResend(422, 1);
    await worker.runOnce({ tenantIds: [A.id] });
    const leadId = await leadIdOf(db, A.id, visitor);
    expect((await jobsOf(db, leadId)).map((job) => job.status)).toEqual(["done", "done"]);
    const all = [...(await mailsAbout(A.agent!.email, unique)), ...(await fullMailsTo(visitor))];
    expect(all).toHaveLength(2);
    expect(all.filter((mail) => mail.From.Address === FALLBACK_FROM)).toHaveLength(1);
    expect(all.filter((mail) => mail.From.Address === TENANT_FROM)).toHaveLength(1);
    await setSender(db, A.id, unverified);
  });

  test("E2E-01 · FUN-02 · proveedor caido (503): el trabajo queda pendiente con intentos, no se envia nada, la espera CRECE entre intentos (reloj de prueba) y al volver el proveedor sale UNA vez, sin duplicar", async ({
    page,
    world,
    db,
    worker,
    clientIp,
  }) => {
    const A = world.tenants.A;
    const visitor = uniqueEmail("caido");
    const unique = randomUUID().slice(0, 8);
    await submitForm(page, detailUrl("A", agentListing), clientIp, {
      name: `Caido ${unique}`,
      email: visitor,
    });
    const leadId = await leadIdOf(db, A.id, visitor);
    // 2 trabajos (aviso y confirmacion), cada uno hace 1 POST por intento: 4 fallas = 2 pasadas fallidas completas.
    await failResend(503, 4);

    await worker.runOnce({ tenantIds: [A.id] });
    let jobs = await jobsOf(db, leadId);
    expect(jobs.map((job) => `${job.status}:${String(job.attempts)}`)).toEqual([
      "pending:1",
      "pending:1",
    ]);
    expect(await mailsTo(visitor)).toEqual([]);
    expect(await mailsAbout(A.agent!.email, unique)).toEqual([]);

    // Antes del plazo no reintenta (no se consume ninguna falla ni se envia nada).
    await worker.runOnce({ tenantIds: [A.id] });
    jobs = await jobsOf(db, leadId);
    expect(jobs.map((job) => job.attempts)).toEqual([1, 1]);
    const waits: number[] = [];
    const nextRun = async (): Promise<number> =>
      Date.parse(
        (
          await db.one<{ at: Date }>(
            `SELECT min("nextRunAt") AS at FROM "OutboxJob" WHERE "type" = 'email' AND "payload"->>'leadId' = $1`,
            [leadId],
          )
        ).at.toISOString(),
      );
    waits.push((await nextRun()) - worker.clock.now().getTime());

    // Mueve el reloj: 2.º intento (falla de nuevo, espera mayor), 3.º intento: el proveedor ya responde.
    worker.advance(WORKER_DEFAULTS.backoffBaseMs * 2);
    await worker.runOnce({ tenantIds: [A.id] });
    jobs = await jobsOf(db, leadId);
    expect(jobs.map((job) => `${job.status}:${String(job.attempts)}`)).toEqual([
      "pending:2",
      "pending:2",
    ]);
    waits.push((await nextRun()) - worker.clock.now().getTime());
    expect(waits[1], "la espera del 2.º fallo es mayor que la del 1.º").toBeGreaterThan(waits[0]!);
    expect(await mailsTo(visitor)).toEqual([]);

    worker.advance(WORKER_DEFAULTS.backoffMaxMs);
    await worker.runOnce({ tenantIds: [A.id] });
    expect((await jobsOf(db, leadId)).map((job) => job.status)).toEqual(["done", "done"]);
    expect(await mailsTo(visitor)).toHaveLength(1);
    await expect.poll(async () => (await mailsAbout(A.agent!.email, unique)).length).toBe(1);

    // Otra pasada con el reloj adelantado no reenvia nada (idempotencia).
    worker.advance(WORKER_DEFAULTS.backoffMaxMs);
    await worker.runOnce({ tenantIds: [A.id] });
    expect(await mailsTo(visitor)).toHaveLength(1);
    expect(await mailsAbout(A.agent!.email, unique)).toHaveLength(1);
  });

  test("E2E-01 · proveedor caido TODO el tiempo: tras 5 intentos el trabajo queda `failed`, se encola un `admin_alert` del tenant (solo IDs) y su email llega a la direccion de alertas sin datos del visitante", async ({
    page,
    world,
    db,
    worker,
    clientIp,
  }) => {
    const A = world.tenants.A;
    const visitor = uniqueEmail("agotado");
    const unique = randomUUID().slice(0, 8);
    await submitForm(page, detailUrl("A", agentListing), clientIp, {
      name: `Agotado ${unique}`,
      email: visitor,
    });
    const leadId = await leadIdOf(db, A.id, visitor);
    // 2 trabajos x 5 intentos = 10 POST fallidos. La alerta sale por el mismo proveedor: se queda sin fallas para entonces.
    const before = (await mailsTo(ALERT_TO)).length;
    await failResend(503, 10);
    for (let attempt = 1; attempt <= WORKER_DEFAULTS.maxAttempts; attempt++) {
      await worker.runOnce({ tenantIds: [A.id] });
      worker.advance(WORKER_DEFAULTS.backoffMaxMs);
    }
    expect((await jobsOf(db, leadId)).map((job) => job.status)).toEqual(["failed", "failed"]);
    expect(await mailsTo(visitor)).toEqual([]);
    const alerts = await db.rows<{ payload: Record<string, unknown> }>(
      `SELECT "payload" FROM "OutboxJob" WHERE "type" = 'admin_alert' AND "tenantId" = $1
         AND "payload"->>'event' = 'email.delivery_failed' AND "payload"->>'leadId' = $2
         ORDER BY "createdAt" DESC`,
      [A.id, leadId],
    );
    expect(alerts.length).toBeGreaterThan(0);
    for (const alert of alerts) {
      const text = JSON.stringify(alert.payload);
      expect(text).not.toContain(visitor);
      expect(text).not.toContain(unique);
    }
    // El worker procesa la alerta y su email llega a la direccion de alertas, sin datos personales.
    await worker.runOnce({ tenantIds: [A.id] });
    await expect.poll(async () => (await mailsTo(ALERT_TO)).length).toBeGreaterThan(before);
    for (const mail of await fullMailsTo(ALERT_TO)) {
      expect(mail.Text).not.toContain(visitor);
      expect(mail.Text).not.toContain(unique);
    }
  });

  test("E2E-01 · D29 · el email de invitación sale del dominio de SmartProp (no del de la inmobiliaria, aunque esté verificado), con su nombre en el texto, y B no recibe nada", async ({
    world,
    db,
    api,
    worker,
    smartpropUrl,
  }) => {
    const { A, B } = world.tenants;
    const invitee = uniqueEmail("invitado");
    const beforeB = (await fullMailsTo(B.owner.email)).length;
    await setSender(db, A.id, verified);
    try {
      // Sesion compartida del dueno de A (un login por vida del token, no uno por prueba): ver support/login-budget.ts.
      const owner = { access: await loginAs(api, world, A.owner) };
      const invited = await api.post("/api/v1/users", {
        token: owner.access,
        data: { email: invitee, name: "Ines Invitada", role: "agent" },
      });
      expect(invited.status).toBe(201);
      await worker.runOnce({ tenantIds: [A.id] });
      const mail = await newestMailTo(invitee);
      expect(mail.From.Address).toBe(FALLBACK_FROM);
      expect(mail.From.Address).not.toBe(TENANT_FROM);
      expect(mail.ReplyTo ?? []).toEqual([]);
      expectThemedHtml(mail.HTML, await publishedPrimary(db, A.id), { button: true });
      const tenant = await db.one<{ name: string }>(
        `SELECT COALESCE("legalName", "slug") AS name FROM "Tenant" WHERE "id" = $1`,
        [A.id],
      );
      expect(mail.Text).toContain(tenant.name);
      // El enlace apunta a la pantalla de invitacion de apps/smartprop (la base sale de la configuracion).
      accountLink(mail, new URL(smartpropUrl).origin, "invitacion");
      expect((await fullMailsTo(B.owner.email)).length).toBe(beforeB);
    } finally {
      await setSender(db, A.id, unverified);
    }
  });
});
