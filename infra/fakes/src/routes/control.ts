import { randomUUID } from "node:crypto";
import { Router } from "express";
import { isAllowedWebhookUrl, obj, str } from "../http.js";
import { isServiceName } from "../services.js";
import { signMercadoPagoWebhook } from "../signing.js";
import type { FakeState } from "../state.js";
import { createMpPayment, MP_WEBHOOK_SECRET } from "./mercadopago.js";

/**
 * Endpoints de control (`/__control`) e inspeccion (`/__inspect`) para las pruebas.
 * Nunca forman parte de la API de ningun servicio real.
 */
export function controlRouter(state: FakeState): Router {
  const router = Router();

  router.post("/__control/reset", (_req, res) => {
    state.reset();
    res.json({ ok: true });
  });

  router.get("/__control/state", (_req, res) => {
    res.json({
      faults: state.faults,
      latencyMs: state.latencyMs,
      counts: {
        mpPreapprovals: state.mpPreapprovals.size,
        mpPayments: state.mpPayments.size,
        vercelProjects: state.vercelProjects.size,
        vercelDomains: state.vercelDomains.size,
        cloudinaryUploads: state.cloudinaryUploads.length,
        emails: state.emails.length,
        resendDomains: state.resendDomains.size,
      },
    });
  });

  // Inyectar fallos: { service, status, times?, pathContains?, body? }
  router.post("/__control/faults", (req, res) => {
    const body = obj(req.body);
    const service = str(body["service"]);
    const status = Number(body["status"]);
    if (
      !service ||
      !isServiceName(service) ||
      !Number.isInteger(status) ||
      status < 400 ||
      status > 599
    ) {
      res.status(400).json({ error: "service (known) and status (400-599) required" });
      return;
    }
    const times = body["times"] === undefined ? null : Number(body["times"]);
    state.faults.push({
      service,
      status,
      remaining: times,
      pathContains: str(body["pathContains"]),
      body: body["body"],
    });
    res.status(201).json({ faults: state.faults.length });
  });

  router.delete("/__control/faults", (_req, res) => {
    state.faults = [];
    res.json({ ok: true });
  });

  // Latencia: { service, ms } (ms = 0 la quita)
  router.post("/__control/latency", (req, res) => {
    const body = obj(req.body);
    const service = str(body["service"]);
    const ms = Number(body["ms"]);
    if (!service || !isServiceName(service) || !Number.isFinite(ms) || ms < 0 || ms > 30000) {
      res.status(400).json({ error: "service (known) and ms (0-30000) required" });
      return;
    }
    if (ms === 0) delete state.latencyMs[service];
    else state.latencyMs[service] = ms;
    res.json({ ok: true });
  });

  // Mercado Pago: crear un pago de una suscripcion { preapprovalId, status, amount, currency? }
  router.post("/__control/mercadopago/payments", (req, res) => {
    const body = obj(req.body);
    const preapprovalId = str(body["preapprovalId"]);
    const status = str(body["status"]);
    const amount = Number(body["amount"]);
    if (
      !preapprovalId ||
      !status ||
      !Number.isFinite(amount) ||
      !state.mpPreapprovals.has(preapprovalId)
    ) {
      res.status(400).json({ error: "known preapprovalId, status and amount required" });
      return;
    }
    res
      .status(201)
      .json(
        createMpPayment(state, { preapprovalId, status, amount, currency: str(body["currency"]) }),
      );
  });

  // Mercado Pago: emitir un webhook firmado { type, dataId, url?, action?, invalidSignature? }
  // Sin `url` no envia nada: devuelve headers y body listos para usar en una prueba.
  router.post("/__control/mercadopago/webhook", async (req, res) => {
    const input = obj(req.body);
    const type = str(input["type"]) ?? "payment";
    const dataId = str(input["dataId"]);
    if (!dataId) {
      res.status(400).json({ error: "dataId required" });
      return;
    }
    const requestId = str(input["requestId"]) ?? randomUUID();
    const ts = str(input["ts"]) ?? String(Date.now());
    const secret = input["invalidSignature"] === true ? "wrong-secret" : MP_WEBHOOK_SECRET;
    const headers = {
      "content-type": "application/json",
      "x-request-id": requestId,
      "x-signature": signMercadoPagoWebhook(secret, dataId, requestId, ts),
    };
    const payload = {
      id: Number(state.nextId("mp_evt").split("_").pop()),
      live_mode: false,
      type,
      action: str(input["action"]) ?? (type === "payment" ? "payment.created" : "updated"),
      api_version: "v1",
      date_created: new Date().toISOString(),
      user_id: "fake-user",
      data: { id: dataId },
    };
    const url = str(input["url"]);
    if (!url) {
      res.json({ delivered: false, headers, body: payload });
      return;
    }
    if (!isAllowedWebhookUrl(url)) {
      res.status(400).json({ error: "url must be http(s) to loopback or a compose service host" });
      return;
    }
    const delivery = {
      url,
      status: null as number | null,
      error: null as string | null,
      headers,
      body: payload,
    };
    try {
      const response = await fetch(url, { method: "POST", headers, body: JSON.stringify(payload) });
      delivery.status = response.status;
    } catch (error) {
      delivery.error = error instanceof Error ? error.message : "delivery failed";
    }
    state.mpWebhooks.push(delivery);
    res.json({
      delivered: delivery.error === null,
      status: delivery.status,
      error: delivery.error,
      headers,
      body: payload,
    });
  });

  // Vercel: simula que el DNS del dominio ya propago
  router.post("/__control/vercel/domains/:domain/verified", (req, res) => {
    const domain = state.vercelDomains.get(req.params.domain);
    if (!domain) {
      res.status(404).json({ error: "domain not found" });
      return;
    }
    domain.verified = true;
    res.json(domain);
  });

  // Resend: fija el estado de un dominio { status }
  router.post("/__control/resend/domains/:id/status", (req, res) => {
    const domain = state.resendDomains.get(req.params.id);
    const status = str(obj(req.body)["status"]);
    if (!domain || !status || !["not_started", "pending", "verified", "failed"].includes(status)) {
      res.status(400).json({ error: "known domain id and valid status required" });
      return;
    }
    domain.status = status as typeof domain.status;
    res.json(domain);
  });

  router.get("/__inspect/resend/emails", (req, res) => {
    const to = str(req.query["to"]);
    res.json({ emails: state.emails.filter((e) => !to || e.to.includes(to)) });
  });
  // Modo de carpetas de la cuenta de Cloudinary: { mode: "fixed" | "dynamic" }
  router.post("/__control/cloudinary/folder-mode", (req, res) => {
    const mode = str(obj(req.body)["mode"]);
    if (mode !== "fixed" && mode !== "dynamic") {
      res.status(400).json({ error: "mode must be fixed or dynamic" });
      return;
    }
    state.cloudinaryFolderMode = mode;
    res.json({ mode });
  });
  router.get("/__inspect/cloudinary", (_req, res) => {
    res.json({
      uploads: state.cloudinaryUploads,
      rejected: state.cloudinaryRejected,
      destroyed: state.cloudinaryDestroyed,
      lookups: state.cloudinaryLookups,
      folderMode: state.cloudinaryFolderMode,
    });
  });
  router.get("/__inspect/mercadopago", (_req, res) => {
    res.json({
      preapprovals: [...state.mpPreapprovals.values()],
      payments: [...state.mpPayments.values()],
      webhooks: state.mpWebhooks,
    });
  });
  router.get("/__inspect/vercel", (_req, res) => {
    res.json({
      projects: [...state.vercelProjects.values()],
      domains: [...state.vercelDomains.values()],
      deployments: [...state.vercelDeployments.values()],
    });
  });
  router.get("/__inspect/requests", (_req, res) => {
    res.json({ requests: state.requestLog });
  });

  return router;
}
