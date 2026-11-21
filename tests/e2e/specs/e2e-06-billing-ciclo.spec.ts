import { ExportResponseSchema, BillingSubscriptionResponseSchema } from "@smartprop/shared";
import request from "supertest";
import { expect, test } from "@playwright/test";
import { FakeEmailSender } from "../../../apps/api/src/integrations/email/index.js";
import { signMercadoPagoWebhook } from "../../../apps/api/src/integrations/mercadopago/index.js";
import { createOutboxRunner, HandlerRegistry } from "../../../apps/api/src/shared/outbox/index.js";
import { registerEmailHandlers } from "../../../apps/api/src/worker/handlers/index.js";
import { runBillingLifecycle } from "../../../apps/api/src/worker/jobs/billing-lifecycle.js";
import { readZip } from "../../../apps/api/test-utils/zip.js";
import {
  diffSnapshots,
  snapshotTenant,
  startIsolationWorld,
  type IsolationWorld,
} from "../../../apps/api/test-utils/isolation-world.js";

/**
 * E2E-06 · planes y cobro de PUNTA A PUNTA, a nivel API + worker con FAKES (QA M8): la historia completa de UNA inmobiliaria
 * (A) con la API real armada como en produccion (HTTP, RLS, roles de base de datos, 2FA del superadmin), Mercado Pago FALSO
 * (el codigo siempre CONSULTA el pago antes de cambiar nada), el cron `billing-lifecycle` y el outbox del worker con el RELOJ
 * INYECTADO (nada de esperas) y el almacen de exportaciones falso. B es el espectador: su foto completa no cambia en TODA la
 * historia.
 *
 *   Premium al dia → cambio a Base (pendiente hasta el 1.er pago; rige al confirmarse: features regrabadas) → mora (dia 0:
 *   past_due con aviso) → gracia por tiempo (dia 6 sigue; dia 7 bloquea) → regularizacion con OTRO plan (D24.6: Premium,
 *   superior) → nueva mora → site_suspended (dia 15) → canceled (dia 30) → exportacion D25 (2FA en cada descarga, 3 por
 *   pedido, un pedido activo) → purged a los 180 dias (Clock) → ya no se exporta.
 *
 * Corre en el proceso de Playwright con su propio Postgres (Testcontainers) y NO usa los servidores del E2E: el Mercado Pago
 * del E2E es el falso en memoria de la API (no se puede manejar desde afuera), asi que la historia vive donde se lo puede
 * sembrar, igual que la integracion. Lo que agrega sobre `billing-*.int` es la HISTORIA ENCADENADA con un espectador.
 */
test.describe.configure({ mode: "serial", timeout: 300_000 });

let world: IsolationWorld;
const sender = new FakeEmailSender();
let bBefore: Awaited<ReturnType<typeof snapshotTenant>>;

const A = () => world.seed.a.id;
const B = () => world.seed.b.id;
const auth = (role: "owner" | "admin" | "agent" = "owner", tenant: "a" | "b" = "a") => ({
  Authorization: `Bearer ${world.panelToken(tenant, role)}`,
});
const admin = () => ({ Authorization: `Bearer ${world.superadminToken()}` });
const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> =>
  (await world.migrator.query(sql, params)).rows as T[];
const at = (day: string): void => world.clock.set(`${day}T12:00:00Z`);
const state = async () => {
  const [row] = await q<{ tenant: string; subscription: string; plan: string; end: string }>(
    `SELECT t."status" AS tenant, s."status" AS subscription, p."slug" AS plan, s."currentPeriodEnd"::text AS "end"
       FROM "Tenant" t JOIN "Subscription" s ON s."tenantId" = t."id" JOIN "Plan" p ON p."id" = s."planId"
      WHERE t."id" = $1`,
    [A()],
  );
  return row!;
};
const features = async (): Promise<string[]> =>
  (
    await q<{ f: { features: string[] } }>(
      `SELECT "featuresSnapshot" AS f FROM "Subscription" WHERE "tenantId" = $1`,
      [A()],
    )
  )[0]!.f.features;
