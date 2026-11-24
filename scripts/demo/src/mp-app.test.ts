import { createHmac, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMpDemoServer } from "./mp-app.js";
import type { MercadoPagoSimulator } from "./mp-sim.js";

const TOKEN = "demo-test-token";
const SECRET = randomBytes(16).toString("hex");
const MP_HOSTS = ["www.mercadopago.com.ar"];

interface Hook {
  url: URL;
  headers: Record<string, string | string[] | undefined>;
  body: { type: string; action: string; data: { id: string } };
}

let api: Server;
let hooks: Hook[];
let apiStatus: number;
let mp: Server;
let sim: MercadoPagoSimulator;
let base: string;

const listen = (server: Server): Promise<string> =>
  new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve(`http://127.0.0.1:${String((server.address() as AddressInfo).port)}`);
    });
  });
const close = (server: Server): Promise<void> =>
  new Promise((resolve) => {
    server.closeAllConnections();
    server.close(() => {
      resolve();
    });
  });

beforeEach(async () => {
  hooks = [];
  apiStatus = 200;
  api = createServer((req, res) => {
    let text = "";
    req.on("data", (chunk: Buffer) => (text += chunk.toString()));
    req.on("end", () => {
      hooks.push({
        url: new URL(req.url ?? "/", "http://api"),
        headers: req.headers,
        body: JSON.parse(text) as Hook["body"],
      });
      res.writeHead(apiStatus).end("{}");
    });
  });
  const apiUrl = await listen(api);
  const made = createMpDemoServer({ token: TOKEN, webhookSecret: SECRET, apiUrl });
  mp = made.server;
  sim = made.sim;
  base = await listen(mp);
});
afterEach(async () => {
  await close(mp);
  await close(api);
});

