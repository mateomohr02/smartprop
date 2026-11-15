import { Router } from "express";
import { obj, requireBearer, str } from "../http.js";
import type { FakeState } from "../state.js";

export interface MailpitRelay {
  /** URL base de Mailpit (`http://mailpit:8025`): el relevo hace `POST <url>/api/v1/send`. */
  url: string;
  fetchImpl?: typeof fetch;
}

/** `"Nombre" <direccion>` o `direccion` -> el formato de la API de envio de Mailpit. */
export function parseAddress(raw: string): { Email: string; Name?: string } {
  const match = /^\s*(?:"?([^"<]*?)"?\s*)?<([^<>\s]+)>\s*$/.exec(raw);
  if (!match) return { Email: raw.trim() };
  const name = match[1]?.trim();
  return name ? { Email: match[2]!, Name: name } : { Email: match[2]! };
}

/** Reenvia un email aceptado a Mailpit. Devuelve `true` si Mailpit lo recibio. */
async function relayToMailpit(
  relay: MailpitRelay,
  email: {
    from: string;
    to: string[];
    replyTo: string | undefined;
    subject: string;
    html: string;
    text: string;
  },
): Promise<boolean> {
  const doFetch = relay.fetchImpl ?? fetch;
  const payload: Record<string, unknown> = {
    From: parseAddress(email.from),
    To: email.to.map(parseAddress),
    Subject: email.subject,
    ...(email.text ? { Text: email.text } : {}),
    ...(email.html ? { HTML: email.html } : {}),
    ...(email.replyTo ? { ReplyTo: [parseAddress(email.replyTo)] } : {}),
  };
  try {
    const response = await doFetch(`${relay.url.replace(/\/+$/, "")}/api/v1/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Fake de Resend: envio de emails y alta/verificacion de dominios (un dominio por inmobiliaria).
 * Los emails enviados se inspeccionan en `/__inspect/resend/emails`. Con `mailpit`, ademas se reenvian a Mailpit
 * (E2E-01 lee los correos de ahi). Como Resend, respeta `Idempotency-Key`: la misma clave con el mismo cuerpo devuelve
 * el mismo id sin reenviar; con otro cuerpo, 409.
 */
export function resendRouter(state: FakeState, mailpit?: MailpitRelay): Router {
  const router = Router();
  router.use(requireBearer);

  router.post("/emails", async (req, res) => {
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
    const html = str(body["html"]) ?? "";
    const text = str(body["text"]) ?? "";
    const replyTo = str(body["reply_to"]);
    const key = str(req.header("Idempotency-Key"));
    const fingerprint = JSON.stringify([from, to, subject, html, text, replyTo ?? null]);
    if (key) {
      const previous = state.emailIdempotency.get(key);
      if (previous) {
        if (previous.fingerprint === fingerprint) {
          res.status(200).json({ id: previous.id });
        } else {
          res.status(409).json({
            name: "invalid_idempotent_request",
            message: "Same idempotency key used with a different request payload",
          });
        }
        return;
      }
    }
    if (mailpit && !(await relayToMailpit(mailpit, { from, to, replyTo, subject, html, text }))) {
      // Nada se registro ni se guardo la clave: el reintento del worker vuelve a intentar el relevo.
      res.status(502).json({ name: "relay_error", message: "Mailpit did not accept the email" });
      return;
    }
    const id = state.nextId("email");
    state.emails.push({ id, from, to, subject, html, text, receivedAt: new Date().toISOString() });
    if (key) state.emailIdempotency.set(key, { id, fingerprint });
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

  // Lista de dominios (como la API real: `{ data: [...] }`); la usa el script `onboard` para leer el estado.
  router.get("/domains", (_req, res) => {
    res.json({ data: [...state.resendDomains.values()] });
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
