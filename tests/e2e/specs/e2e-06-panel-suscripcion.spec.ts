import type { Page } from "@playwright/test";
import {
  PLAN_FEATURES,
  PLAN_NAMES,
  PLAN_SLUGS,
  buildFeaturesSnapshot,
  type PlanSlug,
} from "@smartprop/shared";
import { expect, test } from "../fixtures";
import { hasHorizontalOverflow, seriousViolations } from "../support/axe";
import { envelope } from "../support/api";
import { loginBackoffice, openBackofficeForm } from "../support/backoffice";
import { expectFail, loginAs } from "../support/catalog";
import type { TestDb } from "../support/db";
import { submitLogin } from "../support/ui";
import type { World, WorldTenant } from "../support/world";

/**
 * E2E-06 (panel) · P8 suscripcion y avisos de pago · RF-15, D5, D10, D11, D24, L11, L12 · M8-05. Navegador real
 * (Chromium) contra la API real (Postgres real con RLS) con Mercado Pago FALSO (el cliente en memoria de la API: ningun
 * cobro sale a internet; la pagina de pago `www.mercadopago.com.ar` se intercepta en el navegador) y dos inmobiliarias: A
 * (sin suscripcion: alta por checkout) y B (otra inmobiliaria, para verificar que NO cambia).
 *
 * Cubre (parte panel de E2E-06): estado vacio y alta con redireccion al `initPoint` https, el cliente que nunca manda
 * precio ni tenantId, plan al dia con historial de pagos, pago vencido (banner con la fecha limite en el shell y en P1),
 * panel bloqueado (solo la pantalla de pago: el resto del menu y de las rutas queda bloqueado y la API responde 403
 * `SUBSCRIPTION_BLOCKED`), sitio suspendido, baja, rol del agente (ve solo el estado; la API responde 403), axe y movil
 * sin desborde. NO cubre (es de QA M8-06, que siembra suscripciones reales en el mundo): el ciclo completo con reloj
 * (dias 7, 15, 30, 180), el webhook y la reactivacion por pago.
 *
 * Diferencias con el prototipo (declaradas): (1) el prototipo dibuja SOLO la pantalla de pago bloqueado (P8, en la
 * URL `/panel/pago`) y el aviso de P1; aca P8 es la pantalla completa `/panel/suscripcion` (plan, estado, proximo cobro,
 * historial de pagos y cambio de plan) y la de pago bloqueado es la misma ruta con otro titulo; (2) el monto va formateado
 * en pesos (el prototipo dice "$ —"); (3) el aviso de P1 se muestra en el shell de TODAS las pantallas del panel, con
 * la fecha limite de la API; (4) "Pagar con Mercado Pago" inicia el cobro del plan actual (el prototipo apunta a P1).
 *
 * Serial: las pruebas siembran las suscripciones de los tenants de estados y las leen en orden.
 */
test.describe.configure({ mode: "serial" });

const MP_URL = /^https:\/\/www\.mercadopago\.com\.ar\//;

interface SeedOptions {
  plan: PlanSlug;
  status: "active" | "past_due" | "canceled";
  /** Dias desde hoy (UTC) hasta el ultimo dia cubierto; negativo = vencido. */
  periodEndOffsetDays: number;
}

