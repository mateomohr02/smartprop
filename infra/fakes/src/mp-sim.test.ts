import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { MercadoPagoSimulator } from "./mp-sim.js";
import { TEST_KEYS } from "./services.js";
import { verifyMercadoPagoSignature } from "./signing.js";
import { FakeState } from "./state.js";

/** Los fakes solo exigen que haya un token; el valor no importa. */
const authed = (req: request.Test): request.Test => req.auth("placeholder", { type: "bearer" });
const CHG = "chg:11111111-2222-4333-8444-555555555555";
const SUB = "sub:aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

interface Received {
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: { type: string; action: string; data: { id: string } };
}

let receiver: Server;
let hookUrl: string;
let received: Received[] = [];
let state: FakeState;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  receiver = createServer((req, res) => {
    let text = "";
    req.on("data", (chunk: Buffer) => (text += chunk.toString()));
    req.on("end", () => {
      received.push({
        url: req.url ?? "",
        headers: req.headers,
        body: JSON.parse(text) as Received["body"],
      });
      res.writeHead(200).end("ok");
    });
  });
  await new Promise<void>((resolve) => receiver.listen(0, "127.0.0.1", resolve));
  hookUrl = `http://127.0.0.1:${String((receiver.address() as AddressInfo).port)}/api/v1/webhooks/mercadopago`;
});
afterAll(async () => {
  await new Promise<void>((resolve) => receiver.close(() => resolve()));
});
beforeEach(() => {
  received = [];
  state = new FakeState();
  app = createApp(state);
});

const preferenceBody = (over: Record<string, unknown> = {}) => ({
  items: [{ title: "Configuracion", quantity: 1, unit_price: 1500.5, currency_id: "ARS" }],
  external_reference: CHG,
  back_urls: { success: "https://panel.example.com/ok" },
  notification_url: hookUrl,
  expires: true,
  expiration_date_to: new Date(Date.now() + 3_600_000).toISOString(),
  ...over,
});
const createPreference = async (over: Record<string, unknown> = {}) =>
  (
    await request(app)
      .post("/mercadopago/checkout/preferences")
      .use(authed)
      .send(preferenceBody(over))
  ).body as { id: string; init_point: string; sandbox_init_point: string };
const preapprovalBody = (over: Record<string, unknown> = {}) => ({
  reason: "SmartProp Premium",
  payer_email: "owner@example.com",
  external_reference: SUB,
  notification_url: hookUrl,
  auto_recurring: {
    frequency: 3,
    frequency_type: "months",
    transaction_amount: 4500,
    currency_id: "ARS",
  },
  ...over,
});
const createPreapproval = async (over: Record<string, unknown> = {}) =>
  (await request(app).post("/mercadopago/preapproval").use(authed).send(preapprovalBody(over)))
    .body as { id: string };
const control = (path: string) => request(app).post(`/__control/mercadopago${path}`);
const getMp = (path: string) => request(app).get(`/mercadopago${path}`).use(authed);

describe("Checkout Pro: preferencias", () => {
  it("crea una preferencia con init_point de Mercado Pago (https, host oficial) y la consulta", async () => {
    const res = await request(app)
      .post("/mercadopago/checkout/preferences")
      .use(authed)
      .send(preferenceBody());
    expect(res.status).toBe(201);
    const url = new URL(res.body.init_point as string);
    expect(url.protocol).toBe("https:");
    expect(url.hostname).toBe("www.mercadopago.com.ar");
    expect(url.searchParams.get("pref_id")).toBe(res.body.id);
    // El link de pruebas existe pero la API real NO debe usarlo: otro host.
    expect(new URL(res.body.sandbox_init_point as string).hostname).toBe(
      "sandbox.mercadopago.com.ar",
    );
    expect(res.body).toMatchObject({ external_reference: CHG, notification_url: hookUrl });

    const got = await getMp(`/checkout/preferences/${res.body.id}`);
    expect(got.body.id).toBe(res.body.id);
    expect((await getMp("/checkout/preferences/nope")).status).toBe(404);
  });

  it("exige token, items con precio y external_reference", async () => {
    expect(
      (await request(app).post("/mercadopago/checkout/preferences").send(preferenceBody())).status,
    ).toBe(401);
    for (const over of [
      { items: [] },
      { items: [{ unit_price: 0 }] },
      { external_reference: "" },
    ]) {
      const res = await request(app)
        .post("/mercadopago/checkout/preferences")
        .use(authed)
        .send(preferenceBody(over));
      expect(res.status).toBe(400);
    }
  });

  it("vence el link con PUT y un pago sobre una preferencia vencida es 409", async () => {
    const pref = await createPreference();
    const put = await request(app)
      .put(`/mercadopago/checkout/preferences/${pref.id}`)
      .use(authed)
      .send({ expires: true, expiration_date_to: new Date(Date.now() - 1000).toISOString() });
    expect(put.status).toBe(200);
    const pay = await control(`/preferences/${pref.id}/pay`).send({});
    expect(pay.status).toBe(409);
    expect(pay.body.error).toBe("preference_expired");
    expect(state.mp.payments.size).toBe(0);
    expect(
      (await request(app).put("/mercadopago/checkout/preferences/nope").use(authed).send({}))
        .status,
    ).toBe(404);
  });
});

