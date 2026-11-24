import { randomUUID } from "node:crypto";
import { Router } from "express";
import { isAllowedWebhookUrl, requireBearer } from "../http.js";
import type { SimDelivery, SimWebhookEvent } from "../mp-sim.js";
import { TEST_KEYS } from "../services.js";
import { signMercadoPagoWebhook } from "../signing.js";
import type { FakeState } from "../state.js";

/**
 * Fake de Mercado Pago (D43): Checkout Pro y suscripciones. La logica vive en `mp-sim.ts` (sin servidor); aca solo se
 * conecta con Express. Rutas bajo `/mercadopago` (las que llama el cliente de la API): `POST/GET/PUT /preapproval`,
 * `POST/GET/PUT /checkout/preferences`, `GET /v1/payments/:id`, `GET /v1/payments/search`, `GET /authorized_payments/:id`.
 * Los pagos, las acreditaciones y los webhooks se manejan desde `/__control/mercadopago/*` (ver control.ts).
 */
export function mercadoPagoRouter(state: FakeState): Router {
  const router = Router();
  router.use(requireBearer);
  router.use((req, res, next) => {
    const result = state.mp.provider(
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
  return router;
}

export const MP_WEBHOOK_SECRET = TEST_KEYS.mercadopagoWebhookSecret;

export interface MpWebhookInput {
  type: string;
  dataId: string;
  action?: string | undefined;
  requestId?: string | undefined;
  ts?: string | undefined;
  invalidSignature?: boolean | undefined;
}

/** Headers y cuerpo de una notificacion de Mercado Pago, firmados con la clave de prueba (o una mala a pedido). */
export function buildMpWebhook(state: FakeState, input: MpWebhookInput) {
  const requestId = input.requestId ?? randomUUID();
  const ts = input.ts ?? String(Date.now());
  const secret = input.invalidSignature === true ? "wrong-secret" : MP_WEBHOOK_SECRET;
  const headers = {
    "content-type": "application/json",
    "x-request-id": requestId,
    "x-signature": signMercadoPagoWebhook(secret, input.dataId, requestId, ts),
  };
  const body = {
    id: Number(state.nextId("mp_evt").split("_").pop()),
    live_mode: false,
    type: input.type,
    action: input.action ?? (input.type === "payment" ? "payment.created" : "updated"),
    api_version: "v1",
    date_created: new Date().toISOString(),
    user_id: "fake-user",
    data: { id: input.dataId },
  };
  return { headers, body };
}

/** Entrega un webhook a una URL permitida y lo registra en `state.mpWebhooks`. Nunca lanza. */
export async function postMpWebhook(
  state: FakeState,
  url: string,
  built: ReturnType<typeof buildMpWebhook>,
): Promise<SimDelivery> {
  const delivery = {
    url,
    status: null as number | null,
    error: null as string | null,
    headers: built.headers,
    body: built.body,
  };
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: built.headers,
      body: JSON.stringify(built.body),
    });
    delivery.status = response.status;
  } catch (error) {
    delivery.error = error instanceof Error ? error.message : "delivery failed";
  }
  state.mpWebhooks.push(delivery);
  return { delivered: delivery.error === null, status: delivery.status, error: delivery.error };
}

/**
 * Webhook que el simulador emite al cambiar un pago o una preaprobacion: va a la `notification_url` del objeto (la que
 * mando la API) o al override de `/__control/mercadopago/settings`, con `data.id` y `type` en la query como hace Mercado
 * Pago. Solo hacia hosts permitidos (loopback y servicios del Compose); sin URL valida queda registrado como no entregado.
 */
export async function deliverMpEvent(
  state: FakeState,
  event: SimWebhookEvent,
): Promise<SimDelivery> {
  const built = buildMpWebhook(state, {
    type: event.type,
    dataId: event.dataId,
    action: event.action,
  });
  const target = event.notificationUrl;
  if (target === null || !isAllowedWebhookUrl(target)) {
    const error = target === null ? "no notification_url" : "notification_url not allowed";
    state.mpWebhooks.push({
      url: target ?? "",
      status: null,
      error,
      headers: built.headers,
      body: built.body,
    });
    return { delivered: false, status: null, error };
  }
  const url = new URL(target);
  url.searchParams.set("data.id", event.dataId);
  url.searchParams.set("type", event.type);
  return postMpWebhook(state, url.toString(), built);
}
