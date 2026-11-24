import { createHmac, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { MercadoPagoSimulator, type SimDelivery, type SimWebhookEvent } from "./mp-sim.js";

/**
 * "Mercado Pago de la demo": un servidor HTTP minimo, solo en loopback, que habla lo que espera el cliente real de la API
 * (`HttpMercadoPagoClient`) con el simulador de `mp-sim.ts` (el mismo del servidor de fakes del E2E). Hace posible mostrar
 * el cobro de punta a punta sin tocar Mercado Pago:
 *   la API crea la preferencia o la preaprobacion aca -> el navegador abre la pagina de pago SIMULADA (mismos paths que
 *   Mercado Pago, host del simulador: ver el README) o el CLI `pnpm demo pay` -> el simulador cambia el pago y manda a la
 *   API el webhook FIRMADO -> la API CONSULTA el pago a este servidor antes de aplicarlo (nunca confia en el cuerpo).
 *
 * El `init_point` que devuelve a la API lleva el host REAL de Mercado Pago (el cliente de la API rechaza cualquier otro);
 * el navegador no puede abrir ese host y llegar aca, asi que la pagina de pago vive en estos mismos paths bajo el host del
 * simulador (`/checkout/v1/redirect?pref_id=` y `/subscriptions/checkout?preapproval_id=`). Nada se cobra.
 */
export interface MpAppOptions {
  /** Token que la API manda como `Authorization: Bearer`. */
  token: string;
  /** Raiz de la API a la que se entregan los webhooks (`<apiUrl>/api/v1/webhooks/mercadopago`). */
  apiUrl: string;
  /** Secreto con el que se firman los webhooks (el mismo `MP_WEBHOOK_SECRET` de la API). */
  webhookSecret: string;
  /** Solo pruebas. */
  fetchImpl?: typeof fetch;
}

const CONTROL_PREFIX = "/__control/mercadopago";
const SEEDED_PREAPPROVAL = /^mpdemo-sub-[\w-]+$/;

const esc = (text: unknown): string =>
  String(text).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
  );

function readText(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let text = "";
    req.on("data", (chunk: Buffer) => (text += chunk.toString()));
    req.on("end", () => {
      resolve(text);
    });
  });
}

function parseBody(text: string, contentType: string): unknown {
  if (text === "") return {};
  try {
    if (contentType.includes("application/x-www-form-urlencoded")) {
      return Object.fromEntries(new URLSearchParams(text));
    }
    return JSON.parse(text) as unknown;
  } catch {
    return {};
  }
}

const money = (value: unknown): string =>
  typeof value === "number"
    ? value.toLocaleString("es-AR", { style: "currency", currency: "ARS" })
    : "-";