describe("pagos de una preferencia y aprobacion demorada", () => {
  it("pago aprobado: external_reference chg:, monto decimal y webhook firmado con data.id y type", async () => {
    const pref = await createPreference();
    const res = await control(`/preferences/${pref.id}/pay`).send({ outcome: "approved" });
    expect(res.status).toBe(201);
    expect(res.body.payment).toMatchObject({
      status: "approved",
      external_reference: CHG,
      transaction_amount: 1500.5,
      currency_id: "ARS",
      payment_type_id: "credit_card",
      preference_id: pref.id,
    });
    expect(res.body.payment.date_approved).toEqual(expect.any(String));
    expect(res.body.webhooks).toHaveLength(1);
    expect(res.body.webhooks[0]).toMatchObject({ type: "payment", skipped: false, status: 200 });

    expect(received).toHaveLength(1);
    const hook = received[0]!;
    const url = new URL(hook.url, "http://x");
    expect(url.searchParams.get("data.id")).toBe(res.body.payment.id);
    expect(url.searchParams.get("type")).toBe("payment");
    expect(hook.body).toMatchObject({ type: "payment", action: "payment.created" });
    expect(
      verifyMercadoPagoSignature(
        TEST_KEYS.mercadopagoWebhookSecret,
        String(hook.headers["x-signature"]),
        res.body.payment.id as string,
        String(hook.headers["x-request-id"]),
      ),
    ).toBe(true);

    const got = await getMp(`/v1/payments/${res.body.payment.id}`);
    expect(got.body.status).toBe("approved");
  });

  it("pendiente por medio offline (ticket) y despues acreditado: un webhook por cada cambio", async () => {
    const pref = await createPreference();
    const pay = await control(`/preferences/${pref.id}/pay`).send({ outcome: "pending" });
    const id = pay.body.payment.id as string;
    expect(pay.body.payment).toMatchObject({
      status: "pending",
      payment_type_id: "ticket",
      payment_method_id: "rapipago",
      status_detail: "pending_waiting_payment",
      date_approved: null,
    });

    const accredit = await control(`/payments/${id}/accredit`).send({});
    expect(accredit.status).toBe(200);
    expect(accredit.body.payment).toMatchObject({
      status: "approved",
      status_detail: "accredited",
    });
    expect(accredit.body.payment.date_approved).toEqual(expect.any(String));
    expect(received.map((r) => r.body.action)).toEqual(["payment.created", "payment.updated"]);
    expect(received.every((r) => r.body.data.id === id)).toBe(true);

    // Un pago acreditado no vuelve a cambiar de estado (409), pero si se puede devolver.
    expect((await control(`/payments/${id}/approve`).send({})).status).toBe(409);
    expect((await control(`/payments/${id}/reject`).send({})).status).toBe(409);
    expect((await control(`/payments/${id}/refund`).send({})).body.payment.status).toBe("refunded");
  });

  it("pendiente que termina rechazado o vencido (cancelled)", async () => {
    const pref = await createPreference();
    const a = (await control(`/preferences/${pref.id}/pay`).send({ outcome: "pending" })).body
      .payment.id as string;
    const b = (await control(`/preferences/${pref.id}/pay`).send({ outcome: "in_process" })).body
      .payment.id as string;
    expect((await control(`/payments/${a}/reject`).send({})).body.payment.status).toBe("rejected");
    expect((await control(`/payments/${b}/cancel`).send({})).body.payment.status).toBe("cancelled");
    expect((await control(`/payments/${a}/refund`).send({})).status).toBe(409);
  });

  it("rechazado de entrada", async () => {
    const pref = await createPreference();
    const res = await control(`/preferences/${pref.id}/pay`).send({ outcome: "rejected" });
    expect(res.body.payment).toMatchObject({ status: "rejected", date_approved: null });
  });

  it("ajusta el monto de un pago SIN emitir webhook, por centavos o por decimal", async () => {
    const pref = await createPreference();
    const id = (await control(`/preferences/${pref.id}/pay`).send({ outcome: "pending" })).body
      .payment.id as string;
    received = [];
    const minor = await control(`/payments/${id}/amount`).send({ amountMinor: 123_456 });
    expect(minor.body.payment.transaction_amount).toBe(1234.56);
    expect(minor.body.webhooks).toEqual([]);
    expect(received).toHaveLength(0);
    const decimal = await control(`/payments/${id}/amount`).send({ transactionAmount: 99.9 });
    expect(decimal.body.payment.transaction_amount).toBe(99.9);
    for (const body of [{}, { amountMinor: 0 }, { amountMinor: 1.5 }, { transactionAmount: -1 }]) {
      expect((await control(`/payments/${id}/amount`).send(body)).status).toBe(400);
    }
    // El pago con otro monto tambien se puede pedir de entrada.
    const wrong = await control(`/preferences/${pref.id}/pay`).send({ amountMinor: 100 });
    expect(wrong.body.payment.transaction_amount).toBe(1);
  });

  it("valida el cuerpo y los ids de control", async () => {
    const pref = await createPreference();
    expect((await control(`/preferences/${pref.id}/pay`).send({ outcome: "bogus" })).status).toBe(
      400,
    );
    expect(
      (await control(`/preferences/${pref.id}/pay`).send({ outcome: "approved", method: "cash" }))
        .status,
    ).toBe(400);
    expect((await control("/preferences/nope/pay").send({})).status).toBe(404);
    expect((await control("/payments/nope/approve").send({})).status).toBe(404);
    expect((await control("/payments/x/explode").send({})).status).toBe(404);
  });
});