const notices = async (): Promise<string[]> =>
  (
    await q<{ template: string }>(
      `SELECT "payload"->>'template' AS template FROM "OutboxJob"
        WHERE "tenantId" = $1 AND "type" = 'email' AND "idempotencyKey" LIKE '%:billing:%'
        ORDER BY "createdAt", "id"`,
      [A()],
    )
  ).map((row) => row.template);

const cron = () =>
  runBillingLifecycle({ sequelize: world.sequelize, storage: world.exportStorage }, world.clock, {
    tenantIds: [A()],
  });
const runOutbox = () => {
  const registry = new HandlerRegistry();
  registerEmailHandlers(registry, {
    sequelize: world.sequelize,
    sender,
    logger: { info() {}, warn() {} },
    maxAttempts: 3,
    fallbackFromAddress: "avisos@smartprop.example.com",
    confirmationPerTenantPerHour: 60,
    adminAlertRecipients: ["alertas@smartprop.example.com"],
    appBaseUrl: "https://app.example.com",
    exportStorage: world.exportStorage,
  });
  return createOutboxRunner({
    sequelize: world.sequelize,
    registry,
    logger: { info() {}, warn() {}, error() {} },
    jitter: () => 0,
    config: { maxAttempts: 3, backoffBaseMs: 1_000, backoffMaxMs: 60_000 },
  }).runOnce(world.clock, { tenantIds: [A()] });
};

let paymentCounter = 0;
/** El webhook firmado de Mercado Pago de un pago que el proveedor FALSO "tiene": la API lo CONSULTA antes de aplicarlo. */
async function approvedPayment(
  preapprovalId: string,
  amount: number,
  nextPaymentDay: string,
  redeliverId?: string,
): Promise<{ status: number; outcome: string | undefined; id: string }> {
  const [sub] = await q<{ id: string }>(`SELECT "id" FROM "Subscription" WHERE "tenantId" = $1`, [
    A(),
  ]);
  const provider = world.billing.provider;
  const preapproval = provider.subscription(preapprovalId)!;
  provider.setSubscription({ ...preapproval, status: "authorized", nextPaymentDay });
  if (redeliverId === undefined) paymentCounter += 1;
  const id = redeliverId ?? `mp-e2e06-${String(paymentCounter)}`;
  const now = world.clock.now().toISOString();
  if (redeliverId === undefined)
    provider.setPayment({
      providerPaymentId: id,
      status: "approved",
      amount,
      currency: "ARS",
      externalReference: `sub:${sub!.id}`,
      providerSubscriptionId: preapprovalId,
      createdAt: now,
      approvedAt: now,
    });
  const ts = String(Math.floor(world.clock.now().getTime() / 1000));
  const response = await request(world.app)
    .post(`/api/v1/webhooks/mercadopago?data.id=${id}`)
    .set(
      "x-signature",
      signMercadoPagoWebhook({
        secret: world.billing.webhookSecret,
        dataId: id,
        requestId: "req-e2e06",
        ts,
      }),
    )
    .set("x-request-id", "req-e2e06")
    .send({ type: "payment", action: "payment.updated", live_mode: false, data: { id } });
  return {
    status: response.status,
    outcome: (response.body as { data?: { outcome?: string } }).data?.outcome,
    id,
  };
}

const planPrice = async (slug: string): Promise<number> =>
  Number(
    (
      await q<{ priceAmount: string }>(`SELECT "priceAmount" FROM "Plan" WHERE "slug" = $1`, [slug])
    )[0]!.priceAmount,
  );

