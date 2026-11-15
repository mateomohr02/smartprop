import { createHmac } from "node:crypto";
import pg from "pg";
import { DemoError, portsFor, urlsFor } from "./config.js";
import { dbUrls, type DemoState } from "./state.js";

/**
 * `pnpm demo pay <norte|sur> [--rejected]`: simula que el cliente PAGO en la pagina de Mercado Pago despues de
 * "Contratar" en el panel. Crea el pago en el Mercado Pago de la demo y manda a la API el webhook FIRMADO (la API lo
 * consulta a ese servidor antes de cambiar nada: un pago rechazado solo se registra). Nada se cobra.
 */
export async function simulatePayment(
  state: DemoState,
  key: "norte" | "sur",
  status: "approved" | "rejected",
): Promise<string[]> {
  const u = urlsFor(state.portBase);
  const p = portsFor(state.portBase);
  const db = new pg.Client({ connectionString: dbUrls(state, p.postgres).migrator });
  await db.connect();
  try {
    const sub = await db.query<{ id: string }>(
      `SELECT "id" FROM "Subscription" WHERE "tenantId" = $1`,
      [state.tenants[key].id],
    );
    const row = sub.rows[0];
    if (!row) throw new DemoError("La inmobiliaria no tiene suscripcion");
    const pending = (await (await fetch(`${u.mp}/__demo/pending`)).json()) as {
      preapprovals: { id: string; external_reference: string; amount: number }[];
    };
    const pre = pending.preapprovals.filter((x) => x.external_reference === `sub:${row.id}`).at(-1);
    if (!pre) {
      throw new DemoError(
        "No hay un checkout pendiente de esa inmobiliaria: primero 'Contratar' un plan en el panel (Suscripcion).",
      );
    }
    const created = await fetch(`${u.mp}/__demo/pay`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ preapprovalId: pre.id, status }),
    });
    const payment = (await created.json()) as { paymentId: string };
    // Firma de Mercado Pago: HMAC-SHA256 del manifiesto `id:<data.id>;request-id:<x-request-id>;ts:<ts>;`.
    const requestId = `demo-${Date.now().toString(36)}`;
    const ts = String(Math.floor(Date.now() / 1000));
    const v1 = createHmac("sha256", state.secrets.mpWebhook)
      .update(`id:${payment.paymentId};request-id:${requestId};ts:${ts};`)
      .digest("hex");
    const hook = await fetch(`${u.api}/api/v1/webhooks/mercadopago?data.id=${payment.paymentId}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-request-id": requestId,
        "x-signature": `ts=${ts},v1=${v1}`,
      },
      body: JSON.stringify({
        type: "payment",
        action: "payment.updated",
        live_mode: false,
        data: { id: payment.paymentId },
      }),
    });
    const after = await db.query<{ tenant: string; sub: string; plan: string; end: string }>(
      `SELECT t."status" AS tenant, s."status" AS sub, p."slug" AS plan, s."currentPeriodEnd"::text AS "end"
       FROM "Subscription" s JOIN "Tenant" t ON t."id" = s."tenantId" JOIN "Plan" p ON p."id" = s."planId" WHERE s."tenantId" = $1`,
      [state.tenants[key].id],
    );
    const a = after.rows[0];
    return [
      `Pago ${status === "approved" ? "aprobado" : "rechazado"} de ${String(pre.amount)} ARS (preaprobacion ${pre.id}); webhook -> API: HTTP ${String(hook.status)}`,
      a
        ? `Ahora: inmobiliaria ${a.tenant}, suscripcion ${a.sub}, plan ${a.plan}, cubierta hasta ${a.end}`
        : "",
    ].filter((l) => l !== "");
  } finally {
    await db.end();
  }
}
