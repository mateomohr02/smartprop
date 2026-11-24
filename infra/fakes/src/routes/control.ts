import { Router } from "express";
import { isAllowedWebhookUrl, obj, str } from "../http.js";
import { isServiceName } from "../services.js";
import type { FakeState } from "../state.js";
import { buildMpWebhook, postMpWebhook } from "./mercadopago.js";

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
        mpPreferences: state.mp.preferences.size,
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

  // Mercado Pago (D43): pagos, acreditaciones, preaprobaciones y ajustes del simulador. El detalle de cada ruta esta en
  // `mp-sim.ts` (`control`) y en el README de este paquete. Los endpoints fijos de abajo van ANTES de este comodin.
  // Emitir un webhook a medida { type, dataId, url?, action?, invalidSignature? }: sin `url` no envia nada y devuelve
  // headers y body listos para usar en una prueba.
  router.post("/__control/mercadopago/webhook", async (req, res) => {
    const input = obj(req.body);
    const type = str(input["type"]) ?? "payment";
    const dataId = str(input["dataId"]);
    if (!dataId) {
      res.status(400).json({ error: "dataId required" });
      return;
    }
    const built = buildMpWebhook(state, {
      type,
      dataId,
      action: str(input["action"]),
      requestId: str(input["requestId"]),
      ts: str(input["ts"]),
      invalidSignature: input["invalidSignature"] === true,
    });
    const url = str(input["url"]);
    if (!url) {
      res.json({ delivered: false, headers: built.headers, body: built.body });
      return;
    }
    if (!isAllowedWebhookUrl(url)) {
      res.status(400).json({ error: "url must be http(s) to loopback or a compose service host" });
      return;
    }
    const delivery = await postMpWebhook(state, url, built);
    res.json({ ...delivery, headers: built.headers, body: built.body });
  });

  router.use("/__control/mercadopago", async (req, res, next) => {
    const result = await state.mp.control(
      req.method,
      req.path,
      new URL(req.originalUrl, "http://fake").searchParams,
      req.body as unknown,
    );
    if (result === null) {
      next();
      return;
    }
    res.status(result.status).json(result.body);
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
    res.json({ ...state.mp.snapshot(), webhooks: state.mpWebhooks });
  });
  // Lo que llego por `PUT /preapproval/{id}` (monto, cancelacion): `?preapprovalId=` filtra por una.
  router.get("/__inspect/mercadopago/preapproval-updates", (req, res) => {
    res.json({ updates: state.mp.updatesOf(str(req.query["preapprovalId"]) ?? null) });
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