test.beforeAll(async () => {
  world = await startIsolationWorld();
  await q(`UPDATE "Subscription" SET "currentPeriodEnd" = '2026-11-20'`);
  // El reloj de la historia avanza meses: las sesiones sembradas (30 dias reales) no pueden vencer por eso, o todo daria 401.
  await q(`UPDATE "RefreshToken" SET "expiresAt" = '2100-01-01'`);
  at("2026-11-11");
  bBefore = await snapshotTenant(world.migrator, B());
});
test.afterAll(async () => {
  await world?.stop();
});

test("L11 · punto de partida: A es Premium y esta al dia; los planes vendibles son Base y Premium (Pro y Full «Proximamente» no se contratan)", async () => {
  const res = await request(world.app).get("/api/v1/billing/subscription").set(auth());
  expect(res.status).toBe(200);
  const dto = BillingSubscriptionResponseSchema.parse(res.body).data!;
  expect(dto).toMatchObject({
    status: "active",
    tenantStatus: "active",
    currentPeriodEnd: "2026-11-20",
  });
  expect(dto.plan.slug).toBe("premium");
  expect(dto.access).toEqual({ panel: "full", site: "online", blockReason: null });
  expect(dto.availablePlans.map((plan) => plan.slug)).toEqual(["base"]);
  expect((await state()).tenant).toBe("active");
  expect(await features()).toContain("metrics.segmented");
  // El panel funciona (feature del plan Premium) y los precios son enteros en ARS.
  expect(Number.isInteger(dto.price.amount)).toBe(true);
  expect(dto.price.currency).toBe("ARS");
  for (const slug of ["pro", "full"]) {
    const res = await request(world.app)
      .post("/api/v1/billing/checkout")
      .set(auth())
      .send({ planSlug: slug });
    expect(res.status, slug).toBe(422);
  }
  // Con la suscripcion al dia, «cambiar» al plan actual es un conflicto (409).
  expect(
    (
      await request(world.app)
        .post("/api/v1/billing/checkout")
        .set(auth())
        .send({ planSlug: "premium" })
    ).status,
  ).toBe(409);
  // Solo dueño y admin ven la pantalla de pago (D10): el agente no.
  expect(
    (await request(world.app).get("/api/v1/billing/subscription").set(auth("agent"))).status,
  ).toBe(403);
});

test("alta de cobro: el cambio a Base queda PENDIENTE (el precio lo fija el servidor, un `price` del cuerpo es 422) y rige recien con el primer pago aprobado, consultado a Mercado Pago", async () => {
  const base = await planPrice("base");
  const checkout = (body: object) =>
    request(world.app).post("/api/v1/billing/checkout").set(auth()).send(body);
  expect((await checkout({ planSlug: "base", price: 1 })).status).toBe(422);
  const res = await checkout({ planSlug: "base" });
  expect(res.status).toBe(201);
  expect(res.body.data.provider).toBe("mercadopago");
  expect(world.billing.provider.created.at(-1)).toMatchObject({ amount: base, currency: "ARS" });
  // Hasta el primer pago el plan y las features NO cambian.
  expect((await state()).plan).toBe("premium");
  expect(await features()).toContain("metrics.segmented");

  const calls = world.billing.provider.calls.length;
  const applied = await approvedPayment("fake-preapproval-1", base, "2026-11-21");
  expect(applied).toMatchObject({ status: 200, outcome: "applied" });
  expect(world.billing.provider.calls.length, "el webhook CONSULTO a Mercado Pago").toBeGreaterThan(
    calls,
  );
  expect(await state()).toMatchObject({
    plan: "base",
    tenant: "active",
    subscription: "active",
    end: "2026-11-20",
  });
  expect(await features(), "features regrabadas al plan nuevo").not.toContain("metrics.segmented");
  // Reentregar el mismo webhook no vuelve a aplicar (idempotencia).
  expect(
    (await approvedPayment("fake-preapproval-1", base, "2026-11-21", applied.id)).outcome,
  ).not.toBe("applied");
  const paid = await q<{ n: string }>(
    `SELECT count(*)::text AS n FROM "Payment" WHERE "tenantId" = $1 AND "status" = 'approved'`,
    [A()],
  );
  expect(Number(paid[0]!.n)).toBeGreaterThanOrEqual(1);
  // Un pago RECHAZADO se registra pero no cambia nada (SEC-03).
  const before = await state();
  const provider = world.billing.provider;
  const [sub] = await q<{ id: string }>(`SELECT "id" FROM "Subscription" WHERE "tenantId" = $1`, [
    A(),
  ]);
  provider.setPayment({
    providerPaymentId: "mp-e2e06-rejected",
    status: "rejected",
    amount: base,
    currency: "ARS",
    externalReference: `sub:${sub!.id}`,
    providerSubscriptionId: "fake-preapproval-1",
    createdAt: world.clock.now().toISOString(),
    approvedAt: null,
  });
  const ts = String(Math.floor(world.clock.now().getTime() / 1000));
  const rejected = await request(world.app)
    .post("/api/v1/webhooks/mercadopago?data.id=mp-e2e06-rejected")
    .set(
      "x-signature",
      signMercadoPagoWebhook({
        secret: world.billing.webhookSecret,
        dataId: "mp-e2e06-rejected",
        requestId: "req-e2e06-r",
        ts,
      }),
    )
    .set("x-request-id", "req-e2e06-r")
    .send({
      type: "payment",
      action: "payment.updated",
      live_mode: false,
      data: { id: "mp-e2e06-rejected" },
    });
  expect(rejected.status).toBe(200);
  expect(await state()).toEqual(before);
});

