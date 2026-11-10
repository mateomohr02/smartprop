import { Router } from "express";
import { obj, requireBearer, str } from "../http.js";
import type { FakeState } from "../state.js";

/**
 * Fake de Resend: envio de emails y alta/verificacion de dominios (un dominio por inmobiliaria).
 * Los emails enviados se inspeccionan en `/__inspect/resend/emails`.
 */
export function resendRouter(state: FakeState): Router {
  const router = Router();
  router.use(requireBearer);

  router.post("/emails", (req, res) => {
    const body = obj(req.body);
    const from = str(body["from"]);
    const subject = str(body["subject"]);
    const to = Array.isArray(body["to"])
      ? body["to"].map(String)
      : str(body["to"])
        ? [String(body["to"])]
        : [];
    if (!from || !subject || to.length === 0) {
      res
        .status(422)
        .json({ name: "validation_error", message: "from, to and subject are required" });
      return;
    }
    const id = state.nextId("email");
    state.emails.push({
      id,
      from,
      to,
      subject,
      html: str(body["html"]) ?? "",
      text: str(body["text"]) ?? "",
      receivedAt: new Date().toISOString(),
    });
    res.status(200).json({ id });
  });

  router.post("/domains", (req, res) => {
    const name = str(obj(req.body)["name"]);
    if (!name) {
      res.status(422).json({ name: "validation_error", message: "name required" });
      return;
    }
    if ([...state.resendDomains.values()].some((d) => d.name === name)) {
      res.status(409).json({ name: "invalid_parameter", message: "domain already registered" });
      return;
    }
    const id = state.nextId("dom");
    state.resendDomains.set(id, { id, name, status: "not_started" });
    res.status(201).json({
      id,
      name,
      status: "not_started",
      records: [
        { record: "SPF", type: "TXT", name: "send", value: "v=spf1 include:fake.resend.test ~all" },
        { record: "DKIM", type: "TXT", name: "resend._domainkey", value: "p=FAKEDKIMKEY" },
      ],
    });
  });

  router.get("/domains/:id", (req, res) => {
    const found = state.resendDomains.get(req.params.id);
    if (!found) {
      res.status(404).json({ name: "not_found", message: "domain not found" });
      return;
    }
    res.json(found);
  });

  router.post("/domains/:id/verify", (req, res) => {
    const found = state.resendDomains.get(req.params.id);
    if (!found) {
      res.status(404).json({ name: "not_found", message: "domain not found" });
      return;
    }
    if (found.status === "not_started") found.status = "pending";
    res.json({ object: "domain", id: found.id });
  });

  return router;
}