function page(title: string, body: string): string {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{font-family:system-ui,sans-serif;background:#f5f5f5;margin:0;padding:24px}main{max-width:460px;margin:0 auto;background:#fff;border-radius:8px;padding:24px;box-shadow:0 1px 4px #0002}
h1{font-size:1.2rem;margin:0 0 4px}.sim{background:#fff3cd;border:1px solid #ffe08a;padding:8px 10px;border-radius:6px;font-size:.85rem;margin-bottom:16px}
.amount{font-size:1.6rem;font-weight:600;margin:12px 0}button{display:block;width:100%;margin:8px 0;padding:12px;border:0;border-radius:6px;font-size:1rem;cursor:pointer;color:#fff}
.ok{background:#00a650}.wait{background:#3483fa}.no{background:#e53935}small{color:#555}</style></head><body><main>
<div class="sim">SIMULADOR de Mercado Pago de la demo local. No es Mercado Pago ni se cobra nada.</div>${body}</main></body></html>`;
}

function buttons(kind: "pref" | "sub", id: string): string {
  const form = (outcome: string, css: string, label: string): string =>
    `<form method="post" action="/__demo/checkout"><input type="hidden" name="kind" value="${kind}"><input type="hidden" name="id" value="${esc(id)}"><input type="hidden" name="outcome" value="${outcome}"><button class="${css}" type="submit">${esc(label)}</button></form>`;
  return (
    form("approved", "ok", "Pagar con tarjeta (aprobado)") +
    form("pending", "wait", "Pagar en Rapipago / Pago Facil (queda pendiente)") +
    form("rejected", "no", "Pago rechazado")
  );
}

/** `http(s)` solamente: el simulador nunca redirige a otros esquemas. */
function redirectTarget(base: unknown, params: Record<string, string>): string | null {
  if (typeof base !== "string") return null;
  try {
    const url = new URL(base);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    return url.toString();
  } catch {
    return null;
  }
}

export function createMpDemoServer(options: MpAppOptions): {
  server: Server;
  sim: MercadoPagoSimulator;
} {
  const doFetch = options.fetchImpl ?? fetch;

  /** Webhook firmado como Mercado Pago (`id:<data.id>;request-id:<id>;ts:<ts>;`); siempre a la API de ESTA demo. */
  const deliver = async (event: SimWebhookEvent): Promise<SimDelivery> => {
    const requestId = `demo-${randomUUID()}`;
    const ts = String(Math.floor(Date.now() / 1000));
    const v1 = createHmac("sha256", options.webhookSecret)
      .update(`id:${event.dataId};request-id:${requestId};ts:${ts};`)
      .digest("hex");
    const url = new URL("/api/v1/webhooks/mercadopago", options.apiUrl);
    url.searchParams.set("data.id", event.dataId);
    url.searchParams.set("type", event.type);
    try {
      const response = await doFetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-request-id": requestId,
          "x-signature": `ts=${ts},v1=${v1}`,
        },
        body: JSON.stringify({
          type: event.type,
          action: event.action,
          live_mode: false,
          data: { id: event.dataId },
        }),
      });
      return { delivered: true, status: response.status, error: null };
    } catch (error) {
      return {
        delivered: false,
        status: null,
        error: error instanceof Error ? error.message.slice(0, 200) : "delivery failed",
      };
    }
  };

  const sim = new MercadoPagoSimulator({ idPrefix: "mpdemo-", deliver });

  const server = createServer((req, res) => {
    void handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ message: "simulator error" }));
    });
  });

  const json = (res: ServerResponse, status: number, body: unknown): void => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const html = (res: ServerResponse, status: number, body: string): void => {
    res.writeHead(status, { "content-type": "text/html; charset=utf-8" });
    res.end(body);
  };

  async function checkoutPage(
    res: ServerResponse,
    kind: "pref" | "sub",
    id: string,
  ): Promise<void> {
    if (kind === "pref") {
      const pref = sim.preferences.get(id);
      if (!pref) return html(res, 404, page("No encontrado", "<h1>Preferencia desconocida</h1>"));
      if (sim.isPreferenceExpired(pref)) {
        return html(
          res,
          410,
          page("Vencido", "<h1>El link de pago vencio</h1><p>Pedi uno nuevo.</p>"),
        );
      }
      const first = (Array.isArray(pref["items"]) ? pref["items"][0] : {}) as Record<
        string,
        unknown
      >;
      return html(
        res,
        200,
        page(
          "Pagar",
          `<h1>${esc(first["title"] ?? "Pago")}</h1><small>Referencia ${esc(pref["external_reference"])}</small><div class="amount">${esc(money(first["unit_price"]))}</div>${buttons("pref", id)}`,
        ),
      );
    }
    const pre = sim.preapprovals.get(id);
    if (!pre) return html(res, 404, page("No encontrado", "<h1>Suscripcion desconocida</h1>"));
    const recurring = (pre["auto_recurring"] ?? {}) as Record<string, unknown>;
    return html(
      res,
      200,
      page(
        "Suscribirse",
        `<h1>${esc(pre["reason"] ?? "Suscripcion")}</h1><small>Cada ${esc(recurring["frequency"] ?? 1)} mes(es) · estado ${esc(pre.status)}</small><div class="amount">${esc(money(recurring["transaction_amount"]))}</div>${buttons("sub", id)}`,
      ),
    );
  }

  /** Lo que hace cada boton de la pagina de pago: crea el pago (o el cobro) y vuelve al panel. */
  async function submitCheckout(res: ServerResponse, body: Record<string, unknown>): Promise<void> {
    const kind = body["kind"] === "sub" ? "sub" : "pref";
    const id = typeof body["id"] === "string" ? body["id"] : "";
    const outcome = typeof body["outcome"] === "string" ? body["outcome"] : "approved";
    const path = kind === "sub" ? `/preapprovals/${id}/pay` : `/preferences/${id}/pay`;
    const result = await sim.control("POST", path, new URLSearchParams(), { outcome });
    if (result === null || result.status >= 300) {
      return html(
        res,
        result?.status ?? 404,
        page(
          "Error",
          `<h1>No se pudo pagar</h1><pre>${esc(JSON.stringify(result?.body ?? {}))}</pre>`,
        ),
      );
    }
    const payment = (
      result.body as { payment: { id: string; status: string; external_reference: string | null } }
    ).payment;
    const source = kind === "sub" ? sim.preapprovals.get(id) : sim.preferences.get(id);
    const key = outcome === "approved" ? "success" : outcome === "rejected" ? "failure" : "pending";
    const backUrls = (source?.["back_urls"] ?? {}) as Record<string, unknown>;
    const target = redirectTarget(kind === "sub" ? source?.["back_url"] : backUrls[key], {
      payment_id: payment.id,
      status: payment.status,
      external_reference: payment.external_reference ?? "",
    });
    if (target !== null) {
      res.writeHead(303, { location: target });
      res.end();
      return;
    }
    html(
      res,
      200,
      page("Listo", `<h1>Pago ${esc(payment.status)}</h1><p>Ya podes volver al panel.</p>`),
    );
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;
    const method = req.method ?? "GET";

    if (path === "/health") return json(res, 200, { status: "ok" });

    // Pagina de pago simulada (mismos paths que Mercado Pago) y su formulario. Sin autenticacion: solo escucha en loopback.
    if (method === "GET" && path === "/checkout/v1/redirect") {
      return checkoutPage(res, "pref", url.searchParams.get("pref_id") ?? "");
    }
    if (method === "GET" && path === "/subscriptions/checkout") {
      return checkoutPage(res, "sub", url.searchParams.get("preapproval_id") ?? "");
    }
    if (method === "POST" && path === "/__demo/checkout") {
      const body = parseBody(await readText(req), req.headers["content-type"] ?? "");
      return submitCheckout(res, body as Record<string, unknown>);
    }

    // Control de las pruebas y de `pnpm demo pay`: los mismos endpoints del servidor de fakes.
    if (path === CONTROL_PREFIX || path.startsWith(`${CONTROL_PREFIX}/`)) {
      const body = parseBody(await readText(req), req.headers["content-type"] ?? "");
      const result = await sim.control(
        method,
        path.slice(CONTROL_PREFIX.length),
        url.searchParams,
        body,
      );
      return result
        ? json(res, result.status, result.body)
        : json(res, 404, { message: "not found" });
    }
    if (method === "GET" && path === "/__inspect/mercadopago")
      return json(res, 200, sim.snapshot());

    // API de Mercado Pago: exige el token.
    if ((req.headers.authorization ?? "") !== `Bearer ${options.token}`) {
      return json(res, 401, { message: "unauthorized" });
    }
    // Suscripciones "ya contratadas" por el seed: autorizadas, para que la conciliacion del worker no las vea caidas.
    const seeded = /^\/preapproval\/([\w-]+)$/.exec(path)?.[1];
    if (seeded !== undefined && SEEDED_PREAPPROVAL.test(seeded)) {
      sim.seedPreapproval({ id: seeded, status: "authorized", amount: 0, externalReference: "" });
    }
    const body = parseBody(await readText(req), req.headers["content-type"] ?? "");
    const result = sim.provider(method, path, url.searchParams, body);
    return result
      ? json(res, result.status, result.body)
      : json(res, 404, { message: "not found" });
  }

  return { server, sim };
}