test("mora y gracia POR TIEMPO (reloj inyectado): dia 0 past_due con aviso, dia 6 sigue con el panel, dia 7 bloquea; correr el cron dos veces no cambia nada", async () => {
  at("2026-11-20");
  await cron();
  expect((await state()).tenant, "el ultimo dia pagado no vence").toBe("active");
  at("2026-11-21");
  await cron();
  expect(await state()).toMatchObject({ tenant: "past_due", subscription: "past_due" });
  const overdue = BillingSubscriptionResponseSchema.parse(
    (await request(world.app).get("/api/v1/billing/subscription").set(auth())).body,
  ).data!;
  expect(overdue.overdue).not.toBeNull();
  expect(overdue.access.panel, "con past_due el panel sigue, con aviso").toBe("full");
  expect((await request(world.app).get("/api/v1/leads").set(auth())).status).toBe(200);

  at("2026-11-27");
  await cron();
  expect((await state()).tenant, "dia 6: todavia dentro de la gracia").toBe("past_due");
  at("2026-11-28");
  await cron();
  await cron();
  expect(await state()).toMatchObject({ tenant: "blocked", subscription: "past_due" });
  // Bloqueado: el panel responde SUBSCRIPTION_BLOCKED, salvo la pantalla de pago (para poder regularizar).
  const blocked = await request(world.app).get("/api/v1/leads").set(auth());
  expect(blocked.status).toBe(403);
  expect(blocked.body.code).toBe("SUBSCRIPTION_BLOCKED");
  expect((await request(world.app).get("/api/v1/billing/subscription").set(auth())).status).toBe(
    200,
  );
  // Un aviso por paso (past_due y blocked), una sola vez aunque el cron corra en bucle, y sin datos personales en el outbox.
  const sent = await notices();
  expect(sent).toHaveLength(2);
  expect(new Set(sent).size).toBe(2);
  const payloads = JSON.stringify(
    await q(
      `SELECT "payload" FROM "OutboxJob" WHERE "tenantId" = $1 AND "type" = 'email' AND "idempotencyKey" LIKE '%:billing:%'`,
      [A()],
    ),
  );
  expect(payloads).not.toMatch(/@|example\.com/);
});

