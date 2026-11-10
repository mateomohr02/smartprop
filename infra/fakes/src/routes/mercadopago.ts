import { Router } from "express";
import { obj, requireBearer, str } from "../http.js";
import { TEST_KEYS } from "../services.js";
import type { FakeState, MpPayment, MpPreapproval } from "../state.js";

/**
 * Fake de Mercado Pago (suscripciones en ARS).
 * Rutas bajo `/mercadopago`: POST/GET/PUT `/preapproval`, GET `/v1/payments/:id`.
 * Los pagos y los webhooks se disparan desde `/__control/mercadopago/*` (ver control.ts).
 */
export function mercadoPagoRouter(state: FakeState): Router {
  const router = Router();
  router.use(requireBearer);

  router.post("/preapproval", (req, res) => {
    const body = obj(req.body);
    const recurring = obj(body["auto_recurring"]);
    if (!str(body["payer_email"]) || typeof recurring["transaction_amount"] !== "number") {
      res
        .status(400)
        .json({ message: "payer_email and auto_recurring.transaction_amount required" });
      return;
    }
    const id = state.nextId("mp_pre");
    const preapproval: MpPreapproval = {
      ...body,
      id,
      status: "pending",
      init_point: `https://fake.mercadopago.test/subscriptions/checkout?preapproval_id=${id}`,
      date_created: new Date().toISOString(),
    };
    state.mpPreapprovals.set(id, preapproval);
    res.status(201).json(preapproval);
  });

  router.get("/preapproval/:id", (req, res) => {
    const found = state.mpPreapprovals.get(req.params.id);
    if (!found) {
      res.status(404).json({ message: "preapproval not found" });
      return;
    }
    res.json(found);
  });

  router.put("/preapproval/:id", (req, res) => {
    const found = state.mpPreapprovals.get(req.params.id);
    if (!found) {
      res.status(404).json({ message: "preapproval not found" });
      return;
    }
    const status = str(obj(req.body)["status"]);
    if (status && !["authorized", "paused", "cancelled", "pending"].includes(status)) {
      res.status(400).json({ message: "invalid status" });
      return;
    }
    if (status) found.status = status;
    res.json(found);
  });

  router.get("/v1/payments/:id", (req, res) => {
    const found = state.mpPayments.get(req.params.id);
    if (!found) {
      res.status(404).json({ message: "payment not found", error: "not_found", status: 404 });
      return;
    }
    res.json(found);
  });

  return router;
}

export function createMpPayment(
  state: FakeState,
  input: { preapprovalId: string; status: string; amount: number; currency?: string | undefined },
): MpPayment {
  const id = state.nextId("mp_pay");
  const payment: MpPayment = {
    id,
    status: input.status,
    preapproval_id: input.preapprovalId,
    transaction_amount: input.amount,
    currency_id: input.currency ?? "ARS",
    date_created: new Date().toISOString(),
  };
  state.mpPayments.set(id, payment);
  return payment;
}

export const MP_WEBHOOK_SECRET = TEST_KEYS.mercadopagoWebhookSecret;
