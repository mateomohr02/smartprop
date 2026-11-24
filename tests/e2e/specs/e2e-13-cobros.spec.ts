import type { Page } from "@playwright/test";
import { envelope } from "../support/api";
import { seriousViolations, hasHorizontalOverflow } from "../support/axe";
import { loginBackoffice, openBackofficeForm } from "../support/backoffice";
import {
  PRICES,
  SETUP,
  SETUP_REQUIRED_TEXT,
  DAY_MS,
  HOUR_MS,
  addDays,
  addMonths,
  adminToken,
  billingFingerprint,
  chargeRows,
  dataOf,
  errorCount,
  expect,
  expectedProration,
  ownerToken,
  planIdOf,
  resetAsNewClient,
  resetBilling,
  restoreCatalog,
  seedCatalog,
  subscriptionRow,
  test,
  todayIn,
  type ChargeDtoLite,
} from "../support/billing-d43";
import {
  activateSubscription,
  createSetupCharge,
  payChargeApproved,
  waitChargeStatus,
  waiveSetupCharge,
} from "../support/billing-flows";
import { expectFail, loginAs } from "../support/catalog";
import { sim } from "../support/mercadopago-sim";
import { submitLogin } from "../support/ui";
import { TestClock } from "../support/worker";
import type { World } from "../support/world";

/**
 * E2E-13 · cobros D43 de punta a punta: configuracion (link, bonificacion, vencimientos), pago aprobado, demorado, rechazado,
 * vencido y de monto distinto; alta por periodo; upgrade con prorrateo; downgrade y cambio de periodo; un cambio por vez;
 * cuotas rechazadas y baja por Mercado Pago; aislamiento entre inmobiliarias y el precio «en llamada» fuera del panel.
 * Referencias: D43 y sus enmiendas, D11, D24, L11 (docs/diagramas.md), UC de suscripcion (RF-15).
 *
 * Entorno: API `apiBilling` con el cliente HTTP REAL de Mercado Pago contra el SIMULADOR del servidor de fakes (los webhooks salen
 * firmados del simulador y llegan de verdad a la API, que consulta el pago antes de cambiar nada), panel y backoffice reales
 * (`smartpropBilling`, Chromium) y Postgres real con RLS. Los crons `billing-pending-poll` y `billing-lifecycle` corren en el
 * proceso de la prueba con un `TestClock` propio de cada prueba (sin esperas fijas). Nada llama a Mercado Pago real.
 *
 * Actores: A (el que cobra; configuracion y alta) y B (espectador: su facturacion no puede cambiar). Los recorridos que hacen
 * varios cambios de plan usan las inmobiliarias `cobros1..3` porque la API limita el alta y el cambio a 5 por hora por usuario
 * (10 por inmobiliaria); A y B siguen siendo quienes se comparan en el aislamiento.
 *
 * Limite conocido: la API corre con el reloj del sistema (no hay endpoint para moverlo): el periodo de un tenant se corre en la
 * base (el efecto de «pasaron N dias») y los plazos de los crons se mueven con el reloj de la prueba.
 *
 * Serial: comparten el simulador (global) y el estado de A.
 */
test.describe.configure({ mode: "serial", timeout: 300_000 });

const MP_URL = /^https:\/\/www\.mercadopago\.com\.ar\//;
const TZ = "America/Argentina/Cordoba";
const OWNER_REASON = "Acuerdo comercial piloto de prueba";

/** Monto en la unidad minima como lo escribe el panel: `$ 25.000` o `$ 45.000,50`. */
function pesos(minor: number): string {
  const whole = Math.trunc(minor / 100);
  const cents = minor % 100;
  return `$ ${String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ".")}${cents === 0 ? "" : `,${String(cents).padStart(2, "0")}`}`;
}

async function signInPanel(page: Page, billingUrl: string, world: World, email: string) {
  await submitLogin(page, billingUrl, email, world.password);
  await expect(page).toHaveURL(`${billingUrl}/panel`);
}