test("D24.6 · regularizar bloqueada con OTRO plan (Premium, superior): el precio es el del servidor y, al aprobarse el pago, vuelve a active con las features de Premium y UN aviso de reactivacion", async () => {
  const premium = await planPrice("premium");
  const checkout = await request(world.app)
    .post("/api/v1/billing/checkout")
    .set(auth())
    .send({ planSlug: "premium" });
  expect(checkout.status).toBe(201);
  expect(world.billing.provider.created.at(-1)).toMatchObject({ amount: premium, currency: "ARS" });
  expect((await state()).tenant, "hasta pagar sigue bloqueada").toBe("blocked");
  const applied = await approvedPayment("fake-preapproval-2", premium, "2026-12-28");
  expect(applied).toMatchObject({ status: 200, outcome: "applied" });
  expect(await state()).toMatchObject({
    plan: "premium",
    tenant: "active",
    subscription: "active",
    end: "2026-12-27",
  });
  expect(await features()).toContain("metrics.segmented");
  expect((await request(world.app).get("/api/v1/leads").set(auth())).status).toBe(200);
  expect(
    (await approvedPayment("fake-preapproval-2", premium, "2026-12-28", applied.id)).outcome,
  ).not.toBe("applied");
  expect((await notices()).filter((t) => t === "subscription_reactivated")).toHaveLength(1);
  // Y para cualquier OTRO plan tambien (D24.6): una segunda mora y regularizacion con el plan inferior se cubre en
  // `billing-panel.int` (matriz estado x plan); aqui se prueba la historia con el superior.
});

test("el ciclo completo de impago otra vez, con el reloj: dia 0 past_due, dia 7 blocked, dia 15 site_suspended, dia 30 canceled; el cron en bucle no duplica", async () => {
  const days: Array<[string, string]> = [
    ["2026-12-27", "active"],
    ["2026-12-28", "past_due"],
    ["2027-01-03", "past_due"],
    ["2027-01-04", "blocked"],
    ["2027-01-11", "blocked"],
    ["2027-01-12", "site_suspended"],
    ["2027-01-26", "site_suspended"],
    ["2027-01-27", "canceled"],
  ];
  for (const [day, expected] of days) {
    at(day);
    await cron();
    await cron();
    expect((await state()).tenant, day).toBe(expected);
  }
  // Cancelada: el panel no sirve y regularizar ya no es posible (se recontrata con `onboard`, no desde el panel).
  const closed = await request(world.app).get("/api/v1/leads").set(auth());
  expect(closed.status).toBe(403);
  expect(closed.body.code).toBe("SUBSCRIPTION_BLOCKED");
  const retry = await request(world.app)
    .post("/api/v1/billing/checkout")
    .set(auth())
    .send({ planSlug: "premium" });
  expect(retry.status).toBe(409);
});