describe("busqueda de pagos por referencia", () => {
  it("encuentra los pagos de chg: y de sub: por separado y respeta begin_date", async () => {
    const pref = await createPreference();
    const pre = await createPreapproval();
    await control(`/preferences/${pref.id}/pay`).send({ outcome: "pending", webhook: false });
    await control(`/preferences/${pref.id}/pay`).send({ outcome: "rejected", webhook: false });
    await control(`/preapprovals/${pre.id}/pay`).send({ webhook: false });

    const search = (query: string) => getMp(`/v1/payments/search?${query}`);
    const ref = (value: string) => `external_reference=${encodeURIComponent(value)}`;
    const byCharge = await search(
      `${ref(CHG)}&sort=date_created&criteria=asc&begin_date=2020-01-01T00:00:00.000Z&end_date=NOW`,
    );
    expect(byCharge.body.results).toHaveLength(2);
    expect(byCharge.body.results.map((p: { status: string }) => p.status)).toEqual([
      "pending",
      "rejected",
    ]);
    const bySub = await search(ref(SUB));
    expect(bySub.body.results).toHaveLength(1);
    expect(bySub.body.results[0].metadata.preapproval_id).toBe(pre.id);
    expect((await search(`${ref(CHG)}&begin_date=2999-01-01T00:00:00.000Z`)).body.results).toEqual(
      [],
    );
    expect((await search("external_reference=chg:nope")).body.results).toEqual([]);
  });

  it("lista pagos, preferencias y preaprobaciones por estado y referencia desde control", async () => {
    const pref = await createPreference();
    const pre = await createPreapproval();
    await control(`/preferences/${pref.id}/pay`).send({ outcome: "pending", webhook: false });
    await control(`/preferences/${pref.id}/pay`).send({ outcome: "approved", webhook: false });
    const pending = await request(app).get("/__control/mercadopago/payments?status=pending");
    expect(pending.body.payments).toHaveLength(1);
    const byRef = await request(app).get(
      `/__control/mercadopago/payments?externalReference=${encodeURIComponent(CHG)}`,
    );
    expect(byRef.body.payments).toHaveLength(2);
    expect(
      (await request(app).get(`/__control/mercadopago/preferences?externalReference=${CHG}`)).body
        .preferences,
    ).toHaveLength(1);
    expect(
      (await request(app).get("/__control/mercadopago/preapprovals?status=pending")).body
        .preapprovals[0].id,
    ).toBe(pre.id);
  });
});

