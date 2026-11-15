import { createServer, type IncomingMessage } from "node:http";

/**
 * "Mercado Pago de la demo": un servidor HTTP minimo, solo en loopback, que habla lo que espera el cliente real de la
 * API (`HttpMercadoPagoClient`: preaprobaciones, pagos, busqueda) con estado en memoria. Reemplaza al cliente falso en
 * memoria de la API (que ningun proceso externo puede controlar) para poder mostrar el cobro de punta a punta:
 *   checkout (la API crea la preaprobacion aca) -> `pnpm demo pay` (crea el pago aprobado y envia el webhook firmado)
 *   -> la API CONSULTA el pago a este servidor antes de aplicarlo (nunca confia en el cuerpo del webhook).
 * No cobra nada ni sale a Internet. Los endpoints `/__demo/*` son de control de la demo.
 */
const PORT = Number(process.env["PORT"] ?? 0);
const TOKEN = process.env["MP_ACCESS_TOKEN"] ?? "";

interface Preapproval {
  id: string;
  status: string;
  external_reference: string;
  payer_email: string;
  amount: number;
  createdAt: string;
}
interface Payment {
  id: string;
  status: string;
  preapprovalId: string;
  external_reference: string;
  amount: number;
  createdAt: string;
}

const preapprovals = new Map<string, Preapproval>();
const payments = new Map<string, Payment>();
let counter = 0;
const nextId = (prefix: string): string => `${prefix}-${String((counter += 1))}`;

function nextPaymentDate(): string {
  const d = new Date(Date.now() + 30 * 86_400_000);
  return d.toISOString();
}

function paymentBody(p: Payment): Record<string, unknown> {
  return {
    id: p.id,
    status: p.status,
    transaction_amount: p.amount,
    currency_id: "ARS",
    external_reference: p.external_reference,
    date_created: p.createdAt,
    date_approved: p.status === "approved" ? p.createdAt : null,
    metadata: { preapproval_id: p.preapprovalId },
    point_of_interaction: { transaction_data: { subscription_id: p.preapprovalId } },
  };
}

function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    let text = "";
    req.on("data", (d: Buffer) => (text += d.toString()));
    req.on("end", () => {
      try {
        resolve(text ? (JSON.parse(text) as Record<string, unknown>) : {});
      } catch {
        resolve({});
      }
    });
  });
}

const server = createServer((req, res) => {
  void (async () => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const send = (status: number, body: unknown): void => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const path = url.pathname;

    if (path === "/health") return send(200, { status: "ok" });

    // Control de la demo (sin autenticacion: solo escucha en loopback).
    if (path === "/__demo/pending") {
      return send(200, {
        preapprovals: [...preapprovals.values()].filter((p) => p.status === "pending"),
      });
    }
    if (path === "/__demo/pay" && req.method === "POST") {
      const body = await readBody(req);
      const pre = preapprovals.get(String(body["preapprovalId"] ?? ""));
      if (!pre) return send(404, { error: "preapproval no encontrada" });
      const status = body["status"] === "rejected" ? "rejected" : "approved";
      const payment: Payment = {
        id: nextId("mpdemo-pay"),
        status,
        preapprovalId: pre.id,
        external_reference: pre.external_reference,
        amount: pre.amount,
        createdAt: new Date().toISOString(),
      };
      payments.set(payment.id, payment);
      if (status === "approved") pre.status = "authorized";
      return send(201, { paymentId: payment.id, status, amount: payment.amount });
    }

    if ((req.headers.authorization ?? "") !== `Bearer ${TOKEN}`)
      return send(401, { message: "unauthorized" });

    if (path === "/preapproval" && req.method === "POST") {
      const body = await readBody(req);
      const recurring = (body["auto_recurring"] ?? {}) as Record<string, unknown>;
      const id = nextId("mpdemo-pre");
      const pre: Preapproval = {
        id,
        status: "pending",
        external_reference: String(body["external_reference"] ?? ""),
        payer_email: String(body["payer_email"] ?? ""),
        amount: Number(recurring["transaction_amount"] ?? 0),
        createdAt: new Date().toISOString(),
      };
      preapprovals.set(id, pre);
      // La pagina de pago NO existe (es la del proveedor): el guion usa `pnpm demo pay`.
      return send(201, {
        id,
        status: "pending",
        init_point: `https://www.mercadopago.test/checkout/${id}`,
      });
    }
    const pre = /^\/preapproval\/([\w-]+)$/.exec(path);
    if (pre && pre[1]!.startsWith("mpdemo-sub-") && req.method === "GET") {
      // Suscripciones "ya contratadas" por el seed: autorizadas, para que la conciliacion del worker no las vea caidas.
      return send(200, {
        id: pre[1],
        status: "authorized",
        external_reference: "",
        next_payment_date: nextPaymentDate(),
        auto_recurring: { transaction_amount: 0, currency_id: "ARS" },
      });
    }
    if (pre) {
      const found = preapprovals.get(pre[1]!);
      if (!found) return send(404, { message: "not found" });
      if (req.method === "PUT") {
        const body = await readBody(req);
        if (typeof body["status"] === "string") found.status = body["status"];
      }
      return send(200, {
        id: found.id,
        status: found.status,
        external_reference: found.external_reference,
        next_payment_date: nextPaymentDate(),
        auto_recurring: { transaction_amount: found.amount, currency_id: "ARS" },
      });
    }
    if (path === "/v1/payments/search") {
      const reference = url.searchParams.get("external_reference");
      return send(200, {
        results: [...payments.values()]
          .filter((p) => p.external_reference === reference)
          .map(paymentBody),
      });
    }
    const pay = /^\/v1\/payments\/([\w-]+)$/.exec(path);
    if (pay) {
      const found = payments.get(pay[1]!);
      return found ? send(200, paymentBody(found)) : send(404, { message: "not found" });
    }
    return send(404, { message: "not found" });
  })();
});

server.listen(PORT, "127.0.0.1", () => {
  console.warn(`[mp-demo] escuchando en 127.0.0.1:${String(PORT)}`);
});
