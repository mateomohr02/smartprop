import { URLS } from "../environment";

/**
 * Cliente de prueba del SIMULADOR de Mercado Pago del servidor de fakes (D43): `<fakes>/__control/mercadopago/*` (pagar,
 * acreditar, rechazar, reembolsar, ajustar monto, cancelar por el proveedor, apagar webhooks) y `<fakes>/__inspect/mercadopago/*`.
 * Es lo que en produccion hace la persona en la pagina de Mercado Pago o el propio Mercado Pago: la API de SmartProp nunca
 * recibe el resultado por aca, solo por el webhook firmado o por su propia consulta al pago. Nada sale a internet.
 */

const CONTROL = `${URLS.fakes}/__control/mercadopago`;
const INSPECT = `${URLS.fakes}/__inspect/mercadopago`;

export type PayOutcome = "approved" | "rejected" | "pending" | "in_process";

export interface SimResult<T = Record<string, unknown>> {
  readonly status: number;
  readonly body: T;
}

/** Entrega de un webhook que el simulador quiso emitir (`delivered` = la API respondio; `status` = su codigo HTTP). */
export interface SimWebhook {
  readonly type: string;
  readonly action: string;
  readonly dataId: string;
  readonly skipped: boolean;
  readonly delivered: boolean;
  readonly status: number | null;
}

export interface SimPayment {
  readonly id: string;
  readonly status: string;
  readonly transaction_amount: number;
  readonly external_reference: string | null;
  readonly payment_type_id?: string;
  readonly preference_id?: string | null;
}

export interface SimPreference {
  readonly id: string;
  readonly external_reference: string;
  readonly init_point: string;
  readonly notification_url?: string | null;
  readonly expires?: boolean;
  readonly date_of_expiration?: string | null;
  readonly items?: ReadonlyArray<{ unit_price: number }>;
}

export interface SimPreapproval {
  readonly id: string;
  readonly status: string;
  readonly external_reference: string;
  readonly init_point?: string;
  readonly auto_recurring: {
    readonly frequency: number;
    readonly frequency_type: string;
    readonly transaction_amount: number;
  };
}

async function send<T>(method: string, url: string, body?: unknown): Promise<SimResult<T>> {
  const response = await fetch(url, {
    method,
    headers: { "content-type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return { status: response.status, body: parsed as T };
}

const ok = <T>(result: SimResult<T>, what: string): T => {
  if (result.status < 200 || result.status >= 300) {
    throw new Error(
      `Simulador de Mercado Pago: ${what} -> ${result.status} ${JSON.stringify(result.body)}`,
    );
  }
  return result.body;
};

export const sim = {
  /** Prende o apaga TODOS los webhooks del simulador (apagados, solo concilia el cron `billing-pending-poll`). */
  async setWebhooks(enabled: boolean): Promise<void> {
    ok(await send("POST", `${CONTROL}/settings`, { webhooks: enabled }), "settings");
  },

  async settings(): Promise<{ webhooks: boolean; webhookUrl: string | null }> {
    return ok(await send("GET", `${CONTROL}/settings`), "settings");
  },

  async preferences(externalReference: string): Promise<SimPreference[]> {
    const query = new URLSearchParams({ externalReference });
    return ok(
      await send<{ preferences: SimPreference[] }>(
        "GET",
        `${CONTROL}/preferences?${query.toString()}`,
      ),
      "preferences",
    ).preferences;
  },

  /** La preferencia del cobro (`chg:<id>`): hay una sola por cobro. */
  async preferenceOfCharge(chargeId: string): Promise<SimPreference> {
    const found = await sim.preferences(`chg:${chargeId}`);
    if (found.length !== 1) {
      throw new Error(`Se esperaba 1 preferencia para el cobro y hay ${String(found.length)}`);
    }
    return found[0]!;
  },

  async preapprovals(externalReference?: string): Promise<SimPreapproval[]> {
    const query = new URLSearchParams(externalReference ? { externalReference } : {});
    return ok(
      await send<{ preapprovals: SimPreapproval[] }>(
        "GET",
        `${CONTROL}/preapprovals?${query.toString()}`,
      ),
      "preapprovals",
    ).preapprovals;
  },

  async payments(externalReference: string): Promise<SimPayment[]> {
    const query = new URLSearchParams({ externalReference });
    return ok(
      await send<{ payments: SimPayment[] }>("GET", `${CONTROL}/payments?${query.toString()}`),
      "payments",
    ).payments;
  },

  /** Paga el link del cobro (Checkout Pro). `outcome: "pending"` es un ticket (Rapipago) sin acreditar. */
  async payPreference(
    preferenceId: string,
    body: { outcome?: PayOutcome; amountMinor?: number; webhook?: boolean } = {},
  ): Promise<SimResult<{ payment: SimPayment; webhooks: SimWebhook[] }>> {
    return send("POST", `${CONTROL}/preferences/${preferenceId}/pay`, body);
  },

  /** Cobro de una preaprobacion; aprobado autoriza una preaprobacion `pending` (el primer pago del alta). */
  async payPreapproval(
    preapprovalId: string,
    body: { outcome?: PayOutcome; amountMinor?: number; webhook?: boolean } = {},
  ): Promise<SimResult<{ payment: SimPayment; webhooks: SimWebhook[] }>> {
    return send("POST", `${CONTROL}/preapprovals/${preapprovalId}/pay`, body);
  },

  async accredit(paymentId: string, body: { webhook?: boolean } = {}): Promise<SimResult> {
    return send("POST", `${CONTROL}/payments/${paymentId}/approve`, body);
  },

  async reject(paymentId: string, body: { webhook?: boolean } = {}): Promise<SimResult> {
    return send("POST", `${CONTROL}/payments/${paymentId}/reject`, body);
  },

  async refund(paymentId: string, body: { webhook?: boolean } = {}): Promise<SimResult> {
    return send("POST", `${CONTROL}/payments/${paymentId}/refund`, body);
  },

  /** Cambia el monto del pago SIN webhook (el monto que luego consulta la API). */
  async setPaymentAmount(paymentId: string, amountMinor: number): Promise<SimResult> {
    return send("POST", `${CONTROL}/payments/${paymentId}/amount`, { amountMinor });
  },

  /** `count` cuotas rechazadas y luego la baja de la preaprobacion por Mercado Pago (D43.7: 3 cuotas). */
  async rejectInstallments(
    preapprovalId: string,
    body: { count?: number; webhook?: boolean } = {},
  ): Promise<SimResult> {
    return send("POST", `${CONTROL}/preapprovals/${preapprovalId}/reject-installments`, body);
  },

  async cancelByProvider(
    preapprovalId: string,
    body: { webhook?: boolean } = {},
  ): Promise<SimResult> {
    return send("POST", `${CONTROL}/preapprovals/${preapprovalId}/cancel-by-provider`, body);
  },

  /** Lo que la API mando por `PUT /preapproval/{id}` (monto tras un upgrade, cancelaciones). */
  async preapprovalUpdates(
    preapprovalId: string,
  ): Promise<Array<{ at: string; preapprovalId: string; body: Record<string, unknown> }>> {
    const query = new URLSearchParams({ preapprovalId });
    return ok(
      await send<{
        updates: Array<{ at: string; preapprovalId: string; body: Record<string, unknown> }>;
      }>("GET", `${INSPECT}/preapproval-updates?${query.toString()}`),
      "preapproval-updates",
    ).updates;
  },
};