describe("preaprobaciones", () => {
  it.each([1, 3, 6, 12])("acepta la frecuencia de %i meses y la devuelve tal cual", async (n) => {
    const res = await request(app)
      .post("/mercadopago/preapproval")
      .use(authed)
      .send(
        preapprovalBody({
          auto_recurring: { frequency: n, frequency_type: "months", transaction_amount: 10 },
        }),
      );
    expect(res.status).toBe(201);
    expect(res.body.auto_recurring.frequency).toBe(n);
    expect(new URL(res.body.init_point as string).hostname).toBe("www.mercadopago.com.ar");
    expect(res.body.notification_url).toBe(hookUrl);
  });

  it("rechaza frecuencias que SmartProp no vende y otros tipos", async () => {
    for (const recurring of [
      { frequency: 2, frequency_type: "months", transaction_amount: 10 },
      { frequency: 1, frequency_type: "days", transaction_amount: 10 },
      { frequency: "1", frequency_type: "months", transaction_amount: 10 },
    ]) {
      const res = await request(app)
        .post("/mercadopago/preapproval")
        .use(authed)
        .send(preapprovalBody({ auto_recurring: recurring }));
      expect(res.status).toBe(400);
    }
  });

  it("actualiza el monto, registra lo recibido por PUT y cancela", async () => {
    const pre = await createPreapproval();
    const put = (body: object) =>
      request(app).put(`/mercadopago/preapproval/${pre.id}`).use(authed).send(body);
    const updated = await put({
      auto_recurring: { transaction_amount: 6000.25, currency_id: "ARS" },
    });
    expect(updated.body.auto_recurring).toMatchObject({
      frequency: 3,
      transaction_amount: 6000.25,
      currency_id: "ARS",
    });
    await put({ status: "cancelled" });
    expect((await getMp(`/preapproval/${pre.id}`)).body.status).toBe("cancelled");

    const updates = await request(app).get(
      `/__inspect/mercadopago/preapproval-updates?preapprovalId=${pre.id}`,
    );
    expect(updates.body.updates.map((u: { body: unknown }) => u.body)).toEqual([
      { auto_recurring: { transaction_amount: 6000.25, currency_id: "ARS" } },
      { status: "cancelled" },
    ]);
    expect(
      (await request(app).get("/__inspect/mercadopago/preapproval-updates?preapprovalId=otra")).body
        .updates,
    ).toEqual([]);
    expect(
      (await request(app).get("/__inspect/mercadopago/preapproval-updates")).body.updates,
    ).toHaveLength(2);
  });

  it("una preaprobacion cancelada no se modifica pero cancelarla otra vez es inocuo", async () => {
    const pre = await createPreapproval();
    const put = (body: object) =>
      request(app).put(`/mercadopago/preapproval/${pre.id}`).use(authed).send(body);
    expect((await put({ status: "cancelled" })).status).toBe(200);
    expect((await put({ status: "cancelled" })).status).toBe(200);
    expect((await put({ status: "authorized" })).status).toBe(400);
    expect((await put({ auto_recurring: { transaction_amount: 5 } })).status).toBe(400);
    expect((await put({})).status).toBe(400);
  });

  it("rechaza un monto no positivo", async () => {
    const pre = await createPreapproval();
    const res = await request(app)
      .put(`/mercadopago/preapproval/${pre.id}`)
      .use(authed)
      .send({ auto_recurring: { transaction_amount: 0 } });
    expect(res.status).toBe(400);
  });

  it("el primer cobro aprobado autoriza la preaprobacion y emite los tres webhooks", async () => {
    const pre = await createPreapproval();
    const res = await control(`/preapprovals/${pre.id}/pay`).send({ outcome: "approved" });
    expect(res.status).toBe(201);
    expect(res.body.payment).toMatchObject({
      status: "approved",
      external_reference: SUB,
      transaction_amount: 4500,
      preapproval_id: pre.id,
    });
    expect(res.body.preapproval.status).toBe("authorized");
    expect(res.body.preapproval.next_payment_date).toEqual(expect.any(String));
    expect(received.map((r) => r.body.type)).toEqual([
      "subscription_authorized_payment",
      "payment",
      "subscription_preapproval",
    ]);

    const authorized = await getMp(`/authorized_payments/${res.body.authorizedPayment}`);
    expect(authorized.body).toMatchObject({
      preapproval_id: pre.id,
      transaction_amount: 4500,
      external_reference: SUB,
      payment: { id: res.body.payment.id, status: "approved" },
    });
    expect((await getMp("/authorized_payments/nope")).status).toBe(404);
  });

  it("un cobro pendiente se acredita despues y recien ahi autoriza la preaprobacion", async () => {
    const pre = await createPreapproval();
    const res = await control(`/preapprovals/${pre.id}/pay`).send({ outcome: "pending" });
    expect(res.body.preapproval.status).toBe("pending");
    await control(`/payments/${res.body.payment.id}/approve`).send({});
    expect((await getMp(`/preapproval/${pre.id}`)).body.status).toBe("authorized");
    const authorized = await getMp(`/authorized_payments/${res.body.authorizedPayment}`);
    expect(authorized.body.payment.status).toBe("approved");
  });

  it("3 cuotas rechazadas: Mercado Pago cancela la preaprobacion y avisa", async () => {
    const pre = await createPreapproval();
    await control(`/preapprovals/${pre.id}/pay`).send({ webhook: false });
    received = [];
    const res = await control(`/preapprovals/${pre.id}/reject-installments`).send({});
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      rejectedInstallments: 3,
      preapproval: { status: "cancelled" },
    });
    const rejected = [...state.mp.payments.values()].filter((p) => p.status === "rejected");
    expect(rejected).toHaveLength(3);
    expect(received.at(-1)?.body).toMatchObject({
      type: "subscription_preapproval",
      data: { id: pre.id },
    });
    expect(received.filter((r) => r.body.type === "subscription_authorized_payment")).toHaveLength(
      3,
    );
    // Ya cancelada: no se la puede cobrar ni volver a rechazar.
    expect((await control(`/preapprovals/${pre.id}/pay`).send({})).status).toBe(409);
    expect((await control(`/preapprovals/${pre.id}/reject-installments`).send({})).status).toBe(
      409,
    );
    expect(
      (await control(`/preapprovals/${pre.id}/reject-installments`).send({ count: 0 })).status,
    ).toBe(400);
  });

  it("cancelacion directa por Mercado Pago y cambio de estado a mano", async () => {
    const pre = await createPreapproval();
    const paused = await control(`/preapprovals/${pre.id}/status`).send({ status: "paused" });
    expect(paused.body.preapproval.status).toBe("paused");
    expect((await control(`/preapprovals/${pre.id}/status`).send({ status: "x" })).status).toBe(
      400,
    );
    const cancelled = await control(`/preapprovals/${pre.id}/cancel-by-provider`).send({});
    expect(cancelled.body.preapproval).toMatchObject({ status: "cancelled" });
    expect(received.map((r) => r.body.type)).toEqual([
      "subscription_preapproval",
      "subscription_preapproval",
    ]);
    expect((await control("/preapprovals/nope/cancel-by-provider").send({})).status).toBe(404);
  });
});