test("D25 · exportacion a pedido de la cuenta cancelada: solo el superadmin con 2FA, 2FA en CADA descarga, 3 descargas por pedido, un pedido activo; el ZIP es solo de A", async () => {
  const post = (body: object = {}) =>
    request(world.app).post(`/api/v1/admin/tenants/${A()}/export`).set(admin()).send(body);
  const download = (exportId: string, code: string) =>
    request(world.app)
      .post(`/api/v1/admin/tenants/${A()}/exports/${exportId}/download`)
      .set(admin())
      .send({ code });
  const nextStep = (): void => world.clock.advance(30_000);

  // Ni el dueño ni el admin de la cuenta pueden pedirla por su cuenta (solo el superadmin).
  for (const role of ["owner", "admin", "agent"] as const)
    expect([401, 403], role).toContain(
      (
        await request(world.app)
          .post(`/api/v1/admin/tenants/${A()}/export`)
          .set(auth(role))
          .send({})
      ).status,
    );

  const requested = await post();
  expect(requested.status).toBe(202);
  const exportId = ExportResponseSchema.parse(requested.body).data!.id;
  expect((await post()).status, "un pedido activo por tenant").toBe(409);
  expect(
    (await download(exportId, world.superadminTotp())).status,
    "antes de estar lista no hay descarga",
  ).toBe(409);
  await runOutbox();
  const ready = ExportResponseSchema.parse(
    (await request(world.app).get(`/api/v1/admin/tenants/${A()}/exports/${exportId}`).set(admin()))
      .body,
  ).data!;
  expect(ready.status).toBe("ready");

  // 2FA: sin codigo, incorrecto o reusado no hay descarga.
  expect(
    (
      await request(world.app)
        .post(`/api/v1/admin/tenants/${A()}/exports/${exportId}/download`)
        .set(admin())
        .send({})
    ).status,
  ).toBe(422);
  const wrong = world.superadminTotp() === "000000" ? "000001" : "000000";
  expect((await download(exportId, wrong)).status).toBe(403);
  const code = world.superadminTotp();
  const first = await download(exportId, code);
  expect(first.status).toBe(200);
  expect(first.body.data.url.startsWith("https://")).toBe(true);
  expect((await download(exportId, code)).status, "un codigo usado no sirve otra vez").toBe(403);
  nextStep();
  expect((await download(exportId, world.superadminTotp())).status).toBe(200);
  nextStep();
  expect((await download(exportId, world.superadminTotp())).status).toBe(200);
  nextStep();
  expect((await download(exportId, world.superadminTotp())).status, "la cuarta descarga").toBe(409);
  const count = await q<{ downloadCount: number }>(
    `SELECT "downloadCount" FROM "DataExport" WHERE "id" = $1`,
    [exportId],
  );
  expect(count[0]!.downloadCount).toBe(3);
  // El ZIP trae filas de A y NADA de B; la auditoria lleva el tenant exportado (id) y no el codigo.
  const audit = JSON.stringify(
    await q(`SELECT "action","after" FROM "AuditLog" WHERE "entity" = 'DataExport'`),
  );
  expect(audit).toContain(A());
  expect(audit).not.toContain(code);
  const zip = readZip(
    world.exportStorage.files.get(`smartprop/${A()}/exports/${exportId}.zip`)!.body,
  );
  const all = Object.values(zip)
    .map((buffer) => buffer.toString("utf8"))
    .join("\n");
  expect(zip["leads.csv"]!.toString("utf8")).toContain(world.seed.a.contactEmail);
  for (const forbidden of [
    world.seed.b.contactEmail,
    world.seed.b.contactName,
    world.seed.b.postTitle,
    world.seed.b.id,
  ])
    expect(all).not.toContain(forbidden);
});

test("a los 180 dias del dia 0 la cuenta pasa a purged (Clock inyectado, sin aviso), ya no se exporta ni se opera y B no cambio en TODA la historia", async () => {
  at("2027-06-25");
  await cron();
  expect((await state()).tenant, "dia 179").toBe("canceled");
  at("2027-06-26");
  await cron();
  await cron();
  expect((await state()).tenant, "dia 180 desde el dia 0 (28/12)").toBe("purged");
  expect(
    (await request(world.app).post(`/api/v1/admin/tenants/${A()}/export`).set(admin()).send({}))
      .status,
    "una cuenta purgada no se exporta",
  ).toBe(409);
  expect((await request(world.app).get("/api/v1/leads").set(auth())).status).toBeGreaterThanOrEqual(
    401,
  );
  // Aislamiento: B (otra inmobiliaria, Base) no cambio en NINGUNA de las tablas durante toda la historia de A, y el token de
  // A no abre nada de B.
  expect(diffSnapshots(bBefore, await snapshotTenant(world.migrator, B()))).toEqual([]);
  const bSub = await request(world.app).get("/api/v1/billing/subscription").set(auth("owner", "b"));
  expect(bSub.status).toBe(200);
  expect(BillingSubscriptionResponseSchema.parse(bSub.body).data!.plan.slug).toBe("base");
  expect(JSON.stringify(bSub.body)).not.toContain(A());
});