/** Siembra la suscripcion y dos pagos (uno aprobado y uno rechazado) de un tenant, con el rol del migrador. */
async function seedSubscription(db: TestDb, tenant: WorldTenant, options: SeedOptions) {
  await db.exec(`DELETE FROM "Payment" WHERE "tenantId" = $1`, [tenant.id]);
  await db.exec(`DELETE FROM "Subscription" WHERE "tenantId" = $1`, [tenant.id]);
  const snapshot = buildFeaturesSnapshot(options.plan, PLAN_FEATURES[options.plan]);
  const sub = await db.one<{ id: string }>(
    `INSERT INTO "Subscription" ("tenantId","planId","status","featuresSnapshot","priceSnapshot","currentPeriodEnd",
       "providerSubscriptionId")
     SELECT $1, p."id", $2, $3::jsonb, p."priceAmount", (now() AT TIME ZONE 'UTC')::date + $4::int, $5
       FROM "Plan" p WHERE p."slug" = $6 RETURNING "id"`,
    [
      tenant.id,
      options.status,
      JSON.stringify(snapshot),
      options.periodEndOffsetDays,
      `mp-sub-e2e-${tenant.slug}`,
      options.plan,
    ],
  );
  const amount = (
    await db.one<{ priceAmount: number }>(`SELECT "priceAmount" FROM "Plan" WHERE "slug" = $1`, [
      options.plan,
    ])
  ).priceAmount;
  const payments: [string, "approved" | "rejected", string][] = [
    [`mp-pay-e2e-${tenant.slug}-1`, "approved", "now() - interval '40 days'"],
    [`mp-pay-e2e-${tenant.slug}-2`, "rejected", "NULL"],
  ];
  for (const [reference, status, paidAt] of payments) {
    await db.exec(
      `INSERT INTO "Payment" ("tenantId","subscriptionId","providerPaymentId","status","amount","appliedKey","paidAt")
       VALUES ($1,$2,$3,$4,$5,$6,${paidAt})`,
      [tenant.id, sub.id, reference, status, amount, `${reference}:${status}`],
    );
  }
}

/** Huella de lo que el tenant tiene en facturacion: si cambia algo de B desde A, cambia la huella. */
async function billingFingerprint(db: TestDb, tenantId: string): Promise<string> {
  const subs = await db.rows(
    `SELECT to_jsonb(s) AS row FROM "Subscription" s WHERE s."tenantId" = $1 ORDER BY s."id"`,
    [tenantId],
  );
  const pays = await db.rows(
    `SELECT to_jsonb(p) AS row FROM "Payment" p WHERE p."tenantId" = $1 ORDER BY p."id"`,
    [tenantId],
  );
  return JSON.stringify({ subs, pays });
}

async function signIn(page: Page, smartpropUrl: string, world: World, email: string) {
  await submitLogin(page, smartpropUrl, email, world.password);
  await expect(page).toHaveURL(`${smartpropUrl}/panel`);
}

/** D45: pone la marca de bonificada como lo haria el backoffice (rol superadmin); el tenant no puede escribirla. */
async function setComplimentary(db: TestDb, tenantId: string) {
  await db.execAsSuperadmin(
    `UPDATE "Tenant" SET "complimentaryReason" = 'Piloto E2E sin cargo', "complimentarySince" = now() WHERE "id" = $1`,
    [tenantId],
  );
}

async function clearComplimentary(db: TestDb, tenantId: string) {
  await db.execAsSuperadmin(
    `UPDATE "Tenant" SET "complimentaryReason" = NULL, "complimentarySince" = NULL WHERE "id" = $1`,
    [tenantId],
  );
}