describe("webhooks opcionales", () => {
  it("con webhooks apagados nada sale, el estado igual cambia y el log lo marca como omitido", async () => {
    const pref = await createPreference();
    const off = await request(app)
      .post("/__control/mercadopago/settings")
      .send({ webhooks: false });
    expect(off.body).toEqual({ webhooks: false, webhookUrl: null });
    const pay = await control(`/preferences/${pref.id}/pay`).send({ outcome: "pending" });
    await control(`/payments/${pay.body.payment.id}/approve`).send({});
    expect(received).toHaveLength(0);
    expect(state.mpWebhooks).toHaveLength(0);
    const log = (await request(app).get("/__inspect/mercadopago")).body.events as {
      skipped: boolean;
    }[];
    expect(log).toHaveLength(2);
    expect(log.every((e) => e.skipped)).toBe(true);
    // Y el cron que consulta lo ve igual.
    expect((await getMp(`/v1/payments/${pay.body.payment.id}`)).body.status).toBe("approved");
    // Se puede volver a prenderlos.
    await request(app).post("/__control/mercadopago/settings").send({ webhooks: true });
    await control(`/payments/${pay.body.payment.id}/refund`).send({});
    expect(received).toHaveLength(1);
  });

  it("webhook: false omite solo esa llamada", async () => {
    const pref = await createPreference();
    const quiet = await control(`/preferences/${pref.id}/pay`).send({ webhook: false });
    expect(quiet.body.webhooks[0]).toMatchObject({ skipped: true, delivered: false });
    await control(`/preferences/${pref.id}/pay`).send({});
    expect(received).toHaveLength(1);
  });

  it("webhookUrl reemplaza la notification_url y una URL no permitida queda sin entregar", async () => {
    const pref = await createPreference({ notification_url: "https://api.mercadopago.com/hook" });
    const blocked = await control(`/preferences/${pref.id}/pay`).send({});
    expect(blocked.body.webhooks[0]).toMatchObject({
      delivered: false,
      error: "notification_url not allowed",
    });
    expect(received).toHaveLength(0);

    await request(app).post("/__control/mercadopago/settings").send({ webhookUrl: hookUrl });
    const routed = await control(`/preferences/${pref.id}/pay`).send({});
    expect(routed.body.webhooks[0]).toMatchObject({ delivered: true, status: 200 });
    expect(received).toHaveLength(1);

    const bare = await createPreference({ notification_url: undefined });
    await request(app).post("/__control/mercadopago/settings").send({ webhookUrl: "" });
    const none = await control(`/preferences/${bare.id}/pay`).send({});
    expect(none.body.webhooks[0]).toMatchObject({ delivered: false, error: "no notification_url" });
  });

  it("valida los ajustes y reset los deja como al arrancar", async () => {
    const settings = (body: object) =>
      request(app).post("/__control/mercadopago/settings").send(body);
    expect((await settings({ webhooks: "no" })).status).toBe(400);
    expect((await settings({ webhookUrl: 5 })).status).toBe(400);
    await settings({ webhooks: false, webhookUrl: hookUrl });
    await createPreference();
    await request(app).post("/__control/reset");
    expect((await request(app).get("/__control/mercadopago/settings")).body).toEqual({
      webhooks: true,
      webhookUrl: null,
    });
    expect(state.mp.preferences.size).toBe(0);
    expect((await createPreference()).id).toBe("mp_prf_1");
    expect((await request(app).get("/__control/state")).body.counts.mpPreferences).toBe(1);
  });
});