async function openSubscription(page: Page, billingUrl: string) {
  await page.goto(`${billingUrl}/panel/suscripcion`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

/** Intercepta la pagina de Mercado Pago (los links del simulador llevan el host real): el navegador nunca sale a internet. */
async function stubMercadoPago(page: Page): Promise<string[]> {
  const visited: string[] = [];
  await page.route(MP_URL, async (route) => {
    visited.push(route.request().url());
    await route.fulfill({
      status: 200,
      contentType: "text/html",
      body: "Mercado Pago (simulador)",
    });
  });
  return visited;
}

test.beforeAll(async ({ db }) => {
  await seedCatalog(db);
  await sim.setWebhooks(true);
});

test.afterAll(async ({ db, world }) => {
  await sim.setWebhooks(true);
  for (const tenant of [
    world.tenants.A,
    world.tenants.cobros1,
    world.tenants.cobros2,
    world.tenants.cobros3,
  ]) {
    await resetBilling(db, tenant.id);
  }
  await restoreCatalog(db);
});

test("E2E-13 · D43.3 · sin configuracion pagada · alta deshabilitada en el panel y 409 SETUP_REQUIRED en la API; B no cambia", async ({
  page,
  api,
  billingApi,
  billingUrl,
  world,
  db,
}) => {
  const { A, B } = world.tenants;
  // D45: una inmobiliaria `active` sin suscripcion esta bonificada; el cliente nuevo que todavia no contrato es `provisioning`.
  await resetAsNewClient(db, A.id);
  try {
    const bBefore = await billingFingerprint(db, B.id);
    const bGlobal = await db.fingerprint(B.id);

    const owner = await ownerToken(api, world, A);
    // La API limita el alta y el cambio de plan por usuario y por inmobiliaria (por hora): estos recorridos reparten sus pedidos
    // entre cuentas y tenants para no depender de lo que otras pruebas ya gastaron.
    const checkout = await billingApi.post("/api/v1/billing/checkout", {
      token: await loginAs(api, world, A.admin!),
      data: { planSlug: "base" },
    });
    expectFail(checkout, 409, "SETUP_REQUIRED");
    expect(envelope(checkout).message).toBe("Primero debe abonarse la configuracion del sitio");
    expect(await subscriptionRow(db, A.id), "el alta rechazada no deja suscripcion").toBeNull();
    expect(await chargeRows(db, A.id)).toHaveLength(0);
    expect((await billingApi.get("/api/v1/billing/subscription", { token: owner })).status).toBe(
      404,
    );
    const charges = await billingApi.get("/api/v1/billing/charges", { token: owner });
    expect(charges.status).toBe(200);
    expect(dataOf<{ items: unknown[] }>(charges).items).toEqual([]);

    await signInPanel(page, billingUrl, world, A.owner.email);
    await openSubscription(page, billingUrl);
    const setup = page.getByRole("region", { name: "Configuración inicial" });
    await expect(
      setup.getByText(
        "Todavía no tenés el link de pago de la configuración. Escribinos y te lo enviamos.",
      ),
    ).toBeVisible();
    await expect(page.locator('[data-locked-reason="setup"]')).toHaveText(SETUP_REQUIRED_TEXT);
    await expect(page.getByRole("button", { name: "Contratar con Mercado Pago" })).toBeDisabled();
    await expect(page.getByRole("radio", { name: /^Base/ })).toBeDisabled();
    await expect(page.getByRole("radio", { name: /^Premium/ })).toBeDisabled();
    expect(await seriousViolations(page)).toEqual([]);
    await page.setViewportSize({ width: 375, height: 812 });
    await openSubscription(page, billingUrl);
    expect(await hasHorizontalOverflow(page)).toBe(false);

    expect(await billingFingerprint(db, B.id)).toBe(bBefore);
    expect(await db.fingerprint(B.id)).toBe(bGlobal);
  } finally {
    await resetBilling(db, A.id);
  }
});

test("E2E-13 · D43.2 · backoffice · link «en llamada» (48 h) y de «lista» (7 d), el nuevo cancela al anterior, bonificar con motivo habilita el alta; B no cambia", async ({
  page,
  billingUrl,
  world,
  db,
}) => {
  const { A, B } = world.tenants;
  // D45: el alta es de una inmobiliaria en preparacion (`provisioning`); activa y sin suscripcion se ve bonificada.
  await resetAsNewClient(db, A.id);
  try {
    const bBefore = await billingFingerprint(db, B.id);
    const bGlobal = await db.fingerprint(B.id);

    await loginBackoffice(page, billingUrl, world, "cobros");
    await openBackofficeForm(
      page,
      `${billingUrl}/admin/inmobiliarias/${A.id}`,
      "Generar link de configuración",
    );
    const form = page.getByRole("form", { name: "Generar link de configuración" });

    // 1) «En llamada»: el monto sale del plan en el servidor (no se tipea) y vence a las 48 h.
    await form.getByLabel("Plan", { exact: true }).selectOption({ label: "Base" });
    await form.getByLabel("En llamada").check();
    await expect(form.getByText(pesos(SETUP.base.call))).toBeVisible();
    await expect(form.getByText("48 horas")).toBeVisible();
    await form.getByRole("button", { name: "Generar link" }).click();
    const done = page.getByRole("status").filter({ hasText: "Link generado" });
    await expect(done).toBeVisible();
    const firstLink = await done.getByLabel("Link de pago").inputValue();
    expect(firstLink).toMatch(MP_URL);
    await expect.poll(async () => (await chargeRows(db, A.id)).length).toBe(1);
    const [call] = await chargeRows(db, A.id);
    expect(call).toMatchObject({
      kind: "setup",
      status: "pending",
      priceVariant: "call",
      amount: SETUP.base.call,
    });
    const callHours = (call!.expiresAt!.getTime() - call!.createdAt.getTime()) / HOUR_MS;
    expect(callHours).toBeGreaterThan(47.9);
    expect(callHours).toBeLessThan(48.1);
    const firstPreference = await sim.preferenceOfCharge(call!.id);
    expect(firstPreference.init_point).toBe(firstLink);

    // 2) «De lista»: vence a los 7 dias y CANCELA al anterior (su link deja de valer en Mercado Pago).
    await form.getByLabel("Lista", { exact: true }).check();
    await expect(form.getByText(pesos(SETUP.base.list))).toBeVisible();
    await expect(form.getByText("7 días")).toBeVisible();
    await form.getByRole("button", { name: "Generar link" }).click();
    await expect.poll(async () => (await chargeRows(db, A.id)).length).toBe(2);
    const [first, second] = await chargeRows(db, A.id);
    expect(first!.status).toBe("canceled");
    expect(second).toMatchObject({
      status: "pending",
      priceVariant: "list",
      amount: SETUP.base.list,
    });
    const listHours = (second!.expiresAt!.getTime() - second!.createdAt.getTime()) / HOUR_MS;
    expect(listHours).toBeGreaterThan(167.9);
    expect(listHours).toBeLessThan(168.1);
    const table = page.getByRole("table", { name: "Cobros de la inmobiliaria" });
    await expect(table.getByRole("row", { name: /Cancelado/ })).toBeVisible();
    await expect(table.getByRole("row", { name: /Pendiente/ })).toBeVisible();
    const oldPay = await sim.payPreference(firstPreference.id, { outcome: "approved" });
    expect(oldPay.status, "el link cancelado ya no se puede pagar").toBe(409);

    // 3) Bonificar con motivo: el cobro pendiente pasa a `waived` y el alta se habilita.
    await openBackofficeForm(
      page,
      `${billingUrl}/admin/inmobiliarias/${A.id}`,
      "Bonificar configuración",
    );
    const waive = page.getByRole("form", { name: "Bonificar configuración" });
    await waive.getByLabel("Motivo").fill(OWNER_REASON);
    await waive.getByRole("button", { name: "Bonificar configuración" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Sí, bonificar" }).click();
    await expect(page.getByText("Configuración bonificada.")).toBeVisible();
    const rows = await chargeRows(db, A.id);
    expect(rows.map((row) => row.status)).toEqual(["canceled", "waived"]);
    expect(rows[1]!.waivedReason).toBe(OWNER_REASON);
    await expect(table.getByRole("row", { name: /Bonificado/ })).toBeVisible();
    // Auditoria: quien y que, sin el texto libre del motivo.
    const audit = await db.rows<{ action: string; raw: string }>(
      `SELECT "action", to_jsonb(a)::text AS raw FROM "AuditLog" a
      WHERE "action" LIKE 'admin.charge.%' AND to_jsonb(a)::text LIKE '%' || $1 || '%' ORDER BY "createdAt"`,
      [A.id],
    );
    expect(audit.map((row) => row.action)).toEqual([
      "admin.charge.create",
      "admin.charge.create",
      "admin.charge.waive",
    ]);
    for (const row of audit) expect(row.raw).not.toContain(OWNER_REASON);

    // 4) El dueño de A ve la configuracion bonificada y el alta habilitada (el alta por la API tras bonificar: ver las pruebas siguientes).
    await page.context().clearCookies();
    await signInPanel(page, billingUrl, world, A.owner.email);
    await openSubscription(page, billingUrl);
    const setup = page.getByRole("region", { name: "Configuración inicial" });
    await expect(setup.getByText("Bonificada", { exact: true })).toBeVisible();
    await expect(
      setup.getByText("La configuración fue bonificada: no tenés que pagarla."),
    ).toBeVisible();
    await expect(page.locator('[data-locked-reason="setup"]')).toHaveCount(0);
    await expect(page.getByRole("radio", { name: /^Base/ })).toBeEnabled();

    expect(await billingFingerprint(db, B.id)).toBe(bBefore);
    expect(await db.fingerprint(B.id)).toBe(bGlobal);
  } finally {
    await resetBilling(db, A.id);
  }
});

test("E2E-13 · D43.1 · configuracion paga (webhook) y alta mensual y trimestral · checkout, primer pago aprobado y suscripcion activa; B no cambia", async ({
  page,
  api,
  billingApi,
  billingUrl,
  world,
  db,
}) => {
  const { cobros1: T, B } = world.tenants;
  await resetBilling(db, T.id);
  const bBefore = await billingFingerprint(db, B.id);
  const bGlobal = await db.fingerprint(B.id);
  const admin = await adminToken(api, world);
  const basePlan = await planIdOf(billingApi, admin, "base");

  // Configuracion: el link se paga, el webhook firmado llega y la API CONSULTA el pago antes de marcarla pagada.
  const charge = await createSetupCharge(billingApi, admin, T.id, basePlan, "list");
  expect(charge.checkoutUrl).toMatch(MP_URL);
  const payment = await payChargeApproved(db, charge.id);
  expect(payment.transaction_amount).toBe(SETUP.base.list / 100);
  const [paid] = await chargeRows(db, T.id);
  expect(paid).toMatchObject({ status: "paid", amount: SETUP.base.list });
  expect(paid!.paidAt).not.toBeNull();
  const paymentRows = await db.rows<{
    status: string;
    amount: number;
    chargeId: string | null;
    subscriptionId: string | null;
  }>(`SELECT "status","amount","chargeId","subscriptionId" FROM "Payment" WHERE "tenantId" = $1`, [
    T.id,
  ]);
  expect(paymentRows).toEqual([
    { status: "approved", amount: SETUP.base.list, chargeId: charge.id, subscriptionId: null },
  ]);

  await signInPanel(page, billingUrl, world, T.owner.email);
  await openSubscription(page, billingUrl);
  const setup = page.getByRole("region", { name: "Configuración inicial" });
  await expect(setup.getByText("Pagada", { exact: true })).toBeVisible();
  await expect(
    setup.getByText(/^Pagaste la configuración el \d{2}\/\d{2}\/\d{4}\.$/),
  ).toBeVisible();
  await expect(setup.getByRole("link", { name: "Pagar configuración" })).toHaveCount(0);

  // Alta MENSUAL por la interfaz: Base. La preaprobacion nace pendiente con frecuencia 1 y el precio del servidor.
  const visited = await stubMercadoPago(page);
  await page.getByRole("radio", { name: /^Base/ }).check();
  await page.getByRole("button", { name: "Contratar con Mercado Pago" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Contratar el plan Base")).toBeVisible();
  await dialog.getByRole("button", { name: "Ir a Mercado Pago" }).click();
  await page.waitForURL(MP_URL);
  expect(visited).toHaveLength(1);
  let sub = await subscriptionRow(db, T.id);
  expect(sub!.providerSubscriptionId).toBeNull();
  let [pre] = await sim.preapprovals(`sub:${sub!.id}`);
  expect(pre!.status).toBe("pending");
  expect(pre!.auto_recurring).toMatchObject({
    frequency: 1,
    frequency_type: "months",
    transaction_amount: PRICES.base.monthly / 100,
  });
  expect(visited[0]).toBe(pre!.init_point);
  const paidMonthly = await sim.payPreapproval(pre!.id, { outcome: "approved" });
  expect(paidMonthly.status, JSON.stringify(paidMonthly.body)).toBe(201);
  await expect
    .poll(async () => (await subscriptionRow(db, T.id))?.providerSubscriptionId)
    .toBe(pre!.id);
  sub = await subscriptionRow(db, T.id);
  expect(sub).toMatchObject({
    plan: "base",
    billingCycle: "monthly",
    priceSnapshot: PRICES.base.monthly,
    providerSubscriptionId: pre!.id,
    tenantStatus: "active",
  });
  const today = todayIn(TZ);
  expect(sub!.currentPeriodEnd! >= addDays(today, 27)).toBe(true);
  expect(sub!.currentPeriodEnd! <= addDays(today, 32)).toBe(true);
  await openSubscription(page, billingUrl);
  const summary = page.getByRole("region", { name: "Tu plan" });
  await expect(summary.getByText("Base", { exact: true })).toBeVisible();
  await expect(summary.getByText(`${pesos(PRICES.base.monthly)} por mes`)).toBeVisible();
  await expect(summary.getByText("Al día", { exact: true })).toBeVisible();

  // Alta TRIMESTRAL: otra suscripcion (la configuracion ya esta paga y no se vuelve a pedir). Premium cada 3 meses.
  await db.exec(`DELETE FROM "Payment" WHERE "tenantId" = $1 AND "chargeId" IS NULL`, [T.id]);
  await db.exec(`DELETE FROM "Subscription" WHERE "tenantId" = $1`, [T.id]);
  await openSubscription(page, billingUrl);
  await page.getByRole("radio", { name: "Trimestral" }).check();
  await expect(
    page.getByText(`${pesos(PRICES.premium.quarterly)} cada 3 meses`).first(),
  ).toBeVisible();
  await page.getByRole("radio", { name: /^Premium/ }).check();
  await page.getByRole("button", { name: "Contratar con Mercado Pago" }).click();
  await expect(page.getByRole("dialog").getByText("Contratar el plan Premium")).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Ir a Mercado Pago" }).click();
  await page.waitForURL(MP_URL);
  sub = await subscriptionRow(db, T.id);
  [pre] = await sim.preapprovals(`sub:${sub!.id}`);
  expect(pre!.auto_recurring).toMatchObject({
    frequency: 3,
    frequency_type: "months",
    transaction_amount: PRICES.premium.quarterly / 100,
  });
  expect((await sim.payPreapproval(pre!.id, { outcome: "approved" })).status).toBe(201);
  await expect
    .poll(async () => (await subscriptionRow(db, T.id))?.providerSubscriptionId)
    .toBe(pre!.id);
  sub = await subscriptionRow(db, T.id);
  expect(sub).toMatchObject({
    plan: "premium",
    billingCycle: "quarterly",
    priceSnapshot: PRICES.premium.quarterly,
  });
  expect(sub!.features).toContain("metrics.segmented");
  expect(sub!.currentPeriodEnd! >= addDays(today, 85)).toBe(true);
  expect(sub!.currentPeriodEnd! <= addDays(today, 95)).toBe(true);
  await openSubscription(page, billingUrl);
  await expect(
    page
      .getByRole("region", { name: "Tu plan" })
      .getByText(`${pesos(PRICES.premium.quarterly)} cada 3 meses`),
  ).toBeVisible();

  expect(await billingFingerprint(db, B.id)).toBe(bBefore);
  expect(await db.fingerprint(B.id)).toBe(bGlobal);
});

test("E2E-13 · D43.6 · aprobacion demorada · ticket pendiente = «en acreditacion» y al acreditarse (webhook) pasa a paid; B no cambia", async ({
  page,
  api,
  billingApi,
  billingUrl,
  world,
  db,
}) => {
  const { A, B } = world.tenants;
  await resetBilling(db, A.id);
  const bBefore = await billingFingerprint(db, B.id);
  const admin = await adminToken(api, world);
  const owner = await ownerToken(api, world, A);
  const charge = await createSetupCharge(
    billingApi,
    admin,
    A.id,
    await planIdOf(billingApi, admin, "base"),
    "list",
  );
  const preference = await sim.preferenceOfCharge(charge.id);
  const ticket = await sim.payPreference(preference.id, { outcome: "pending" });
  expect(ticket.status, JSON.stringify(ticket.body)).toBe(201);
  expect(ticket.body.payment).toMatchObject({ status: "pending", payment_type_id: "ticket" });
  expect(ticket.body.webhooks.every((hook) => hook.delivered && hook.status === 200)).toBe(true);

  // La API registra el pago pendiente SIN aplicarlo: el cobro sigue pending y el panel lo muestra «en acreditacion».
  await expect
    .poll(async () => {
      const result = await billingApi.get("/api/v1/billing/charges", { token: owner });
      return dataOf<{ items: ChargeDtoLite[] }>(result).items[0]?.paymentInProgress;
    })
    .toBe(true);
  expect((await chargeRows(db, A.id))[0]!.status).toBe("pending");
  const adminCharges = await billingApi.get(`/api/v1/admin/tenants/${A.id}/charges`, {
    token: admin,
  });
  expect(dataOf<{ items: ChargeDtoLite[] }>(adminCharges).items[0]).toMatchObject({
    status: "pending",
    paymentInProgress: true,
  });
  await signInPanel(page, billingUrl, world, A.owner.email);
  await openSubscription(page, billingUrl);
  const setup = page.getByRole("region", { name: "Configuración inicial" });
  await expect(setup.getByText("En acreditación", { exact: true })).toBeVisible();
  await expect(
    setup.getByText(/Estamos esperando que Mercado Pago confirme tu pago/),
  ).toBeVisible();
  await expect(setup.getByText("Pagada", { exact: true })).toHaveCount(0);
  await expect(page.locator('[data-locked-reason="setup"]')).toHaveCount(1);
  expect(await seriousViolations(page)).toEqual([]);

  // Se acredita: webhook `payment.updated` -> la API consulta el pago aprobado y el cobro pasa a paid.
  const accredited = await sim.accredit(ticket.body.payment.id);
  expect(accredited.status).toBe(200);
  await waitChargeStatus(db, charge.id, "paid");
  await openSubscription(page, billingUrl);
  await expect(
    page
      .getByRole("region", { name: "Configuración inicial" })
      .getByText("Pagada", { exact: true }),
  ).toBeVisible();
  await expect(page.locator('[data-locked-reason="setup"]')).toHaveCount(0);
  const result = await billingApi.get("/api/v1/billing/charges", { token: owner });
  expect(dataOf<{ items: ChargeDtoLite[] }>(result).items[0]).toMatchObject({
    status: "paid",
    checkoutUrl: null,
  });
  expect(await billingFingerprint(db, B.id)).toBe(bBefore);
});

test("E2E-13 · D43.6 · aprobacion demorada SIN webhook · el cron billing-pending-poll registra el pago pendiente y concilia la acreditacion; B no cambia", async ({
  api,
  billingApi,
  world,
  db,
  crons,
}) => {
  const { A, B } = world.tenants;
  await resetBilling(db, A.id);
  const bBefore = await billingFingerprint(db, B.id);
  const admin = await adminToken(api, world);
  const owner = await ownerToken(api, world, A);
  const clock = new TestClock();
  try {
    await sim.setWebhooks(false);
    const charge = await createSetupCharge(
      billingApi,
      admin,
      A.id,
      await planIdOf(billingApi, admin, "base"),
      "list",
    );
    const preference = await sim.preferenceOfCharge(charge.id);
    const ticket = await sim.payPreference(preference.id, { outcome: "pending" });
    expect(ticket.body.webhooks.every((hook) => hook.skipped || !hook.delivered)).toBe(true);
    // Sin webhook la API no se entero: ni pago registrado ni «en acreditacion».
    expect(await db.count(`SELECT 1 FROM "Payment" WHERE "tenantId" = $1`, [A.id])).toBe(0);

    // Pasa el cron (cada 10 min): ve el pago `pending` en Mercado Pago y lo registra sin aplicar nada.
    clock.advance(10 * 60_000);
    const first = await crons.pendingPoll(clock, [A.id]);
    expect(first.tenantErrors).toBe(0);
    expect((await chargeRows(db, A.id))[0]!.status, "el cron solo registra el pago pendiente").toBe(
      "pending",
    );
    expect(
      await db.count(`SELECT 1 FROM "Payment" WHERE "tenantId" = $1 AND "status" = 'pending'`, [
        A.id,
      ]),
    ).toBe(1);
    const pending = await billingApi.get("/api/v1/billing/charges", { token: owner });
    expect(dataOf<{ items: ChargeDtoLite[] }>(pending).items[0]?.paymentInProgress).toBe(true);

    // Se acredita en Mercado Pago (tampoco hay webhook) y la siguiente pasada del cron lo concilia.
    expect((await sim.accredit(ticket.body.payment.id, { webhook: false })).status).toBe(200);
    expect((await chargeRows(db, A.id))[0]!.status, "sin cron ni webhook sigue pendiente").toBe(
      "pending",
    );
    clock.advance(10 * 60_000);
    const second = await crons.pendingPoll(clock, [A.id]);
    expect(second.tenantErrors).toBe(0);
    expect((await chargeRows(db, A.id))[0]!.status).toBe("paid");
    // Idempotente: otra pasada no cambia nada ni duplica el pago.
    clock.advance(10 * 60_000);
    const third = await crons.pendingPoll(clock, [A.id]);
    expect(third.tenantErrors).toBe(0);
    expect((await chargeRows(db, A.id))[0]!.status).toBe("paid");
    expect(await db.count(`SELECT 1 FROM "Payment" WHERE "tenantId" = $1`, [A.id])).toBe(1);
  } finally {
    await sim.setWebhooks(true);
  }
  expect(await billingFingerprint(db, B.id)).toBe(bBefore);
});

test("E2E-13 · D43.6 · pago rechazado sigue pending y el link vencido pasa a expired (cron) y el panel ya no lo muestra; B no cambia", async ({
  page,
  api,
  billingApi,
  billingUrl,
  world,
  db,
  crons,
}) => {
  const { A, B } = world.tenants;
  await resetBilling(db, A.id);
  const bBefore = await billingFingerprint(db, B.id);
  const bGlobal = await db.fingerprint(B.id);
  const admin = await adminToken(api, world);
  const owner = await ownerToken(api, world, A);
  const charge = await createSetupCharge(
    billingApi,
    admin,
    A.id,
    await planIdOf(billingApi, admin, "base"),
    "list",
  );
  const preference = await sim.preferenceOfCharge(charge.id);
  const rejected = await sim.payPreference(preference.id, { outcome: "rejected" });
  expect(rejected.status).toBe(201);
  await expect
    .poll(async () =>
      db.count(`SELECT 1 FROM "Payment" WHERE "tenantId" = $1 AND "status" = 'rejected'`, [A.id]),
    )
    .toBe(1);
  // Un pago rechazado solo se registra: el cobro sigue pendiente, su link sirve y NO figura «en acreditacion».
  expect((await chargeRows(db, A.id))[0]!.status).toBe("pending");
  const list = await billingApi.get("/api/v1/billing/charges", { token: owner });
  const [item] = dataOf<{ items: ChargeDtoLite[] }>(list).items;
  expect(item!.checkoutUrl).toMatch(MP_URL);
  expect(item!.paymentInProgress).not.toBe(true);
  await signInPanel(page, billingUrl, world, A.owner.email);
  await openSubscription(page, billingUrl);
  const setup = page.getByRole("region", { name: "Configuración inicial" });
  await expect(setup.getByText("Pendiente de pago", { exact: true })).toBeVisible();
  await expect(setup.getByText("En acreditación", { exact: true })).toHaveCount(0);
  await expect(setup.getByRole("link", { name: "Pagar configuración" })).toHaveAttribute(
    "href",
    item!.checkoutUrl!,
  );

  // Vence el link (7 dias de la lista): el cron lo pasa a expired y el link desaparece del panel y de la API.
  const clock = new TestClock();
  clock.advance(8 * DAY_MS);
  const poll = await crons.pendingPoll(clock, [A.id]);
  expect(poll.expired).toBe(1);
  expect((await chargeRows(db, A.id))[0]!.status).toBe("expired");
  const after = await billingApi.get("/api/v1/billing/charges", { token: owner });
  expect(dataOf<{ items: ChargeDtoLite[] }>(after).items[0]).toMatchObject({
    status: "expired",
    checkoutUrl: null,
  });
  await openSubscription(page, billingUrl);
  await expect(setup.getByRole("link", { name: "Pagar configuración" })).toHaveCount(0);
  await expect(
    setup.getByText(/Todavía no tenés el link de pago de la configuración/),
  ).toBeVisible();
  await expect(page.locator('[data-locked-reason="setup"]')).toHaveCount(1);
  expect(await page.content()).not.toContain(item!.checkoutUrl!);
  // Y el alta sigue bloqueada (con la cuenta del administrador: la API limita el alta a 5 por hora y por usuario).
  expectFail(
    await billingApi.post("/api/v1/billing/checkout", {
      token: await loginAs(api, world, A.admin!),
      data: { planSlug: "base" },
    }),
    409,
    "SETUP_REQUIRED",
  );
  expect(await billingFingerprint(db, B.id)).toBe(bBefore);
  expect(await db.fingerprint(B.id)).toBe(bGlobal);
});

test("E2E-13 · D43.6 · ticket acreditado DESPUES de vencido el cobro · no se aplica (retenido) y avisa al superadmin; B no cambia", async ({
  page,
  api,
  billingApi,
  billingUrl,
  world,
  db,
  crons,
}) => {
  const { A, B } = world.tenants;
  await resetBilling(db, A.id);
  const bBefore = await billingFingerprint(db, B.id);
  const admin = await adminToken(api, world);
  const alertsBefore = await errorCount(db, A.id, "BillingChargeClosed");
  const charge = await createSetupCharge(
    billingApi,
    admin,
    A.id,
    await planIdOf(billingApi, admin, "base"),
    "list",
  );
  const ticket = await sim.payPreference((await sim.preferenceOfCharge(charge.id)).id, {
    outcome: "pending",
  });
  await expect
    .poll(async () => db.count(`SELECT 1 FROM "Payment" WHERE "tenantId" = $1`, [A.id]))
    .toBe(1);

  // Vencido el link, un pago pendiente en Mercado Pago retiene el cobro (gracia de 14 dias).
  const clock = new TestClock();
  clock.advance(8 * DAY_MS);
  expect((await crons.pendingPoll(clock, [A.id])).expired).toBe(0);
  expect((await chargeRows(db, A.id))[0]!.status).toBe("pending");
  // Pasada la gracia el cobro vence igual.
  clock.advance(15 * DAY_MS);
  expect((await crons.pendingPoll(clock, [A.id])).expired).toBe(1);
  expect((await chargeRows(db, A.id))[0]!.status).toBe("expired");

  // El ticket se acredita recien ahora (webhook): el pago queda registrado y retenido, sin cambiar nada.
  expect((await sim.accredit(ticket.body.payment.id)).status).toBe(200);
  await expect
    .poll(async () => errorCount(db, A.id, "BillingChargeClosed"), {
      message: "alerta al superadmin",
    })
    .toBeGreaterThan(alertsBefore);
  const [charged] = await chargeRows(db, A.id);
  expect(charged!.status).toBe("expired");
  expect(charged!.paidAt).toBeNull();
  const held = await db.one<{ status: string; appliedKey: string }>(
    `SELECT "status","appliedKey" FROM "Payment" WHERE "tenantId" = $1`,
    [A.id],
  );
  expect(held.status).toBe("approved");
  expect(held.appliedKey.endsWith(":held")).toBe(true);
  expect(await subscriptionRow(db, A.id)).toBeNull();
  expectFail(
    await billingApi.post("/api/v1/billing/checkout", {
      token: await loginAs(api, world, A.admin!),
      data: { planSlug: "base" },
    }),
    409,
    "SETUP_REQUIRED",
  );
  // El superadmin ve la alerta en el registro de errores (sin ids de pago ni montos).
  const errors = await billingApi.get(`/api/v1/admin/errors?tenantId=${A.id}`, { token: admin });
  expect(errors.status, JSON.stringify(errors.body)).toBe(200);
  expect(JSON.stringify(errors.body)).toContain("BillingChargeClosed");
  expect(JSON.stringify(errors.body)).not.toContain(ticket.body.payment.id);
  // El panel sigue sin mostrar la configuracion como paga.
  await signInPanel(page, billingUrl, world, A.owner.email);
  await openSubscription(page, billingUrl);
  await expect(
    page
      .getByRole("region", { name: "Configuración inicial" })
      .getByText("Pagada", { exact: true }),
  ).toHaveCount(0);
  expect(await billingFingerprint(db, B.id)).toBe(bBefore);
});

test("E2E-13 · D43.1 · monto que no coincide · el pago aprobado queda retenido (no se aplica), avisa al superadmin y un pago correcto despues si aplica; B no cambia", async ({
  page,
  api,
  billingApi,
  billingUrl,
  world,
  db,
}) => {
  const { A, B } = world.tenants;
  await resetBilling(db, A.id);
  const bBefore = await billingFingerprint(db, B.id);
  const admin = await adminToken(api, world);
  const alertsBefore = await errorCount(db, A.id, "BillingChargeAmountMismatch");
  const charge = await createSetupCharge(
    billingApi,
    admin,
    A.id,
    await planIdOf(billingApi, admin, "base"),
    "list",
  );
  const preference = await sim.preferenceOfCharge(charge.id);
  // (a) Un pago APROBADO desde el inicio con $ 1 de menos: se registra con el monto real, retenido, y avisa.
  const short = await sim.payPreference(preference.id, {
    outcome: "approved",
    amountMinor: SETUP.base.list - 100,
  });
  expect(short.status, JSON.stringify(short.body)).toBe(201);
  await expect
    .poll(async () => errorCount(db, A.id, "BillingChargeAmountMismatch"))
    .toBeGreaterThan(alertsBefore);
  const heldShort = await db.one<{ appliedKey: string; amount: number; status: string }>(
    `SELECT "appliedKey","amount","status" FROM "Payment" WHERE "tenantId" = $1`,
    [A.id],
  );
  expect(heldShort).toMatchObject({ status: "approved", amount: SETUP.base.list - 100 });
  expect(heldShort.appliedKey.endsWith(":held")).toBe(true);
  expect((await chargeRows(db, A.id))[0]!.status, "retenido: el cobro sigue pendiente").toBe(
    "pending",
  );

  // (b) Un ticket pendiente cuyo monto cambia en el simulador (sin webhook) y se acredita: tambien queda retenido.
  const alertsMid = await errorCount(db, A.id, "BillingChargeAmountMismatch");
  const ticket = await sim.payPreference(preference.id, { outcome: "pending" });
  await expect
    .poll(async () => db.count(`SELECT 1 FROM "Payment" WHERE "tenantId" = $1`, [A.id]))
    .toBe(2);
  expect((await sim.setPaymentAmount(ticket.body.payment.id, SETUP.base.list - 100)).status).toBe(
    200,
  );
  expect((await sim.accredit(ticket.body.payment.id)).status).toBe(200);
  await expect
    .poll(async () => errorCount(db, A.id, "BillingChargeAmountMismatch"))
    .toBeGreaterThan(alertsMid);
  expect((await chargeRows(db, A.id))[0]!.status, "retenido: el cobro sigue pendiente").toBe(
    "pending",
  );
  expect(
    await db.count(
      `SELECT 1 FROM "Payment" WHERE "tenantId" = $1 AND "status" = 'approved' AND "appliedKey" LIKE '%:held'`,
      [A.id],
    ),
  ).toBe(2);
  await signInPanel(page, billingUrl, world, A.owner.email);
  await openSubscription(page, billingUrl);
  const setup = page.getByRole("region", { name: "Configuración inicial" });
  await expect(setup.getByText("Pendiente de pago", { exact: true })).toBeVisible();
  await expect(setup.getByText("Pagada", { exact: true })).toHaveCount(0);

  // Un pago por el monto exacto, despues, si aplica.
  const right = await sim.payPreference(preference.id, { outcome: "approved" });
  expect(right.status).toBe(201);
  await waitChargeStatus(db, charge.id, "paid");
  expect(await db.count(`SELECT 1 FROM "Payment" WHERE "tenantId" = $1`, [A.id])).toBe(3);
  expect(await billingFingerprint(db, B.id)).toBe(bBefore);
});

test("E2E-13 · D24.2 · alta con un monto que no coincide · la suscripcion no se activa (retenido) y avisa; el pago correcto despues la activa; B no cambia", async ({
  api,
  billingApi,
  world,
  db,
}) => {
  const { cobros2: T, B } = world.tenants;
  await resetBilling(db, T.id);
  const bBefore = await billingFingerprint(db, B.id);
  const admin = await adminToken(api, world);
  await waiveSetupCharge(billingApi, admin, T.id);
  const adminUser = await loginAs(api, world, T.admin!);
  const alertsBefore = await errorCount(db, T.id, "BillingAmountMismatch");
  const checkout = await billingApi.post("/api/v1/billing/checkout", {
    token: adminUser,
    data: { planSlug: "base", billingCycle: "monthly" },
  });
  expect(checkout.status, JSON.stringify(checkout.body)).toBe(201);
  const pre = (await subscriptionRow(db, T.id))!.pendingProviderSubscriptionId!;
  const wrong = await sim.payPreapproval(pre, { outcome: "approved", amountMinor: 2_000_000 });
  expect(wrong.status, JSON.stringify(wrong.body)).toBe(201);
  await expect
    .poll(async () => errorCount(db, T.id, "BillingAmountMismatch"))
    .toBeGreaterThan(alertsBefore);
  const row = await subscriptionRow(db, T.id);
  expect(row!.providerSubscriptionId).toBeNull();
  expect(row!.tenantStatus).toBe("active");
  // Con el monto correcto (el que fijo el checkout) se activa.
  expect((await sim.payPreapproval(pre, { outcome: "approved" })).status).toBe(201);
  await expect
    .poll(async () => (await subscriptionRow(db, T.id))?.providerSubscriptionId)
    .toBe(pre);
  expect(await billingFingerprint(db, B.id)).toBe(bBefore);
});

test("E2E-13 · D43.5 · upgrade a mitad de periodo · prorrateo por dias, pago, features ya y PUT del monto a la preaprobacion; B no cambia", async ({
  page,
  api,
  billingApi,
  billingUrl,
  world,
  db,
}) => {
  const { cobros1: T, B } = world.tenants;
  await resetBilling(db, T.id);
  const bBefore = await billingFingerprint(db, B.id);
  const bGlobal = await db.fingerprint(B.id);
  const admin = await adminToken(api, world);
  await waiveSetupCharge(billingApi, admin, T.id);
  const owner = await ownerToken(api, world, T.owner);
  const providerId = await activateSubscription(billingApi, owner, db, T.id, "base");

  // Quedan 10 dias del periodo (hoy incluido): el prorrateo es la diferencia de precio por 10/total de dias.
  const today = todayIn(TZ);
  const periodEnd = addDays(today, 9);
  await db.exec(`UPDATE "Subscription" SET "currentPeriodEnd" = $2 WHERE "tenantId" = $1`, [
    T.id,
    periodEnd,
  ]);
  const expected = expectedProration({
    currentAmount: PRICES.base.monthly,
    newAmount: PRICES.premium.monthly,
    periodStart: addMonths(addDays(periodEnd, 1), -1),
    periodEnd,
    today,
  });
  expect(expected).toBeGreaterThan(0);
  expect(expected).toBeLessThan(PRICES.premium.monthly - PRICES.base.monthly);

  await signInPanel(page, billingUrl, world, T.owner.email);
  await openSubscription(page, billingUrl);
  await page.getByRole("radio", { name: /^Premium/ }).check();
  await page.getByRole("button", { name: "Cambiar de plan" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Cambiar al plan Premium")).toBeVisible();
  await expect(
    dialog.getByText(/Vamos a calcular la diferencia por los días que te quedan/),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Continuar" }).click();
  const result = page.getByRole("region", { name: "Pagá la diferencia para subir de plan" });
  await expect(result).toBeVisible();
  await expect(result.getByText(`es ${pesos(expected)}.`)).toBeVisible();
  await expect(result.getByRole("link", { name: "Pagar con Mercado Pago" })).toHaveAttribute(
    "href",
    MP_URL,
  );

  // Efecto en datos: cobro `proration` pendiente por el monto calculado a mano, con el precio objetivo del plan nuevo; el plan NO cambio.
  const [proration] = await chargeRows(db, T.id, "proration");
  expect(proration).toMatchObject({
    status: "pending",
    amount: expected,
    targetAmount: PRICES.premium.monthly,
  });
  const hours = (proration!.expiresAt!.getTime() - proration!.createdAt.getTime()) / HOUR_MS;
  expect(hours).toBeGreaterThan(47.9);
  expect(hours).toBeLessThan(48.1);
  let sub = await subscriptionRow(db, T.id);
  expect(sub).toMatchObject({ plan: "base", priceSnapshot: PRICES.base.monthly });
  expect(sub!.features).not.toContain("metrics.segmented");
  const view = await billingApi.get("/api/v1/billing/subscription", { token: owner });
  expect(dataOf<{ pendingCharges: ChargeDtoLite[] }>(view).pendingCharges[0]).toMatchObject({
    kind: "proration",
    amount: expected,
    status: "pending",
  });

  // Se paga: el plan y las features cambian YA; la preaprobacion se actualiza al precio nuevo en Mercado Pago.
  await payChargeApproved(db, proration!.id);
  sub = await subscriptionRow(db, T.id);
  expect(sub).toMatchObject({ plan: "premium", priceSnapshot: PRICES.premium.monthly });
  expect(sub!.features).toContain("metrics.segmented");
  expect(sub!.providerSubscriptionId).toBe(providerId);
  await expect
    .poll(async () => (await subscriptionRow(db, T.id))?.providerAmountTarget, {
      message: "la marca del monto se limpia cuando Mercado Pago confirma el PUT",
    })
    .toBeNull();
  const updates = await sim.preapprovalUpdates(providerId);
  expect(updates.length).toBeGreaterThanOrEqual(1);
  expect(JSON.stringify(updates.at(-1)!.body)).toContain(String(PRICES.premium.monthly / 100));
  const remote = (await sim.preapprovals(`sub:${sub!.id}`)).find((pre) => pre.id === providerId)!;
  expect(remote.auto_recurring.transaction_amount).toBe(PRICES.premium.monthly / 100);
  await openSubscription(page, billingUrl);
  await expect(
    page.getByRole("region", { name: "Tu plan" }).getByText("Premium", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("region", { name: "Cambios pendientes" })).toHaveCount(0);

  expect(await billingFingerprint(db, B.id)).toBe(bBefore);
  expect(await db.fingerprint(B.id)).toBe(bGlobal);
});

test("E2E-13 · D43.5 · downgrade programado al fin del periodo · sigue el plan actual hasta que cobra la preaprobacion nueva; B no cambia", async ({
  page,
  api,
  billingApi,
  billingUrl,
  world,
  db,
  crons,
}) => {
  const { cobros2: T, B } = world.tenants;
  await resetBilling(db, T.id);
  const bBefore = await billingFingerprint(db, B.id);
  const admin = await adminToken(api, world);
  await waiveSetupCharge(billingApi, admin, T.id);
  const owner = await ownerToken(api, world, T.owner);
  const oldProviderId = await activateSubscription(billingApi, owner, db, T.id, "premium");
  const today = todayIn(TZ);
  const periodEnd = addDays(today, 9);
  await db.exec(`UPDATE "Subscription" SET "currentPeriodEnd" = $2 WHERE "tenantId" = $1`, [
    T.id,
    periodEnd,
  ]);

  const request = await billingApi.post("/api/v1/billing/checkout", {
    token: owner,
    data: { planSlug: "base", billingCycle: "monthly" },
  });
  expect(request.status, JSON.stringify(request.body)).toBe(201);
  const scheduled = dataOf<{ kind: string; effectiveAt: string; checkoutUrl: string }>(request);
  expect(scheduled.kind).toBe("scheduled");
  expect(scheduled.checkoutUrl).toMatch(MP_URL);
  // Rige el dia siguiente al ultimo dia pagado, a las 00:00 del calendario del tenant (UTC-3).
  expect(scheduled.effectiveAt).toBe(`${addDays(periodEnd, 1)}T03:00:00.000Z`);
  let sub = await subscriptionRow(db, T.id);
  expect(sub).toMatchObject({
    plan: "premium",
    pendingPlan: "base",
    priceSnapshot: PRICES.premium.monthly,
  });
  expect(sub!.features, "las features de Premium siguen hasta el fin del periodo").toContain(
    "metrics.segmented",
  );
  const newProviderId = sub!.pendingProviderSubscriptionId!;
  expect(newProviderId).not.toBe(oldProviderId);
  const view = await billingApi.get("/api/v1/billing/subscription", { token: owner });
  expect(
    dataOf<{ pendingPlanSlug: string; pendingStartsAt: string; plan: { slug: string } }>(view),
  ).toMatchObject({
    pendingPlanSlug: "base",
    pendingStartsAt: addDays(periodEnd, 1),
    plan: { slug: "premium" },
  });
  await signInPanel(page, billingUrl, world, T.owner.email);
  await openSubscription(page, billingUrl);
  const [dd, mm, yyyy] = [
    addDays(periodEnd, 1).slice(8, 10),
    addDays(periodEnd, 1).slice(5, 7),
    addDays(periodEnd, 1).slice(0, 4),
  ];
  await expect(
    page.getByText(new RegExp(`^Tu plan pasa a Base el ${dd}/${mm}/${yyyy}[.]$`)),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Tu plan" }).getByText("Premium", { exact: true }),
  ).toBeVisible();

  // Llega el dia: Mercado Pago cobra la preaprobacion nueva. Con el reloj en ese dia, el cron del ciclo no cambia nada a mano.
  const clock = new TestClock();
  clock.advance((9 + 1) * DAY_MS);
  expect((await sim.payPreapproval(newProviderId, { outcome: "approved" })).status).toBe(201);
  await expect.poll(async () => (await subscriptionRow(db, T.id))?.plan).toBe("base");
  sub = await subscriptionRow(db, T.id);
  expect(sub).toMatchObject({
    plan: "base",
    pendingPlan: null,
    priceSnapshot: PRICES.base.monthly,
    providerSubscriptionId: newProviderId,
    status: "active",
  });
  expect(sub!.features).not.toContain("metrics.segmented");
  expect(sub!.currentPeriodEnd! > periodEnd).toBe(true);
  const lifecycle = await crons.lifecycle(clock, [T.id]);
  expect(lifecycle.tenantErrors).toBe(0);
  expect((await subscriptionRow(db, T.id))!.tenantStatus).toBe("active");
  await expect
    .poll(
      async () =>
        (await sim.preapprovals(`sub:${sub!.id}`)).find((pre) => pre.id === oldProviderId)?.status,
    )
    .toBe("cancelled");
  await openSubscription(page, billingUrl);
  await expect(
    page.getByRole("region", { name: "Tu plan" }).getByText("Base", { exact: true }),
  ).toBeVisible();
  await expect(page.locator('[data-pending="true"]')).toHaveCount(0);
  expect(await billingFingerprint(db, B.id)).toBe(bBefore);
});

test("E2E-13 · D43.5 · cambio de periodo programado · mensual a trimestral rige al fin del periodo, con el precio del periodo nuevo; B no cambia", async ({
  page,
  api,
  billingApi,
  billingUrl,
  world,
  db,
}) => {
  const { cobros2: T, B } = world.tenants;
  await resetBilling(db, T.id);
  const bBefore = await billingFingerprint(db, B.id);
  const admin = await adminToken(api, world);
  await waiveSetupCharge(billingApi, admin, T.id);
  const owner = await ownerToken(api, world, T.owner);
  await activateSubscription(billingApi, owner, db, T.id, "base");
  const today = todayIn(TZ);
  const periodEnd = addDays(today, 9);
  await db.exec(`UPDATE "Subscription" SET "currentPeriodEnd" = $2 WHERE "tenantId" = $1`, [
    T.id,
    periodEnd,
  ]);

  await signInPanel(page, billingUrl, world, T.owner.email);
  await openSubscription(page, billingUrl);
  await stubMercadoPago(page);
  await page.getByRole("radio", { name: "Trimestral" }).check();
  await page.getByRole("radio", { name: /^Base/ }).check();
  await page.getByRole("button", { name: "Cambiar de plan" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Cambiar al período Trimestral")).toBeVisible();
  await dialog.getByRole("button", { name: "Ir a Mercado Pago" }).click();
  const result = page.getByRole("region", { name: "Cambio programado" });
  await expect(result).toBeVisible();
  const day = addDays(periodEnd, 1);
  await expect(
    result.getByText(
      `El cambio rige el ${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}.`,
    ),
  ).toBeVisible();
  let sub = await subscriptionRow(db, T.id);
  expect(sub).toMatchObject({
    plan: "base",
    billingCycle: "monthly",
    pendingBillingCycle: "quarterly",
    priceSnapshot: PRICES.base.monthly,
  });
  const newProviderId = sub!.pendingProviderSubscriptionId!;
  const [newPre] = (await sim.preapprovals(`sub:${sub!.id}`)).filter(
    (pre) => pre.id === newProviderId,
  );
  expect(newPre!.auto_recurring).toMatchObject({
    frequency: 3,
    transaction_amount: PRICES.base.quarterly / 100,
  });
  await openSubscription(page, billingUrl);
  const when = `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;
  await expect(
    page.getByText(new RegExp(`^Tu período pasa a Trimestral el ${when}[.]$`)),
  ).toBeVisible();

  // Mercado Pago cobra la preaprobacion trimestral: rige el periodo nuevo y su precio.
  expect((await sim.payPreapproval(newProviderId, { outcome: "approved" })).status).toBe(201);
  await expect.poll(async () => (await subscriptionRow(db, T.id))?.billingCycle).toBe("quarterly");
  sub = await subscriptionRow(db, T.id);
  expect(sub).toMatchObject({
    plan: "base",
    pendingBillingCycle: null,
    priceSnapshot: PRICES.base.quarterly,
    providerSubscriptionId: newProviderId,
  });
  expect(sub!.currentPeriodEnd! >= addDays(today, 85)).toBe(true);
  expect(await billingFingerprint(db, B.id)).toBe(bBefore);
});

test("E2E-13 · D43.5 · un cambio por vez · con un pendiente otro es 409 PENDING_CHANGE_EXISTS, cancelar lo libera y subir de plan + cambiar de periodo no se ofrece (422); B no cambia", async ({
  page,
  api,
  billingApi,
  billingUrl,
  world,
  db,
}) => {
  const { cobros3: T, B } = world.tenants;
  await resetBilling(db, T.id);
  const bBefore = await billingFingerprint(db, B.id);
  const bGlobal = await db.fingerprint(B.id);
  const admin = await adminToken(api, world);
  await waiveSetupCharge(billingApi, admin, T.id);
  const owner = await ownerToken(api, world, T.owner);
  const second = await loginAs(api, world, T.admin!);
  await activateSubscription(billingApi, owner, db, T.id, "base");
  const periodEnd = addDays(todayIn(TZ), 9);
  await db.exec(`UPDATE "Subscription" SET "currentPeriodEnd" = $2 WHERE "tenantId" = $1`, [
    T.id,
    periodEnd,
  ]);

  // Subir de plan Y cambiar de periodo a la vez: la interfaz no lo ofrece y la API responde 422 (nada queda pendiente).
  await signInPanel(page, billingUrl, world, T.owner.email);
  await openSubscription(page, billingUrl);
  await page.getByRole("radio", { name: "Trimestral" }).check();
  await expect(page.getByRole("radio", { name: /^Premium/ })).toBeDisabled();
  await expect(
    page.getByText(
      "Para subir de plan mantené tu período actual (Mensual). El cambio de período se pide aparte, después.",
    ),
  ).toBeVisible();
  await expect(page.getByRole("radio", { name: /^Base/ })).toBeEnabled();
  const both = await billingApi.post("/api/v1/billing/checkout", {
    token: owner,
    data: { planSlug: "premium", billingCycle: "quarterly" },
  });
  expectFail(both, 422, "VALIDATION_ERROR");
  expect(await chargeRows(db, T.id, "proration")).toHaveLength(0);
  expect((await subscriptionRow(db, T.id))!.pendingProviderSubscriptionId).toBeNull();

  // Upgrade: queda un prorrateo pendiente. Otro cambio (cambio de periodo) -> 409 PENDING_CHANGE_EXISTS con su mensaje.
  const upgrade = await billingApi.post("/api/v1/billing/checkout", {
    token: owner,
    data: { planSlug: "premium", billingCycle: "monthly" },
  });
  expect(upgrade.status, JSON.stringify(upgrade.body)).toBe(201);
  expect(dataOf<{ kind: string }>(upgrade).kind).toBe("proration");
  const blocked = await billingApi.post("/api/v1/billing/checkout", {
    token: second,
    data: { planSlug: "base", billingCycle: "quarterly" },
  });
  expectFail(blocked, 409, "PENDING_CHANGE_EXISTS");
  expect(envelope(blocked).message).toBe(
    "Ya hay un cambio de plan pendiente: cancelelo antes de pedir otro",
  );
  expect(await chargeRows(db, T.id, "proration")).toHaveLength(1);
  await openSubscription(page, billingUrl);
  const pending = page.getByRole("region", { name: "Cambios pendientes" });
  await expect(pending.getByText("Diferencia para subir al plan Premium")).toBeVisible();
  await expect(
    pending.getByText(
      "Hacés un cambio por vez: para pedir otro, primero cancelá el que está pendiente.",
    ),
  ).toBeVisible();
  await expect(page.locator('[data-locked-reason="pending"]')).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Cambiar de plan" })).toBeDisabled();

  // Cancelar el prorrateo desde el panel: su link deja de valer y se puede pedir otro cambio.
  const proration = (await chargeRows(db, T.id, "proration"))[0]!;
  await pending.getByRole("button", { name: "Cancelar cambio pendiente" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Sí, cancelar el cambio" }).click();
  await expect(page.getByText("Cambio cancelado.")).toBeVisible();
  expect((await chargeRows(db, T.id, "proration"))[0]!.status).toBe("canceled");
  expect(
    (
      await sim.payPreference((await sim.preferenceOfCharge(proration.id)).id, {
        outcome: "approved",
      })
    ).status,
    "el link del prorrateo cancelado ya no se puede pagar",
  ).toBe(409);
  const rescheduled = await billingApi.post("/api/v1/billing/checkout", {
    token: second,
    data: { planSlug: "base", billingCycle: "quarterly" },
  });
  expect(rescheduled.status, JSON.stringify(rescheduled.body)).toBe(201);
  expect(dataOf<{ kind: string }>(rescheduled).kind).toBe("scheduled");

  // Con un cambio PROGRAMADO pendiente tambien rige un cambio por vez; cancelarlo cancela la preaprobacion nueva.
  const stillBlocked = await billingApi.post("/api/v1/billing/checkout", {
    token: second,
    data: { planSlug: "premium", billingCycle: "monthly" },
  });
  expectFail(stillBlocked, 409, "PENDING_CHANGE_EXISTS");
  const scheduledProvider = (await subscriptionRow(db, T.id))!.pendingProviderSubscriptionId!;
  const sameAgain = await billingApi.call("DELETE", "/api/v1/billing/pending-change", {
    token: second,
  });
  expect(sameAgain.status, JSON.stringify(sameAgain.body)).toBe(200);
  expect(dataOf<{ canceled: string }>(sameAgain).canceled).toBe("subscription");
  const cleared = await subscriptionRow(db, T.id);
  expect(cleared!.pendingProviderSubscriptionId).toBeNull();
  expect(cleared!.pendingBillingCycle).toBeNull();
  await expect
    .poll(
      async () =>
        (await sim.preapprovals(`sub:${cleared!.id}`)).find((pre) => pre.id === scheduledProvider)
          ?.status,
    )
    .toBe("cancelled");
  expect(await billingFingerprint(db, B.id)).toBe(bBefore);
  expect(await db.fingerprint(B.id)).toBe(bGlobal);
});

test("E2E-13 · D43.7 / D11 / D24 · cuotas rechazadas y baja por Mercado Pago · solo se registran, vence por tiempo (past_due, blocked) y se regulariza con un checkout nuevo de otro plan y periodo; B no cambia", async ({
  page,
  api,
  billingApi,
  billingUrl,
  world,
  db,
  crons,
}) => {
  const { cobros1: T, B } = world.tenants;
  await resetBilling(db, T.id);
  const bBefore = await billingFingerprint(db, B.id);
  const bGlobal = await db.fingerprint(B.id);
  const admin = await adminToken(api, world);
  await waiveSetupCharge(billingApi, admin, T.id);
  const user = await loginAs(api, world, T.admin!);
  const providerId = await activateSubscription(billingApi, user, db, T.id, "premium");

  // Tres cuotas rechazadas y la baja de la preaprobacion por Mercado Pago: la API las registra, NO cambia estados.
  const rejected = await sim.rejectInstallments(providerId, { count: 3 });
  expect(rejected.status, JSON.stringify(rejected.body)).toBe(200);
  await expect
    .poll(async () =>
      db.count(`SELECT 1 FROM "Payment" WHERE "tenantId" = $1 AND "status" = 'rejected'`, [T.id]),
    )
    .toBe(3);
  await expect
    .poll(async () => (await subscriptionRow(db, T.id))?.providerCancelledAt, {
      message: "la baja por el proveedor se detecta por webhook",
    })
    .not.toBeNull();
  let sub = await subscriptionRow(db, T.id);
  expect(sub).toMatchObject({ status: "active", tenantStatus: "active", plan: "premium" });
  expect(sub!.providerSubscriptionId).toBe(providerId);

  // El periodo pagado se agota sin otro pago (se corre en la base el dia que paso): L11 dia 0 = past_due con aviso.
  await db.exec(`UPDATE "Subscription" SET "currentPeriodEnd" = $2 WHERE "tenantId" = $1`, [
    T.id,
    addDays(todayIn(TZ), -1),
  ]);
  const clock = new TestClock();
  expect((await crons.lifecycle(clock, [T.id])).tenantErrors).toBe(0);
  expect((await subscriptionRow(db, T.id))!.tenantStatus).toBe("past_due");
  await signInPanel(page, billingUrl, world, T.admin!.email);
  await openSubscription(page, billingUrl);
  await expect(
    page.getByRole("alert").filter({ hasText: "No pudimos cobrar tu suscripción" }).first(),
  ).toContainText(/Regularizá antes del \d{2}\/\d{2} para evitar el bloqueo del panel/);
  const history = page.getByRole("table", { name: "Pagos de la suscripción" });
  await expect(history.getByText("Rechazado", { exact: true })).toHaveCount(3);
  // Dia 7: el panel se bloquea (D11).
  clock.advance(7 * DAY_MS);
  await crons.lifecycle(clock, [T.id]);
  expect((await subscriptionRow(db, T.id))!.tenantStatus).toBe("blocked");

  // Regulariza con un checkout NUEVO de otro plan y otro periodo (D24.6): Base trimestral. No rige hasta que se paga.
  await stubMercadoPago(page);
  await openSubscription(page, billingUrl);
  await expect(
    page.getByRole("heading", { name: "Tu suscripción está vencida", level: 1 }),
  ).toBeVisible();
  await page.getByRole("radio", { name: "Trimestral" }).check();
  await page.getByRole("radio", { name: /^Base/ }).check();
  await page.getByRole("button", { name: "Cambiar de plan" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(/para regularizar tu suscripción/)).toBeVisible();
  await dialog.getByRole("button", { name: "Ir a Mercado Pago" }).click();
  await page.waitForURL(MP_URL);
  sub = await subscriptionRow(db, T.id);
  expect(sub!.pendingProviderSubscriptionId).not.toBeNull();
  expect(sub!.pendingProviderSubscriptionId).not.toBe(providerId);
  expect(sub).toMatchObject({ plan: "premium", tenantStatus: "blocked" });
  const newProviderId = sub!.pendingProviderSubscriptionId!;
  expect((await sim.payPreapproval(newProviderId, { outcome: "approved" })).status).toBe(201);
  await expect.poll(async () => (await subscriptionRow(db, T.id))?.tenantStatus).toBe("active");
  sub = await subscriptionRow(db, T.id);
  expect(sub).toMatchObject({
    status: "active",
    plan: "base",
    billingCycle: "quarterly",
    priceSnapshot: PRICES.base.quarterly,
    providerSubscriptionId: newProviderId,
    providerCancelledAt: null,
  });
  expect(sub!.currentPeriodEnd! >= addDays(todayIn(TZ), 85)).toBe(true);
  await openSubscription(page, billingUrl);
  await expect(page.getByRole("heading", { name: "Suscripción", level: 1 })).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Tu plan" }).getByText("Al día", { exact: true }),
  ).toBeVisible();
  expect(await billingFingerprint(db, B.id)).toBe(bBefore);
  expect(await db.fingerprint(B.id)).toBe(bGlobal);
});

test("E2E-13 · aislamiento · B no ve los cobros ni el link de A, no puede cancelarlos y no entra al backoffice; A no cambia", async ({
  page,
  api,
  billingApi,
  billingUrl,
  world,
  db,
}) => {
  const { A, B } = world.tenants;
  await resetBilling(db, A.id);
  const bBefore = await billingFingerprint(db, B.id);
  const admin = await adminToken(api, world);
  const charge = await createSetupCharge(
    billingApi,
    admin,
    A.id,
    await planIdOf(billingApi, admin, "premium"),
    "list",
  );
  const aBefore = await billingFingerprint(db, A.id);

  const bOwner = await ownerToken(api, world, B.owner);
  const ownCharges = await billingApi.get("/api/v1/billing/charges", { token: bOwner });
  expect(ownCharges.status).toBe(200);
  expect(dataOf<{ items: unknown[] }>(ownCharges).items).toEqual([]);
  expect(JSON.stringify(ownCharges.body)).not.toContain(charge.id);
  expect((await billingApi.get("/api/v1/billing/subscription", { token: bOwner })).status).toBe(
    404,
  );
  expectFail(
    await billingApi.call("DELETE", "/api/v1/billing/pending-change", { token: bOwner }),
    404,
  );
  expectFail(
    await billingApi.post("/api/v1/billing/checkout", {
      token: bOwner,
      data: { planSlug: "base" },
    }),
    409,
    "SETUP_REQUIRED",
  );
  // El backoffice es solo del superadmin: B no genera, bonifica ni lista cobros (de A ni propios).
  const planId = await planIdOf(billingApi, admin, "base");
  for (const [method, path, data] of [
    ["POST", `/api/v1/admin/tenants/${A.id}/setup-charge`, { planId, variant: "list" }],
    ["POST", `/api/v1/admin/tenants/${A.id}/setup-charge/waive`, { reason: "intento ajeno" }],
    ["GET", `/api/v1/admin/tenants/${A.id}/charges`, undefined],
    ["GET", "/api/v1/admin/plans", undefined],
  ] as const) {
    const result = await billingApi.call(method, path, {
      token: bOwner,
      ...(data ? { data } : {}),
    });
    expect([401, 403], `${method} ${path}`).toContain(result.status);
  }
  // La pantalla de B no tiene el link ni el monto de A.
  await signInPanel(page, billingUrl, world, B.owner.email);
  await openSubscription(page, billingUrl);
  const html = await page.content();
  expect(html).not.toContain(charge.checkoutUrl!);
  expect(html).not.toContain(charge.id);
  await expect(
    page
      .getByRole("region", { name: "Configuración inicial" })
      .getByText(/Todavía no tenés el link de pago/),
  ).toBeVisible();
  // El cobro de A sigue intacto y B solo vio su propio estado.
  expect(await billingFingerprint(db, A.id)).toBe(aBefore);
  expect(await billingFingerprint(db, B.id)).toBe(bBefore);
  const adminList = await billingApi.get(`/api/v1/admin/tenants/${B.id}/charges`, { token: admin });
  expect(dataOf<{ items: unknown[] }>(adminList).items).toEqual([]);
  expect((await chargeRows(db, A.id))[0]).toMatchObject({ id: charge.id, status: "pending" });
});

test("E2E-13 · D43 enmienda 3 · el panel nunca recibe ni muestra el precio «en llamada» (setupCallAmount); el backoffice si; B no cambia", async ({
  page,
  api,
  billingApi,
  billingUrl,
  world,
  db,
}) => {
  const { A, B } = world.tenants;
  await resetBilling(db, A.id);
  const bBefore = await billingFingerprint(db, B.id);
  const admin = await adminToken(api, world);
  const plans = await billingApi.get("/api/v1/admin/plans", { token: admin });
  expect(JSON.stringify(plans.body), "el backoffice ve el precio en llamada").toContain(
    `"setupCallAmount":${String(SETUP.premium.call)}`,
  );
  const charge = await createSetupCharge(
    billingApi,
    admin,
    A.id,
    await planIdOf(billingApi, admin, "premium"),
    "list",
  );
  expect(charge.amount).toBe(SETUP.premium.list);
  const owner = await ownerToken(api, world, A);
  for (const path of ["plans", "charges", "payments"]) {
    const result = await billingApi.get(`/api/v1/billing/${path}`, { token: owner });
    const text = JSON.stringify(result.body);
    expect(text, path).not.toContain("setupCallAmount");
    expect(text, path).not.toContain(String(SETUP.premium.call));
    expect(text, path).not.toContain(String(SETUP.base.call));
  }
  await signInPanel(page, billingUrl, world, A.owner.email);
  await openSubscription(page, billingUrl);
  await expect(
    page
      .getByRole("region", { name: "Configuración inicial" })
      .getByText(pesos(SETUP.premium.list)),
  ).toBeVisible();
  const html = await page.content();
  const visible = await page.locator("body").innerText();
  for (const text of [html, visible]) {
    expect(text).not.toContain("setupCallAmount");
    expect(text).not.toContain(String(SETUP.premium.call));
    expect(text).not.toContain(pesos(SETUP.premium.call));
    expect(text).not.toContain(pesos(SETUP.base.call));
  }
  expect(await billingFingerprint(db, B.id)).toBe(bBefore);
});