const call = (method: string, path: string, body?: unknown, auth = true) =>
  fetch(`${base}${path}`, {
    method,
    redirect: "manual",
    headers: {
      ...(auth ? { authorization: `Bearer ${TOKEN}` } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const control = (path: string, body: unknown = {}) =>
  call("POST", `/__control/mercadopago${path}`, body, false);
/** Las formas que estas pruebas leen de las respuestas del simulador (todo opcional en la practica). */
interface Reply {
  id: string;
  status: string;
  init_point: string;
  external_reference: string;
  next_payment_date: string;
  auto_recurring: { frequency: number; transaction_amount: number };
  payment: { id: string; status: string; payment_type_id: string };
  webhooks: { delivered: boolean; status: number | null }[];
  rejectedInstallments: number;
  results: unknown[];
}
const json = async (res: Response): Promise<Reply> => (await res.json()) as Reply;

const preference = (over: Record<string, unknown> = {}) => ({
  items: [{ title: "Configuracion del sitio", quantity: 1, unit_price: 5000, currency_id: "ARS" }],
  external_reference: "chg:11111111-2222-4333-8444-555555555555",
  back_urls: {
    success: "https://panel.example.com/pago?resultado=exito",
    pending: "https://panel.example.com/pago?resultado=pendiente",
    failure: "https://panel.example.com/pago?resultado=fallido",
  },
  notification_url: "https://panel.example.com/ignorada",
  ...over,
});

describe("API de Mercado Pago de la demo", () => {
  it("exige el token y responde 404 a lo que no existe", async () => {
    expect((await call("POST", "/checkout/preferences", preference(), false)).status).toBe(401);
    expect((await call("GET", "/nada")).status).toBe(404);
    expect((await call("GET", "/health", undefined, false)).status).toBe(200);
  });

  it("la preferencia devuelve un init_point con host de Mercado Pago, no el del simulador", async () => {
    const res = await call("POST", "/checkout/preferences", preference());
    expect(res.status).toBe(201);
    const created = await json(res);
    const url = new URL(created["init_point"]);
    expect(url.protocol).toBe("https:");
    expect(MP_HOSTS).toContain(url.hostname);
    expect(url.pathname).toBe("/checkout/v1/redirect");
    expect(created["id"]).toMatch(/^mpdemo-prf_\d+$/);
  });

  it("la preaprobacion trae la frecuencia del ciclo y su init_point de Mercado Pago", async () => {
    const res = await call("POST", "/preapproval", {
      reason: "SmartProp",
      payer_email: "dueno@example.com",
      external_reference: "sub:x",
      auto_recurring: { frequency: 6, frequency_type: "months", transaction_amount: 100 },
    });
    const created = await json(res);
    expect(created["auto_recurring"].frequency).toBe(6);
    expect(new URL(created["init_point"]).hostname).toBe("www.mercadopago.com.ar");
  });

  it("las suscripciones sembradas (mpdemo-sub-*) existen autorizadas y aceptan cambios de monto", async () => {
    const got = await json(await call("GET", "/preapproval/mpdemo-sub-norte"));
    expect(got["status"]).toBe("authorized");
    expect(got["next_payment_date"]).toEqual(expect.any(String));
    const put = await call("PUT", "/preapproval/mpdemo-sub-norte", {
      auto_recurring: { transaction_amount: 777, currency_id: "ARS" },
    });
    expect(put.status).toBe(200);
    expect(
      (await json(await call("GET", "/preapproval/mpdemo-sub-norte")))["auto_recurring"],
    ).toMatchObject({
      transaction_amount: 777,
    });
    expect((await call("GET", "/preapproval/otra-cosa")).status).toBe(404);
  });
});

describe("pagos, webhooks firmados y acreditacion demorada", () => {
  it("un pago pendiente manda el webhook a la API de la demo (no a la notification_url) y se acredita despues", async () => {
    const pref = await json(await call("POST", "/checkout/preferences", preference()));
    const pay = await json(await control(`/preferences/${pref["id"]}/pay`, { outcome: "pending" }));
    expect(pay["payment"]).toMatchObject({ status: "pending", payment_type_id: "ticket" });
    expect(hooks).toHaveLength(1);

    const accredited = await json(await control(`/payments/${pay["payment"].id}/accredit`));
    expect(accredited["payment"].status).toBe("approved");
    expect(hooks.map((h) => h.body.action)).toEqual(["payment.created", "payment.updated"]);

    for (const hook of hooks) {
      expect(hook.url.pathname).toBe("/api/v1/webhooks/mercadopago");
      expect(hook.url.searchParams.get("data.id")).toBe(pay["payment"].id);
      const header = String(hook.headers["x-signature"]);
      const ts = /ts=(\d+)/.exec(header)?.[1] ?? "";
      const v1 = createHmac("sha256", SECRET)
        .update(
          `id:${pay["payment"].id};request-id:${String(hook.headers["x-request-id"])};ts:${ts};`,
        )
        .digest("hex");
      expect(header).toBe(`ts=${ts},v1=${v1}`);
    }
    // La API consulta el pago aca antes de aplicarlo.
    const got = await json(await call("GET", `/v1/payments/${pay["payment"].id}`));
    expect(got).toMatchObject({
      status: "approved",
      external_reference: pref["external_reference"],
    });
  });

  it("si la API no responde el pago igual queda registrado y el error se informa", async () => {
    await close(api);
    const pref = await json(await call("POST", "/checkout/preferences", preference()));
    const pay = await json(await control(`/preferences/${pref["id"]}/pay`, {}));
    expect(pay["webhooks"][0]).toMatchObject({ delivered: false, status: null });
    expect(sim.payments.size).toBe(1);
    api = createServer();
  });

  it("webhooks apagados: nada sale y la busqueda por referencia encuentra el pago igual", async () => {
    await control("/settings", { webhooks: false });
    const pref = await json(await call("POST", "/checkout/preferences", preference()));
    await control(`/preferences/${pref["id"]}/pay`, {});
    expect(hooks).toHaveLength(0);
    const search = await json(
      await call(
        "GET",
        `/v1/payments/search?external_reference=${encodeURIComponent(String(pref["external_reference"]))}`,
      ),
    );
    expect(search["results"]).toHaveLength(1);
  });

  it("3 cuotas rechazadas cancelan la preaprobacion y se consulta cancelada", async () => {
    const pre = await json(
      await call("POST", "/preapproval", {
        payer_email: "dueno@example.com",
        external_reference: "sub:y",
        auto_recurring: { frequency: 1, frequency_type: "months", transaction_amount: 100 },
      }),
    );
    await control(`/preapprovals/${pre["id"]}/pay`, {});
    const res = await json(await control(`/preapprovals/${pre["id"]}/reject-installments`));
    expect(res["rejectedInstallments"]).toBe(3);
    expect((await json(await call("GET", `/preapproval/${pre["id"]}`)))["status"]).toBe(
      "cancelled",
    );
  });
});

describe("pagina de pago simulada (mismos paths que Mercado Pago, host del simulador)", () => {
  it("la preferencia se paga desde el navegador y vuelve al back_url del panel", async () => {
    const pref = await json(await call("POST", "/checkout/preferences", preference()));
    const path = new URL(pref["init_point"]);
    const page = await fetch(`${base}${path.pathname}${path.search}`);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain("SIMULADOR");
    expect(html).toContain("Configuracion del sitio");
    expect(html).toContain('value="pending"');

    const post = (outcome: string) =>
      fetch(`${base}/__demo/checkout`, {
        method: "POST",
        redirect: "manual",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ kind: "pref", id: String(pref["id"]), outcome }),
      });
    const ok = await post("approved");
    expect(ok.status).toBe(303);
    const location = new URL(ok.headers.get("location") ?? "");
    expect(location.origin + location.pathname).toBe("https://panel.example.com/pago");
    expect(location.searchParams.get("resultado")).toBe("exito");
    expect(location.searchParams.get("status")).toBe("approved");
    expect(
      new URL((await post("pending")).headers.get("location") ?? "").searchParams.get("resultado"),
    ).toBe("pendiente");
    expect(
      new URL((await post("rejected")).headers.get("location") ?? "").searchParams.get("resultado"),
    ).toBe("fallido");
    expect(sim.payments.size).toBe(3);
  });

  it("sin back_url valido muestra una pagina de resultado en vez de redirigir (nunca a otro esquema)", async () => {
    const pref = await json(
      await call(
        "POST",
        "/checkout/preferences",
        preference({ back_urls: { success: "javascript:alert(1)" } }),
      ),
    );
    const res = await fetch(`${base}/__demo/checkout`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ kind: "pref", id: String(pref["id"]), outcome: "approved" }),
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Pago approved");
  });

  it("la suscripcion tiene su pagina y un link vencido o desconocido no se puede pagar", async () => {
    const pre = await json(
      await call("POST", "/preapproval", {
        reason: "SmartProp <Premium>",
        payer_email: "dueno@example.com",
        external_reference: "sub:z",
        back_url: "https://panel.example.com/suscripcion",
        auto_recurring: { frequency: 3, frequency_type: "months", transaction_amount: 4500 },
      }),
    );
    const html = await (
      await fetch(`${base}/subscriptions/checkout?preapproval_id=${String(pre["id"])}`)
    ).text();
    expect(html).toContain("SmartProp &lt;Premium&gt;");
    expect(html).not.toContain("<Premium>");
    const sent = await fetch(`${base}/__demo/checkout`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ kind: "sub", id: String(pre["id"]), outcome: "approved" }),
    });
    expect(sent.status).toBe(303);
    expect(sent.headers.get("location")).toContain("https://panel.example.com/suscripcion");
    expect((await json(await call("GET", `/preapproval/${pre["id"]}`)))["status"]).toBe(
      "authorized",
    );

    expect((await fetch(`${base}/checkout/v1/redirect?pref_id=nope`)).status).toBe(404);
    expect((await fetch(`${base}/subscriptions/checkout?preapproval_id=nope`)).status).toBe(404);
    const expired = await json(
      await call(
        "POST",
        "/checkout/preferences",
        preference({ expires: true, expiration_date_to: "2000-01-01T00:00:00.000+00:00" }),
      ),
    );
    expect(
      (await fetch(`${base}/checkout/v1/redirect?pref_id=${String(expired["id"])}`)).status,
    ).toBe(410);
    const denied = await fetch(`${base}/__demo/checkout`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ kind: "pref", id: "nope", outcome: "approved" }),
    });
    expect(denied.status).toBe(404);
  });
});

describe("copia del simulador", () => {
  it("scripts/demo/src/mp-sim.ts es identica a infra/fakes/src/mp-sim.ts (se edita alla y se copia)", () => {
    const here = readFileSync(fileURLToPath(new URL("./mp-sim.ts", import.meta.url)), "utf8");
    const there = readFileSync(
      fileURLToPath(new URL("../../../infra/fakes/src/mp-sim.ts", import.meta.url)),
      "utf8",
    );
    expect(here).toBe(there);
  });
});