describe("MercadoPagoSimulator (nucleo)", () => {
  it("sin deliver omite los webhooks y usa el prefijo de ids pedido", async () => {
    const sim = new MercadoPagoSimulator({
      idPrefix: "demo-",
      now: () => new Date("2026-01-31T12:00:00Z"),
    });
    const created = sim.provider("POST", "/preapproval", new URLSearchParams(), preapprovalBody());
    expect((created?.body as { id: string }).id).toBe("demo-pre_1");
    const paid = await sim.control(
      "POST",
      "/preapprovals/demo-pre_1/pay",
      new URLSearchParams(),
      {},
    );
    expect(
      (paid?.body as { webhooks: { skipped: boolean }[] }).webhooks.every((w) => w.skipped),
    ).toBe(true);
    // Enero + 3 meses = abril (fin de mes recortado al ultimo dia valido).
    expect(sim.preapprovals.get("demo-pre_1")?.["next_payment_date"]).toBe(
      "2026-04-30T12:00:00.000Z",
    );
    expect(sim.provider("GET", "/nada", new URLSearchParams(), undefined)).toBeNull();
    expect(await sim.control("GET", "/nada", new URLSearchParams(), undefined)).toBeNull();
  });

  it("seedPreapproval siembra una preaprobacion autorizada una sola vez", () => {
    const sim = new MercadoPagoSimulator();
    const a = sim.seedPreapproval({
      id: "seed-1",
      status: "authorized",
      amount: 0,
      externalReference: "",
    });
    const b = sim.seedPreapproval({
      id: "seed-1",
      status: "paused",
      amount: 5,
      externalReference: "x",
    });
    expect(b).toBe(a);
    expect(a.status).toBe("authorized");
  });
});