test.describe("E2E-06 · panel de suscripcion (P8)", () => {
  // El mundo E2E no trae el catalogo de planes y el seed (`seedPlans`) los deja NO vendibles hasta que el humano carga los
  // precios reales (D14, D24): la API los rechaza con 422 PLAN_NOT_SELLABLE y el panel no ofrece contratar. Para probar el
  // alta, el cambio de plan y sembrar suscripciones se cargan los 4 planes de D5 (precio de PRUEBA, Base y Premium a la
  // venta) durante este archivo; al terminar quedan como los deja el seed (ninguno a la venta).
  const PRICES: Record<PlanSlug, number> = {
    base: 2_500_000,
    premium: 4_500_000,
    pro: 9_000_000,
    full: 15_000_000,
  };
  test.beforeAll(async ({ db }) => {
    for (const slug of PLAN_SLUGS) {
      await db.exec(
        `INSERT INTO "Plan" ("slug","name","features","priceAmount","currency","billingCycle","isSellable")
         VALUES ($1,$2,$3::jsonb,$4,'ARS','monthly',$5)
         ON CONFLICT ("slug") DO UPDATE SET "isSellable" = EXCLUDED."isSellable", "priceAmount" = EXCLUDED."priceAmount",
           "features" = EXCLUDED."features"`,
        [
          slug,
          PLAN_NAMES[slug],
          JSON.stringify([...PLAN_FEATURES[slug]]),
          PRICES[slug],
          slug === "base" || slug === "premium",
        ],
      );
    }
    // D43.4: el checkout toma el precio de `PlanPrice` (un plan sin precio para el periodo es 422): el mensual de cada plan.
    await db.exec(
      `INSERT INTO "PlanPrice" ("planId","billingCycle","amount","currency")
       SELECT "id", 'monthly', "priceAmount", 'ARS' FROM "Plan"
       ON CONFLICT ("planId","billingCycle") DO UPDATE SET "amount" = EXCLUDED."amount"`,
    );
  });
  test.afterAll(async ({ db, world }) => {
    await db.exec(`UPDATE "Plan" SET "isSellable" = false`);
    await db.exec(`DELETE FROM "Charge" WHERE "tenantId" = $1`, [world.tenants.A.id]);
  });

  test("E2E-06 · L11 · sin suscripcion confirmada · estado vacio y alta con redireccion al initPoint https; el cliente no manda precio ni tenantId; B no cambia", async ({
    page,
    smartpropUrl,
    world,
    db,
  }) => {
    const { A, B } = world.tenants;
    await db.exec(`DELETE FROM "Payment" WHERE "tenantId" = $1`, [A.id]);
    await db.exec(`DELETE FROM "Subscription" WHERE "tenantId" = $1`, [A.id]);
    // D43.3: el alta exige la configuracion pagada o bonificada (sin ella el panel la deshabilita y la API responde 409
    // SETUP_REQUIRED). Este caso prueba el alta, no el cobro de la configuracion (E2E-13): se la deja bonificada.
    await db.exec(`DELETE FROM "Charge" WHERE "tenantId" = $1`, [A.id]);
    await db.exec(
      `INSERT INTO "Charge" ("tenantId","kind","status","planId","billingCycle","amount","priceVariant","waivedReason")
       SELECT $1, 'setup', 'waived', "id", 'monthly', 0, 'list', 'Configuracion bonificada para la prueba'
         FROM "Plan" WHERE "slug" = 'premium'`,
      [A.id],
    );
    const bBefore = await billingFingerprint(db, B.id);

    await page.route(MP_URL, (route) =>
      route.fulfill({ status: 200, body: "Mercado Pago (falso)" }),
    );
    const checkoutBodies: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().includes("/panel/suscripcion")) {
        checkoutBodies.push(request.postData() ?? "");
      }
    });

    await signIn(page, smartpropUrl, world, A.owner.email);
    await page.goto(`${smartpropUrl}/panel/suscripcion`);
    await expect(page.getByText("Todavía no tenés una suscripción activa")).toBeVisible();
    await expect(page.getByRole("region", { name: "Historial de pagos" })).toHaveCount(0);
    expect(await seriousViolations(page)).toEqual([]);

    // Sin elegir plan: error de formulario, nada se cobra.
    await page.getByRole("button", { name: "Contratar con Mercado Pago" }).click();
    await expect(page.getByText("Elegí un plan para continuar.")).toBeVisible();

    await page.getByRole("radio", { name: /Premium/ }).check();
    await page.getByRole("button", { name: "Contratar con Mercado Pago" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Contratar el plan Premium")).toBeVisible();
    await dialog.getByRole("button", { name: "Ir a Mercado Pago" }).click();
    await page.waitForURL(MP_URL);

    // Efecto en datos: alta PENDIENTE de A (rige al confirmarse el primer pago, D24) con el precio del plan en la base.
    const sub = await db.one<{
      pending: string | null;
      price: number;
      planPrice: number;
      active: string | null;
    }>(
      `SELECT s."pendingProviderSubscriptionId" AS pending, s."priceSnapshot" AS price, p."priceAmount" AS "planPrice",
              s."providerSubscriptionId" AS active
         FROM "Subscription" s JOIN "Plan" p ON p."id" = coalesce(s."pendingPlanId", s."planId")
        WHERE s."tenantId" = $1`,
      [A.id],
    );
    expect(sub.pending).not.toBeNull();
    expect(sub.active, "todavia no hay cobro confirmado").toBeNull();
    expect(sub.price).toBe(sub.planPrice);
    // El cuerpo que sale del navegador a la Server Action no lleva un precio ni un tenantId.
    for (const body of checkoutBodies) {
      expect(body).not.toMatch(/priceAmount|\bamount\b|tenantId/i);
    }
    // B no cambio.
    expect(await billingFingerprint(db, B.id)).toBe(bBefore);
  });

  test("E2E-06 · D45 · inmobiliaria bonificada · «Sin cargo» con y sin plan, sin contratar ni cambiar de plan; la API no abre el cobro; B no cambia", async ({
    page,
    smartpropUrl,
    world,
    db,
  }) => {
    const { A, B } = world.tenants;
    await db.execAsSuperadmin(`UPDATE "Tenant" SET "status" = 'active' WHERE "id" = $1`, [A.id]);
    await db.exec(`DELETE FROM "Payment" WHERE "tenantId" = $1`, [A.id]);
    await db.exec(`DELETE FROM "Subscription" WHERE "tenantId" = $1`, [A.id]);
    try {
      await setComplimentary(db, A.id);
      const bBefore = await billingFingerprint(db, B.id);
      await signIn(page, smartpropUrl, world, A.owner.email);

      // 1) Con la marca, activa y sin Subscription: «Plan bonificado».
      await page.goto(`${smartpropUrl}/panel/suscripcion`);
      await expect(page.getByRole("heading", { name: "Suscripción", level: 1 })).toBeVisible();
      await expect(page.getByText("Sin cargo", { exact: true })).toBeVisible();
      await expect(page.getByText("Plan bonificado", { exact: true })).toBeVisible();
      await expect(page.getByText(/la gestiona SmartBusiness/)).toBeVisible();
      await expect(page.getByText("Todavía no tenés una suscripción activa")).toHaveCount(0);
      await expect(page.getByRole("radio")).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: /Mercado Pago|Contratar|Cambiar/ }),
      ).toHaveCount(0);
      expect(await seriousViolations(page)).toEqual([]);
      expect(await hasHorizontalOverflow(page)).toBe(false);

      // 2) Con Subscription sin id de Mercado Pago (la demo): «Plan Premium · sin cargo».
      const snapshot = buildFeaturesSnapshot("premium", PLAN_FEATURES.premium);
      await db.exec(
        `INSERT INTO "Subscription" ("tenantId","planId","status","featuresSnapshot","priceSnapshot","currentPeriodEnd",
         "providerSubscriptionId")
       SELECT $1, p."id", 'active', $2::jsonb, p."priceAmount", (now() AT TIME ZONE 'UTC')::date + 30, NULL
         FROM "Plan" p WHERE p."slug" = 'premium'`,
        [A.id, JSON.stringify(snapshot)],
      );
      await page.goto(`${smartpropUrl}/panel/suscripcion`);
      await expect(page.getByText("Plan Premium · sin cargo", { exact: true })).toBeVisible();
      await expect(page.getByRole("radio")).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: /Mercado Pago|Contratar|Cambiar/ }),
      ).toHaveCount(0);

      expect(await billingFingerprint(db, B.id)).toBe(bBefore);
    } finally {
      await clearComplimentary(db, A.id);
      await db.exec(`DELETE FROM "Payment" WHERE "tenantId" = $1`, [A.id]);
      await db.exec(`DELETE FROM "Subscription" WHERE "tenantId" = $1`, [A.id]);
    }
  });

  test("E2E-06 · D45 · tenant active con checkout en curso NO se ve bonificado", async ({
    page,
    smartpropUrl,
    world,
    db,
  }) => {
    const { A } = world.tenants;
    await db.execAsSuperadmin(`UPDATE "Tenant" SET "status" = 'active' WHERE "id" = $1`, [A.id]);
    await db.exec(`DELETE FROM "Payment" WHERE "tenantId" = $1`, [A.id]);
    await db.exec(`DELETE FROM "Subscription" WHERE "tenantId" = $1`, [A.id]);
    try {
      await setComplimentary(db, A.id);
      // Alta pendiente: hay un cobro de Mercado Pago iniciado (`pendingProviderSubscriptionId`) y ninguno confirmado.
      const snapshot = buildFeaturesSnapshot("premium", PLAN_FEATURES.premium);
      await db.exec(
        `INSERT INTO "Subscription" ("tenantId","planId","status","featuresSnapshot","priceSnapshot","currentPeriodEnd",
           "providerSubscriptionId","pendingProviderSubscriptionId","pendingPlanId","pendingPriceSnapshot")
         SELECT $1, p."id", 'active', $2::jsonb, p."priceAmount", (now() AT TIME ZONE 'UTC')::date + 30, NULL,
                'mp-sub-e2e-pendiente', p."id", p."priceAmount"
           FROM "Plan" p WHERE p."slug" = 'premium'`,
        [A.id, JSON.stringify(snapshot)],
      );
      await signIn(page, smartpropUrl, world, A.owner.email);
      await page.goto(`${smartpropUrl}/panel/suscripcion`);
      await expect(page.getByRole("heading", { name: "Suscripción", level: 1 })).toBeVisible();
      await expect(page.getByText(/sin cargo/i)).toHaveCount(0);
    } finally {
      await clearComplimentary(db, A.id);
      await db.exec(`DELETE FROM "Subscription" WHERE "tenantId" = $1`, [A.id]);
    }
  });

  test("E2E-06 · D45 · tenant active SIN marca y sin suscripcion NO se ve bonificado (ve el alta)", async ({
    page,
    smartpropUrl,
    world,
    db,
  }) => {
    const { A } = world.tenants;
    await clearComplimentary(db, A.id);
    await db.exec(`DELETE FROM "Payment" WHERE "tenantId" = $1`, [A.id]);
    await db.exec(`DELETE FROM "Subscription" WHERE "tenantId" = $1`, [A.id]);
    await signIn(page, smartpropUrl, world, A.owner.email);
    await page.goto(`${smartpropUrl}/panel/suscripcion`);
    await expect(page.getByText("Todavía no tenés una suscripción activa")).toBeVisible();
    await expect(page.getByText(/sin cargo/i)).toHaveCount(0);
  });

  test("E2E-06 · D45 · backoffice · el superadmin bonifica, el dueño ve «Sin cargo»; lo quita y el dueño ve el flujo normal; B no cambia", async ({
    page,
    browser,
    smartpropUrl,
    world,
    db,
  }) => {
    const { A, B } = world.tenants;
    await clearComplimentary(db, A.id);
    await db.exec(`DELETE FROM "Payment" WHERE "tenantId" = $1`, [A.id]);
    await db.exec(`DELETE FROM "Subscription" WHERE "tenantId" = $1`, [A.id]);
    const owner = await browser.newContext();
    try {
      const bBefore = await billingFingerprint(db, B.id);
      const bGlobal = await db.fingerprint(B.id);
      const ownerPage = await owner.newPage();
      await signIn(ownerPage, smartpropUrl, world, A.owner.email);
      await ownerPage.goto(`${smartpropUrl}/panel/suscripcion`);
      await expect(ownerPage.getByText("Todavía no tenés una suscripción activa")).toBeVisible();

      // 1) El superadmin bonifica con motivo y confirmacion.
      await loginBackoffice(page, smartpropUrl, world, "bonificacion");
      await openBackofficeForm(
        page,
        `${smartpropUrl}/admin/inmobiliarias/${A.id}`,
        "Bonificar suscripción",
      );
      const section = page.getByRole("region", { name: "Bonificación de la suscripción" });
      await expect(section.getByText("Esta inmobiliaria no está bonificada.")).toBeVisible();
      await section.getByLabel("Motivo").fill("Piloto E2E por acuerdo comercial");
      await section.getByRole("button", { name: "Bonificar suscripción" }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Sí, bonificar" }).click();
      await expect(section.getByText("Suscripción bonificada.")).toBeVisible();
      await expect(section.getByText("Esta inmobiliaria está bonificada.")).toBeVisible();
      await expect(section.getByText("Piloto E2E por acuerdo comercial")).toBeVisible();
      const marked = await db.one<{ reason: string | null }>(
        `SELECT "complimentaryReason" AS reason FROM "Tenant" WHERE "id" = $1`,
        [A.id],
      );
      expect(marked.reason).toBe("Piloto E2E por acuerdo comercial");

      // 2) El dueño ve «Sin cargo» y ninguna accion de cobro.
      await ownerPage.goto(`${smartpropUrl}/panel/suscripcion`);
      await expect(ownerPage.getByText("Sin cargo", { exact: true })).toBeVisible();
      await expect(ownerPage.getByText("Plan bonificado", { exact: true })).toBeVisible();
      await expect(ownerPage.getByRole("radio")).toHaveCount(0);
      await expect(
        ownerPage.getByRole("button", { name: /Mercado Pago|Contratar|Cambiar/ }),
      ).toHaveCount(0);

      // 3) El superadmin quita la marca: el dueño vuelve al flujo normal.
      await section.getByRole("button", { name: "Quitar bonificación" }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Sí, quitar" }).click();
      await expect(section.getByText("Bonificación quitada.")).toBeVisible();
      await expect(section.getByText("Esta inmobiliaria no está bonificada.")).toBeVisible();
      await ownerPage.goto(`${smartpropUrl}/panel/suscripcion`);
      await expect(ownerPage.getByText("Todavía no tenés una suscripción activa")).toBeVisible();
      await expect(ownerPage.getByText(/sin cargo/i)).toHaveCount(0);

      expect(await billingFingerprint(db, B.id)).toBe(bBefore);
      expect(await db.fingerprint(B.id)).toBe(bGlobal);
    } finally {
      await owner.close();
      await clearComplimentary(db, A.id);
    }
  });

  test("E2E-06 · API · POST /billing/checkout rechaza un precio o un tenantId en el cuerpo, y un plan que no se vende (Pro, 422 PLAN_NOT_SELLABLE)", async ({
    api,
    world,
    db,
  }) => {
    const { A, B } = world.tenants;
    const owner = await loginAs(api, world, A.owner);
    const bBefore = await billingFingerprint(db, B.id);
    for (const data of [
      { planSlug: "base", priceAmount: 1 },
      { planSlug: "base", tenantId: B.id },
    ]) {
      const result = await api.post("/api/v1/billing/checkout", { token: owner, data });
      expectFail(result, 422, "VALIDATION_ERROR");
    }
    expectFail(
      await api.post("/api/v1/billing/checkout", { token: owner, data: { planSlug: "pro" } }),
      422,
      "PLAN_NOT_SELLABLE",
    );
    expect(await billingFingerprint(db, B.id)).toBe(bBefore);
  });

  test("E2E-06 · D10 · el agente ve solo el estado en el panel y la API le responde 403 en /billing/*", async ({
    page,
    smartpropUrl,
    world,
    api,
  }) => {
    const { A } = world.tenants;
    if (A.agent === null) throw new Error("El tenant A del mundo E2E deberia tener un agente");
    const token = await loginAs(api, world, A.agent);
    for (const path of ["subscription", "payments", "plans"]) {
      expectFail(await api.get(`/api/v1/billing/${path}`, { token }), 403);
    }
    expectFail(
      await api.post("/api/v1/billing/checkout", { token, data: { planSlug: "base" } }),
      403,
    );

    await signIn(page, smartpropUrl, world, A.agent.email);
    await page.goto(`${smartpropUrl}/panel/suscripcion`);
    await expect(page.getByText(/Solo el dueño y los administradores/)).toBeVisible();
    await expect(page.getByRole("button", { name: /Mercado Pago|Cambiar de plan/ })).toHaveCount(0);
    await expect(page.getByRole("table")).toHaveCount(0);
  });

  test("E2E-06 · L11 · plan al dia · plan, proximo cobro e historial de pagos con sus estados; axe y movil", async ({
    page,
    smartpropUrl,
    world,
    db,
  }) => {
    const { A } = world.tenants;
    await seedSubscription(db, A, { plan: "premium", status: "active", periodEndOffsetDays: 20 });
    await signIn(page, smartpropUrl, world, A.owner.email);
    await page.goto(`${smartpropUrl}/panel/suscripcion`);

    await expect(page.getByRole("heading", { name: "Suscripción", level: 1 })).toBeVisible();
    const plan = page.getByRole("region", { name: "Tu plan" });
    await expect(plan.getByText("Premium")).toBeVisible();
    await expect(plan.getByText("Al día")).toBeVisible();
    await expect(plan.getByText(/\$ [\d.]+/).first()).toBeVisible();
    const table = page.getByRole("table", { name: "Pagos de la suscripción" });
    await expect(table.getByText("Aprobado")).toBeVisible();
    await expect(table.getByText("Rechazado")).toBeVisible();
    // Pro y Full (D5), solo en la seccion de planes: el menu tambien dice "Próximamente" en "Usuarios".
    await expect(
      page.getByRole("region", { name: "Planes" }).getByText("Próximamente"),
    ).toHaveCount(2);
    await expect(page.locator("main").getByRole("alert")).toHaveCount(0);
    expect(await seriousViolations(page)).toEqual([]);

    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`${smartpropUrl}/panel/suscripcion`);
    await expect(page.getByRole("region", { name: "Tu plan" })).toBeVisible();
    expect(await hasHorizontalOverflow(page)).toBe(false);
  });

  test("E2E-06 · L11 · pago vencido (gracia) · banner con la fecha limite en el shell y en P1; el panel sigue abierto", async ({
    page,
    smartpropUrl,
    world,
    db,
  }) => {
    const { pastDue } = world.tenants;
    await seedSubscription(db, pastDue, {
      plan: "premium",
      status: "past_due",
      periodEndOffsetDays: -3,
    });
    await signIn(page, smartpropUrl, world, pastDue.owner.email);

    // P1 y cualquier otra pantalla: el aviso del prototipo con la fecha limite (dia 7 desde el vencimiento).
    for (const path of ["/panel", "/panel/leads"]) {
      await page.goto(`${smartpropUrl}${path}`);
      const banner = page
        .getByRole("alert")
        .filter({ hasText: "No pudimos cobrar tu suscripción" });
      await expect(banner).toContainText(
        /Regularizá antes del \d{2}\/\d{2} para evitar el bloqueo del panel/,
      );
      await expect(banner.getByRole("link", { name: "Ver mi suscripción" })).toBeVisible();
    }
    await page.getByRole("link", { name: "Ver mi suscripción" }).click();
    await expect(page).toHaveURL(`${smartpropUrl}/panel/suscripcion`);
    await expect(page.getByRole("button", { name: "Pagar con Mercado Pago" })).toBeVisible();
    await expect(page.getByText(/Vencido hace \d+ días?/)).toBeVisible();
    // El resto del menu sigue disponible.
    await expect(page.getByRole("link", { name: "Leads" })).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
  });

  test("E2E-06 · L11 · panel bloqueado (dia 7) · solo la pantalla de pago; el resto del panel y de la API responde bloqueado", async ({
    page,
    smartpropUrl,
    world,
    db,
    api,
  }) => {
    const { blocked } = world.tenants;
    await seedSubscription(db, blocked, {
      plan: "premium",
      status: "past_due",
      periodEndOffsetDays: -8,
    });
    await signIn(page, smartpropUrl, world, blocked.owner.email);

    // Cualquier ruta del panel que no sea la de pago muestra la pantalla de pago bloqueado, con un solo camino.
    await expect(page.getByRole("heading", { name: "Tu suscripción está vencida" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Inicio" })).toHaveCount(0);
    await page.goto(`${smartpropUrl}/panel/leads`);
    await expect(page.getByRole("heading", { name: "Tu suscripción está vencida" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Leads", level: 1 })).toHaveCount(0);

    await page.getByRole("link", { name: "Ir a la pantalla de pago" }).click();
    await expect(page).toHaveURL(`${smartpropUrl}/panel/suscripcion`);
    await expect(
      page.getByRole("heading", { name: "Tu suscripción está vencida", level: 1 }),
    ).toBeVisible();
    await expect(
      page.getByText(
        /Tu sitio sigue online y las consultas te siguen llegando por email hasta el \d{2}\/\d{2}/,
      ),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Pagar con Mercado Pago" })).toBeVisible();
    await expect(page.getByRole("table", { name: "Pagos de la suscripción" })).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);

    // La API decide: todo lo que no es facturacion responde 403 SUBSCRIPTION_BLOCKED; /billing/* sigue abierta.
    const token = await loginAs(api, world, blocked.owner);
    expectFail(await api.get("/api/v1/users", { token }), 403, "SUBSCRIPTION_BLOCKED");
    const own = await api.get("/api/v1/billing/subscription", { token });
    expect(own.status).toBe(200);
    expect((envelope(own).data as { tenantStatus: string }).tenantStatus).toBe("blocked");

    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`${smartpropUrl}/panel/suscripcion`);
    expect(await hasHorizontalOverflow(page)).toBe(false);
  });

  test("E2E-06 · L11 · sitio suspendido (dia 15) y baja (dia 30) · mismos limites con su texto y sin cambio de plan en la baja", async ({
    page,
    smartpropUrl,
    world,
    db,
  }) => {
    const { siteSuspended, canceled } = world.tenants;
    await seedSubscription(db, siteSuspended, {
      plan: "base",
      status: "past_due",
      periodEndOffsetDays: -16,
    });
    await signIn(page, smartpropUrl, world, siteSuspended.owner.email);
    await page.goto(`${smartpropUrl}/panel/suscripcion`);
    await expect(
      page.getByRole("heading", { name: "Tu sitio está suspendido por falta de pago", level: 1 }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Pagar con Mercado Pago" })).toBeVisible();

    await page.context().clearCookies();
    await seedSubscription(db, canceled, {
      plan: "base",
      status: "canceled",
      periodEndOffsetDays: -31,
    });
    await signIn(page, smartpropUrl, world, canceled.owner.email);
    await page.goto(`${smartpropUrl}/panel/suscripcion`);
    await expect(
      page.getByRole("heading", { name: "Tu suscripción fue dada de baja", level: 1 }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Pagar con Mercado Pago" })).toHaveCount(0);
    await expect(page.getByRole("radio")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Escribinos" }).first()).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
  });
});
