/**
 * Simulador de Mercado Pago (D43.9): el nucleo, SIN servidor ni red. Habla las formas de respuesta que espera el cliente
 * HTTP real de la API (`HttpMercadoPagoClient`) y guarda todo en memoria:
 *   - Checkout Pro: preferencias (crear, consultar, vencer) y pagos con `external_reference` `chg:<id>`;
 *   - Suscripciones: preaprobaciones (frecuencia segun ciclo, monto, cancelacion), cobros recurrentes y su cancelacion
 *     por parte de Mercado Pago (3 cuotas rechazadas);
 *   - pagos `pending` (medio offline tipo Rapipago) que pasan a `approved` o `rejected` despues;
 *   - busqueda de pagos por `external_reference`.
 * Cada cambio de un pago o una preaprobacion emite un webhook por la funcion `deliver` que inyecta el anfitrion (el
 * anfitrion lo firma y lo entrega; este archivo no tiene criptografia ni red). Un webhook se puede omitir (global o por
 * llamada) para probar que el cron `billing-pending-poll` concilia sin el.
 *
 * Los `init_point` llevan SIEMPRE un host de Mercado Pago (`https://www.mercadopago.com.ar/...`): el cliente real de la API
 * rechaza cualquier otro. Los endpoints de control (`control()`) son solo del simulador: nunca existen en la API real.
 *
 * Este archivo es IDENTICO en `infra/fakes/src/mp-sim.ts` y `scripts/demo/src/mp-sim.ts` (cada paquete tiene su `rootDir` y
 * no puede importar del otro); una prueba de la demo falla si se desincronizan. Se edita en `infra/fakes` y se copia.
 */

export type JsonObject = Record<string, unknown>;

export interface SimResponse {
  status: number;
  body: unknown;
}

export type SimWebhookType =
  "payment" | "subscription_authorized_payment" | "subscription_preapproval";

export interface SimWebhookEvent {
  type: SimWebhookType;
  /** `payment.created`, `payment.updated`, `created`, `updated`. */
  action: string;
  dataId: string;
  /** `notification_url` del objeto de origen (o el override de `settings`); `null` si no tiene. */
  notificationUrl: string | null;
}

export interface SimDelivery {
  delivered: boolean;
  status: number | null;
  error: string | null;
}

export type SimDeliver = (event: SimWebhookEvent) => Promise<SimDelivery>;

/** Que paso con cada webhook de una operacion (se devuelve en las respuestas de control y en `inspect`). */
export interface SimWebhookRecord extends SimDelivery {
  type: SimWebhookType;
  action: string;
  dataId: string;
  /** `true` si no se envio (webhooks apagados o `webhook: false` en la llamada). */
  skipped: boolean;
  at: string;
}

export interface MpPreference {
  id: string;
  init_point: string;
  sandbox_init_point: string;
  date_created: string;
  [key: string]: unknown;
}
export interface MpPreapproval {
  id: string;
  status: string;
  [key: string]: unknown;
}
export interface MpPayment {
  id: string;
  status: string;
  status_detail: string;
  payment_method_id: string;
  payment_type_id: string;
  preapproval_id: string | null;
  preference_id: string | null;
  transaction_amount: number;
  currency_id: string;
  external_reference: string | null;
  date_created: string;
  date_approved: string | null;
  date_last_updated: string;
  [key: string]: unknown;
}
export interface MpAuthorizedPayment {
  id: string;
  preapproval_id: string;
  payment_id: string;
  retry_attempt: number;
  date_created: string;
}
export interface MpPreapprovalUpdate {
  at: string;
  preapprovalId: string;
  body: JsonObject;
}

export interface SimulatorOptions {
  now?: () => Date;
  deliver?: SimDeliver;
  /** Prefijo de los ids (`mp_` -> `mp_pre_1`, `mp_pay_1`...). Solo letras, numeros, `_` y `-`. */
  idPrefix?: string;
}

/** Raiz de los links de pago: el host que el cliente real de la API acepta. */
export const CHECKOUT_ORIGIN = "https://www.mercadopago.com.ar";
export const SANDBOX_CHECKOUT_ORIGIN = "https://sandbox.mercadopago.com.ar";
const FREQUENCIES: readonly number[] = [1, 3, 6, 12];
const PREAPPROVAL_STATUSES: readonly string[] = ["authorized", "paused", "cancelled", "pending"];
const OUTCOMES: readonly string[] = ["approved", "rejected", "pending", "in_process"];

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const obj = (value: unknown): JsonObject => (isObject(value) ? value : {});
const str = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;
const reply = (status: number, body: unknown): SimResponse => ({ status, body });
const bad = (error: string, message: string): SimResponse => reply(400, { error, message });
const notFound = (what: string): SimResponse =>
  reply(404, { message: `${what} not found`, error: "not_found", status: 404 });

/** Centavos enteros -> decimal de la API (2 decimales exactos). */
export function minorToDecimal(minor: number): number {
  return Number((minor / 100).toFixed(2));
}

function addMonths(from: Date, months: number): Date {
  const date = new Date(from.getTime());
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return date;
}

export class MercadoPagoSimulator {
  preferences = new Map<string, MpPreference>();
  preapprovals = new Map<string, MpPreapproval>();
  payments = new Map<string, MpPayment>();
  authorizedPayments = new Map<string, MpAuthorizedPayment>();
  /** Todo lo que llego por `PUT /preapproval/{id}` (monto, cancelacion...), en orden. */
  preapprovalUpdates: MpPreapprovalUpdate[] = [];
  /** Todos los webhooks que el simulador quiso emitir (enviados u omitidos). */
  webhookLog: SimWebhookRecord[] = [];
  /** Global: `false` = ningun webhook sale (el cron concilia solo). */
  webhooksEnabled = true;
  /** Si se fija, reemplaza la `notification_url` de cada objeto. */
  webhookUrl: string | null = null;

  private counters: Record<string, number> = {};
  private readonly now: () => Date;
  private readonly deliver: SimDeliver | undefined;
  private readonly idPrefix: string;

  constructor(options: SimulatorOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.deliver = options.deliver;
    this.idPrefix = options.idPrefix ?? "mp_";
  }

  reset(): void {
    this.preferences.clear();
    this.preapprovals.clear();
    this.payments.clear();
    this.authorizedPayments.clear();
    this.preapprovalUpdates = [];
    this.webhookLog = [];
    this.webhooksEnabled = true;
    this.webhookUrl = null;
    this.counters = {};
  }

  private nextId(kind: string): string {
    const n = (this.counters[kind] ?? 0) + 1;
    this.counters[kind] = n;
    return `${this.idPrefix}${kind}_${String(n)}`;
  }

  private iso(): string {
    return this.now().toISOString();
  }

  /** Una preaprobacion "ya contratada" que el anfitrion necesita tener de antemano (la demo la siembra en la base). */
  seedPreapproval(input: {
    id: string;
    status: string;
    amount: number;
    externalReference: string;
    frequency?: number;
  }): MpPreapproval {
    const found = this.preapprovals.get(input.id);
    if (found) return found;
    const created = this.iso();
    const record: MpPreapproval = {
      id: input.id,
      status: input.status,
      external_reference: input.externalReference,
      init_point: `${CHECKOUT_ORIGIN}/subscriptions/checkout?preapproval_id=${input.id}`,
      date_created: created,
      next_payment_date: addMonths(this.now(), input.frequency ?? 1).toISOString(),
      auto_recurring: {
        frequency: input.frequency ?? 1,
        frequency_type: "months",
        transaction_amount: input.amount,
        currency_id: "ARS",
      },
    };
    this.preapprovals.set(input.id, record);
    return record;
  }

  /* ------------------------------------------------------------------------------------------------------
   * API de Mercado Pago (lo que llama el cliente de la API).
   * ---------------------------------------------------------------------------------------------------- */

  /** `null` si la ruta no es de Mercado Pago (el anfitrion responde 404). */
  provider(
    method: string,
    path: string,
    query: URLSearchParams,
    body: unknown,
  ): SimResponse | null {
    if (path === "/preapproval" && method === "POST") return this.createPreapproval(obj(body));
    if (path === "/checkout/preferences" && method === "POST") {
      return this.createPreference(obj(body));
    }
    if (path === "/v1/payments/search" && method === "GET") return this.searchPayments(query);

    const pre = /^\/preapproval\/([^/]+)$/.exec(path);
    if (pre) {
      if (method === "GET") return this.getPreapproval(pre[1]!);
      if (method === "PUT") return this.putPreapproval(pre[1]!, obj(body));
    }
    const pref = /^\/checkout\/preferences\/([^/]+)$/.exec(path);
    if (pref) {
      if (method === "GET") return this.getPreference(pref[1]!);
      if (method === "PUT") return this.putPreference(pref[1]!, obj(body));
    }
    const pay = /^\/v1\/payments\/([^/]+)$/.exec(path);
    if (pay && method === "GET") {
      const found = this.payments.get(pay[1]!);
      return found ? reply(200, found) : notFound("payment");
    }
    const auth = /^\/authorized_payments\/([^/]+)$/.exec(path);
    if (auth && method === "GET") return this.getAuthorizedPayment(auth[1]!);
    return null;
  }

  private createPreapproval(body: JsonObject): SimResponse {
    const recurring = obj(body["auto_recurring"]);
    if (!str(body["payer_email"]) || typeof recurring["transaction_amount"] !== "number") {
      return reply(400, { message: "payer_email and auto_recurring.transaction_amount required" });
    }
    const frequency = recurring["frequency"];
    if (
      frequency !== undefined &&
      (typeof frequency !== "number" ||
        !FREQUENCIES.includes(frequency) ||
        recurring["frequency_type"] !== "months")
    ) {
      return bad("invalid_frequency", "auto_recurring.frequency must be 1, 3, 6 or 12 months");
    }
    const id = this.nextId("pre");
    const record: MpPreapproval = {
      ...body,
      id,
      status: "pending",
      init_point: `${CHECKOUT_ORIGIN}/subscriptions/checkout?preapproval_id=${id}`,
      date_created: this.iso(),
    };
    this.preapprovals.set(id, record);
    return reply(201, record);
  }

  private getPreapproval(id: string): SimResponse {
    const found = this.preapprovals.get(id);
    return found ? reply(200, found) : reply(404, { message: "preapproval not found" });
  }

  private putPreapproval(id: string, body: JsonObject): SimResponse {
    const found = this.preapprovals.get(id);
    if (!found) return reply(404, { message: "preapproval not found" });
    const status = str(body["status"]);
    if (status && !PREAPPROVAL_STATUSES.includes(status)) {
      return reply(400, { message: "invalid status" });
    }
    const recurring = obj(body["auto_recurring"]);
    const amount = recurring["transaction_amount"];
    if (amount !== undefined && (typeof amount !== "number" || !(amount > 0))) {
      return reply(400, { message: "auto_recurring.transaction_amount must be a positive number" });
    }
    // Una preaprobacion cancelada no se modifica (solo se puede volver a cancelar sin efecto).
    if (found.status === "cancelled" && (status !== "cancelled" || amount !== undefined)) {
      return reply(400, { message: "a cancelled preapproval can not be modified" });
    }
    this.preapprovalUpdates.push({ at: this.iso(), preapprovalId: id, body });
    if (status) found.status = status;
    if (amount !== undefined) {
      const current = obj(found["auto_recurring"]);
      found["auto_recurring"] = {
        ...current,
        transaction_amount: amount,
        ...(str(recurring["currency_id"]) ? { currency_id: recurring["currency_id"] } : {}),
      };
    }
    return reply(200, found);
  }

  private createPreference(body: JsonObject): SimResponse {
    const items = Array.isArray(body["items"]) ? body["items"] : [];
    const first = obj(items[0]);
    if (
      items.length === 0 ||
      typeof first["unit_price"] !== "number" ||
      !(first["unit_price"] > 0)
    ) {
      return bad("invalid_items", "items[].unit_price (positive number) required");
    }
    if (!str(body["external_reference"])) {
      return bad("invalid_external_reference", "external_reference required");
    }
    const id = this.nextId("prf");
    const record: MpPreference = {
      ...body,
      id,
      init_point: `${CHECKOUT_ORIGIN}/checkout/v1/redirect?pref_id=${id}`,
      sandbox_init_point: `${SANDBOX_CHECKOUT_ORIGIN}/checkout/v1/redirect?pref_id=${id}`,
      date_created: this.iso(),
    };
    this.preferences.set(id, record);
    return reply(201, record);
  }

  private getPreference(id: string): SimResponse {
    const found = this.preferences.get(id);
    return found ? reply(200, found) : notFound("preference");
  }

  private putPreference(id: string, body: JsonObject): SimResponse {
    const found = this.preferences.get(id);
    if (!found) return notFound("preference");
    for (const key of [
      "expires",
      "expiration_date_to",
      "expiration_date_from",
      "date_of_expiration",
    ]) {
      if (body[key] !== undefined) found[key] = body[key];
    }
    return reply(200, found);
  }

  /** Una preferencia vencida: no se puede pagar (la pagina de Mercado Pago la rechaza). */
  isPreferenceExpired(preference: MpPreference): boolean {
    if (preference["expires"] !== true) return false;
    const limit = str(preference["expiration_date_to"]);
    if (limit === undefined) return false;
    const time = new Date(limit).getTime();
    return !Number.isNaN(time) && this.now().getTime() > time;
  }

  private searchPayments(query: URLSearchParams): SimResponse {
    const reference = query.get("external_reference");
    const since = query.get("begin_date");
    const sinceTime = since && since !== "NOW" ? new Date(since).getTime() : Number.NaN;
    const status = query.get("status");
    let results = [...this.payments.values()];
    if (reference !== null) results = results.filter((p) => p.external_reference === reference);
    if (status) results = results.filter((p) => p.status === status);
    if (!Number.isNaN(sinceTime)) {
      results = results.filter((p) => new Date(p.date_created).getTime() >= sinceTime);
    }
    results.sort((a, b) => a.date_created.localeCompare(b.date_created));
    if (query.get("criteria") === "desc") results.reverse();
    return reply(200, { paging: { total: results.length, limit: 30, offset: 0 }, results });
  }

  private getAuthorizedPayment(id: string): SimResponse {
    const found = this.authorizedPayments.get(id);
    if (!found) return notFound("authorized payment");
    const payment = this.payments.get(found.payment_id);
    const pre = this.preapprovals.get(found.preapproval_id);
    return reply(200, {
      id: found.id,
      preapproval_id: found.preapproval_id,
      type: "recurring",
      status: payment?.status === "approved" ? "processed" : "scheduled",
      retry_attempt: found.retry_attempt,
      transaction_amount: payment?.transaction_amount ?? 0,
      currency_id: payment?.currency_id ?? "ARS",
      external_reference: str(pre?.["external_reference"]) ?? null,
      date_created: found.date_created,
      payment: payment
        ? { id: payment.id, status: payment.status, date_approved: payment.date_approved }
        : null,
    });
  }

  /* ------------------------------------------------------------------------------------------------------
   * Webhooks.
   * ---------------------------------------------------------------------------------------------------- */

  private async emit(
    event: Omit<SimWebhookEvent, "notificationUrl">,
    notificationUrl: unknown,
    skip: boolean,
    into: SimWebhookRecord[],
  ): Promise<void> {
    const at = this.iso();
    let record: SimWebhookRecord;
    if (skip || !this.webhooksEnabled || this.deliver === undefined) {
      record = { ...event, skipped: true, delivered: false, status: null, error: null, at };
    } else {
      const delivery = await this.deliver({
        ...event,
        notificationUrl: this.webhookUrl ?? str(notificationUrl) ?? null,
      });
      record = { ...event, skipped: false, ...delivery, at };
    }
    this.webhookLog.push(record);
    into.push(record);
  }

  /* ------------------------------------------------------------------------------------------------------
   * Pagos del simulador.
   * ---------------------------------------------------------------------------------------------------- */

  private newPayment(input: {
    status: string;
    amount: number;
    externalReference: string | null;
    method: "card" | "ticket";
    preferenceId?: string;
    preapprovalId?: string;
    currency?: string;
  }): MpPayment {
    const id = this.nextId("pay");
    const created = this.iso();
    const detail =
      input.status === "approved"
        ? "accredited"
        : input.status === "rejected"
          ? "cc_rejected_other_reason"
          : input.method === "ticket"
            ? "pending_waiting_payment"
            : "pending_contingency";
    const payment: MpPayment = {
      id,
      status: input.status,
      status_detail: detail,
      payment_method_id: input.method === "ticket" ? "rapipago" : "visa",
      payment_type_id: input.method === "ticket" ? "ticket" : "credit_card",
      preapproval_id: input.preapprovalId ?? null,
      preference_id: input.preferenceId ?? null,
      transaction_amount: input.amount,
      currency_id: input.currency ?? "ARS",
      external_reference: input.externalReference,
      date_created: created,
      date_approved: input.status === "approved" ? created : null,
      date_last_updated: created,
      ...(input.preapprovalId
        ? {
            metadata: { preapproval_id: input.preapprovalId },
            point_of_interaction: { transaction_data: { subscription_id: input.preapprovalId } },
          }
        : {}),
    };
    this.payments.set(id, payment);
    return payment;
  }

  private setPaymentStatus(payment: MpPayment, status: string, detail: string): SimResponse | null {
    const open = payment.status === "pending" || payment.status === "in_process";
    const allowed =
      status === "refunded" ? payment.status === "approved" : open && status !== "pending";
    if (!allowed) {
      return reply(409, {
        error: "invalid_transition",
        message: `payment ${payment.id} is ${payment.status}: it can not become ${status}`,
      });
    }
    payment.status = status;
    payment.status_detail = detail;
    payment.date_last_updated = this.iso();
    if (status === "approved") payment.date_approved = payment.date_last_updated;
    return null;
  }

  /** Un pago aprobado de una preaprobacion pendiente la autoriza (como el checkout de Mercado Pago). */
  private authorizeIfPending(payment: MpPayment): MpPreapproval | null {
    if (payment.status !== "approved" || payment.preapproval_id === null) return null;
    const pre = this.preapprovals.get(payment.preapproval_id);
    if (pre?.status !== "pending") return null;
    pre.status = "authorized";
    const recurring = obj(pre["auto_recurring"]);
    const frequency = typeof recurring["frequency"] === "number" ? recurring["frequency"] : 1;
    pre["next_payment_date"] = addMonths(this.now(), frequency).toISOString();
    return pre;
  }

  private notificationUrlOf(payment: MpPayment): unknown {
    if (payment.preference_id !== null) {
      return this.preferences.get(payment.preference_id)?.["notification_url"];
    }
    if (payment.preapproval_id !== null) {
      return this.preapprovals.get(payment.preapproval_id)?.["notification_url"];
    }
    return undefined;
  }

  /** Un cobro recurrente: cobro autorizado + pago real que lo respalda. */
  private recurringCharge(
    pre: MpPreapproval,
    input: { status: string; amount: number; method: "card" | "ticket"; retry: number },
  ): { payment: MpPayment; authorized: MpAuthorizedPayment } {
    const payment = this.newPayment({
      status: input.status,
      amount: input.amount,
      externalReference: str(pre["external_reference"]) ?? null,
      method: input.method,
      preapprovalId: pre.id,
    });
    const authorized: MpAuthorizedPayment = {
      id: this.nextId("apy"),
      preapproval_id: pre.id,
      payment_id: payment.id,
      retry_attempt: input.retry,
      date_created: payment.date_created,
    };
    this.authorizedPayments.set(authorized.id, authorized);
    return { payment, authorized };
  }

  /* ------------------------------------------------------------------------------------------------------
   * Control (solo del simulador). `path` es relativo a `/__control/mercadopago`.
   * ---------------------------------------------------------------------------------------------------- */

  async control(
    method: string,
    path: string,
    query: URLSearchParams,
    rawBody: unknown,
  ): Promise<SimResponse | null> {
    const body = obj(rawBody);
    const skip = body["webhook"] === false;

    if (path === "/settings") {
      if (method === "GET") return reply(200, this.settings());
      if (method === "POST") return this.updateSettings(body);
      return null;
    }
    if (path === "/payments" && method === "GET") {
      return reply(200, { payments: this.filter([...this.payments.values()], query) });
    }
    if (path === "/preferences" && method === "GET") {
      return reply(200, { preferences: this.filter([...this.preferences.values()], query) });
    }
    if (path === "/preapprovals" && method === "GET") {
      return reply(200, { preapprovals: this.filter([...this.preapprovals.values()], query) });
    }
    if (path === "/payments" && method === "POST") return this.legacyPayment(body);

    const prefPay = /^\/preferences\/([^/]+)\/pay$/.exec(path);
    if (prefPay && method === "POST") return this.payPreference(prefPay[1]!, body, skip);

    const prePay = /^\/preapprovals\/([^/]+)\/pay$/.exec(path);
    if (prePay && method === "POST") return this.payPreapproval(prePay[1]!, body, skip);

    const preStatus = /^\/preapprovals\/([^/]+)\/status$/.exec(path);
    if (preStatus && method === "POST") return this.setPreapprovalStatus(preStatus[1]!, body, skip);

    const preCancel = /^\/preapprovals\/([^/]+)\/cancel-by-provider$/.exec(path);
    if (preCancel && method === "POST") return this.cancelByProvider(preCancel[1]!, 0, skip);

    const preReject = /^\/preapprovals\/([^/]+)\/reject-installments$/.exec(path);
    if (preReject && method === "POST") return this.rejectInstallments(preReject[1]!, body, skip);

    const payAction = /^\/payments\/([^/]+)\/(approve|accredit|reject|cancel|refund|amount)$/.exec(
      path,
    );
    if (payAction && method === "POST") {
      return this.paymentAction(payAction[1]!, payAction[2]!, body, skip);
    }
    return null;
  }

  private filter<T extends JsonObject>(rows: T[], query: URLSearchParams): T[] {
    const status = query.get("status");
    const reference = query.get("externalReference");
    return rows.filter(
      (row) =>
        (status === null || row["status"] === status) &&
        (reference === null || row["external_reference"] === reference),
    );
  }

  settings(): { webhooks: boolean; webhookUrl: string | null } {
    return { webhooks: this.webhooksEnabled, webhookUrl: this.webhookUrl };
  }

  private updateSettings(body: JsonObject): SimResponse {
    if (body["webhooks"] !== undefined && typeof body["webhooks"] !== "boolean") {
      return bad("invalid_settings", "webhooks must be a boolean");
    }
    const url = body["webhookUrl"];
    if (url !== undefined && url !== null && typeof url !== "string") {
      return bad("invalid_settings", "webhookUrl must be a string or null");
    }
    if (typeof body["webhooks"] === "boolean") this.webhooksEnabled = body["webhooks"];
    if (url !== undefined) this.webhookUrl = url === "" ? null : url;
    return reply(200, this.settings());
  }

  /** `POST /payments` de la primera version: un pago de una preaprobacion con el monto TAL CUAL (sin webhook). */
  private legacyPayment(body: JsonObject): SimResponse {
    const preapprovalId = str(body["preapprovalId"]);
    const status = str(body["status"]);
    const amount = Number(body["amount"]);
    const pre = preapprovalId === undefined ? undefined : this.preapprovals.get(preapprovalId);
    if (!pre || !status || !Number.isFinite(amount)) {
      return reply(400, { error: "known preapprovalId, status and amount required" });
    }
    const payment = this.newPayment({
      status,
      amount,
      externalReference: str(pre["external_reference"]) ?? null,
      method: "card",
      preapprovalId: pre.id,
      ...(str(body["currency"]) ? { currency: str(body["currency"])! } : {}),
    });
    return reply(201, payment);
  }

  /** Monto de un cuerpo de control: `amountMinor` (centavos) o `transactionAmount` (decimal, como Mercado Pago). */
  private amountOf(body: JsonObject): number | null | undefined {
    const minor = body["amountMinor"];
    const decimal = body["transactionAmount"];
    if (minor !== undefined) {
      return typeof minor === "number" && Number.isInteger(minor) && minor > 0
        ? minorToDecimal(minor)
        : null;
    }
    if (decimal !== undefined) {
      return typeof decimal === "number" && decimal > 0 ? decimal : null;
    }
    return undefined;
  }

  private outcomeOf(body: JsonObject): { status: string; method: "card" | "ticket" } | null {
    const outcome = body["outcome"] === undefined ? "approved" : str(body["outcome"]);
    if (outcome === undefined || !OUTCOMES.includes(outcome)) return null;
    const requested = body["method"];
    if (requested !== undefined && requested !== "card" && requested !== "ticket") return null;
    // Un pago `pending` es de un medio offline (Rapipago, Pago Facil) salvo que se pida otra cosa.
    const method = requested ?? (outcome === "pending" ? "ticket" : "card");
    return { status: outcome, method };
  }

  private async payPreference(id: string, body: JsonObject, skip: boolean): Promise<SimResponse> {
    const preference = this.preferences.get(id);
    if (!preference) return notFound("preference");
    const outcome = this.outcomeOf(body);
    if (!outcome) {
      return bad("invalid_outcome", "outcome: approved | rejected | pending | in_process");
    }
    if (this.isPreferenceExpired(preference)) {
      return reply(409, { error: "preference_expired", message: "the payment link has expired" });
    }
    const override = this.amountOf(body);
    if (override === null) {
      return bad("invalid_amount", "amountMinor (positive integer) or transactionAmount");
    }
    const items = Array.isArray(preference["items"]) ? preference["items"] : [];
    const total = items.reduce<number>((sum, raw) => {
      const item = obj(raw);
      const price = typeof item["unit_price"] === "number" ? item["unit_price"] : 0;
      const quantity = typeof item["quantity"] === "number" ? item["quantity"] : 1;
      return sum + price * quantity;
    }, 0);
    const payment = this.newPayment({
      status: outcome.status,
      amount: override ?? Number(total.toFixed(2)),
      externalReference: str(preference["external_reference"]) ?? null,
      method: outcome.method,
      preferenceId: id,
    });
    const webhooks: SimWebhookRecord[] = [];
    await this.emit(
      { type: "payment", action: "payment.created", dataId: payment.id },
      preference["notification_url"],
      skip,
      webhooks,
    );
    return reply(201, { payment, webhooks });
  }

  private async payPreapproval(id: string, body: JsonObject, skip: boolean): Promise<SimResponse> {
    const pre = this.preapprovals.get(id);
    if (!pre) return notFound("preapproval");
    const outcome = this.outcomeOf(body);
    if (!outcome) {
      return bad("invalid_outcome", "outcome: approved | rejected | pending | in_process");
    }
    if (pre.status === "cancelled") {
      return reply(409, {
        error: "preapproval_cancelled",
        message: "the preapproval is cancelled",
      });
    }
    const override = this.amountOf(body);
    if (override === null) {
      return bad("invalid_amount", "amountMinor (positive integer) or transactionAmount");
    }
    const recurring = obj(pre["auto_recurring"]);
    const configured =
      typeof recurring["transaction_amount"] === "number" ? recurring["transaction_amount"] : 0;
    const webhooks: SimWebhookRecord[] = [];
    const { payment, authorized } = this.recurringCharge(pre, {
      status: outcome.status,
      amount: override ?? configured,
      method: outcome.method,
      retry: 0,
    });
    const authorizedNow = this.authorizeIfPending(payment);
    await this.emitRecurring(pre, authorized, payment, authorizedNow !== null, skip, webhooks);
    return reply(201, { payment, authorizedPayment: authorized.id, preapproval: pre, webhooks });
  }

  private async emitRecurring(
    pre: MpPreapproval,
    authorized: MpAuthorizedPayment,
    payment: MpPayment,
    preapprovalChanged: boolean,
    skip: boolean,
    into: SimWebhookRecord[],
  ): Promise<void> {
    const url = pre["notification_url"];
    await this.emit(
      { type: "subscription_authorized_payment", action: "created", dataId: authorized.id },
      url,
      skip,
      into,
    );
    await this.emit(
      { type: "payment", action: "payment.created", dataId: payment.id },
      url,
      skip,
      into,
    );
    if (preapprovalChanged) {
      await this.emit(
        { type: "subscription_preapproval", action: "updated", dataId: pre.id },
        url,
        skip,
        into,
      );
    }
  }

  private async setPreapprovalStatus(
    id: string,
    body: JsonObject,
    skip: boolean,
  ): Promise<SimResponse> {
    const pre = this.preapprovals.get(id);
    if (!pre) return notFound("preapproval");
    const status = str(body["status"]);
    if (!status || !PREAPPROVAL_STATUSES.includes(status)) {
      return bad("invalid_status", "status: authorized | paused | cancelled | pending");
    }
    pre.status = status;
    const webhooks: SimWebhookRecord[] = [];
    await this.emit(
      { type: "subscription_preapproval", action: "updated", dataId: id },
      pre["notification_url"],
      skip,
      webhooks,
    );
    return reply(200, { preapproval: pre, webhooks });
  }

  private async cancelByProvider(
    id: string,
    rejected: number,
    skip: boolean,
    prior: SimWebhookRecord[] = [],
  ): Promise<SimResponse> {
    const pre = this.preapprovals.get(id);
    if (!pre) return notFound("preapproval");
    pre.status = "cancelled";
    pre["cancelled_by"] = "mercadopago";
    const webhooks = [...prior];
    await this.emit(
      { type: "subscription_preapproval", action: "updated", dataId: id },
      pre["notification_url"],
      skip,
      webhooks,
    );
    return reply(200, { preapproval: pre, rejectedInstallments: rejected, webhooks });
  }

  /** Mercado Pago da de baja la preaprobacion tras 3 cuotas rechazadas (D43.7). */
  private async rejectInstallments(
    id: string,
    body: JsonObject,
    skip: boolean,
  ): Promise<SimResponse> {
    const pre = this.preapprovals.get(id);
    if (!pre) return notFound("preapproval");
    const count = body["count"] === undefined ? 3 : body["count"];
    if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > 10) {
      return bad("invalid_count", "count: integer between 1 and 10");
    }
    if (pre.status === "cancelled") {
      return reply(409, {
        error: "preapproval_cancelled",
        message: "the preapproval is cancelled",
      });
    }
    const recurring = obj(pre["auto_recurring"]);
    const amount =
      typeof recurring["transaction_amount"] === "number" ? recurring["transaction_amount"] : 0;
    const webhooks: SimWebhookRecord[] = [];
    for (let attempt = 1; attempt <= count; attempt += 1) {
      const { payment, authorized } = this.recurringCharge(pre, {
        status: "rejected",
        amount,
        method: "card",
        retry: attempt,
      });
      await this.emitRecurring(pre, authorized, payment, false, skip, webhooks);
    }
    return this.cancelByProvider(id, count, skip, webhooks);
  }

  private async paymentAction(
    id: string,
    action: string,
    body: JsonObject,
    skip: boolean,
  ): Promise<SimResponse> {
    const payment = this.payments.get(id);
    if (!payment) return notFound("payment");
    let preapprovalChanged: MpPreapproval | null = null;
    if (action === "amount") {
      const amount = this.amountOf(body);
      if (amount === undefined || amount === null) {
        return bad("invalid_amount", "amountMinor (positive integer) or transactionAmount");
      }
      payment.transaction_amount = amount;
      payment.date_last_updated = this.iso();
    } else {
      const target =
        action === "approve" || action === "accredit"
          ? "approved"
          : action === "reject"
            ? "rejected"
            : action === "cancel"
              ? "cancelled"
              : "refunded";
      const detail =
        target === "approved"
          ? "accredited"
          : target === "rejected"
            ? "cc_rejected_other_reason"
            : target === "cancelled"
              ? "expired"
              : "refunded";
      const failure = this.setPaymentStatus(payment, target, str(body["statusDetail"]) ?? detail);
      if (failure) return failure;
      preapprovalChanged = this.authorizeIfPending(payment);
    }
    const webhooks: SimWebhookRecord[] = [];
    // El cambio de monto NO emite webhook por si solo: el siguiente cambio de estado lo hace (o `webhook: true`).
    if (action !== "amount" || body["webhook"] === true) {
      await this.emit(
        { type: "payment", action: "payment.updated", dataId: id },
        this.notificationUrlOf(payment),
        skip,
        webhooks,
      );
    }
    if (preapprovalChanged) {
      await this.emit(
        { type: "subscription_preapproval", action: "updated", dataId: preapprovalChanged.id },
        preapprovalChanged["notification_url"],
        skip,
        webhooks,
      );
    }
    return reply(200, { payment, webhooks });
  }

  /* ------------------------------------------------------------------------------------------------------
   * Inspeccion.
   * ---------------------------------------------------------------------------------------------------- */

  snapshot(): JsonObject {
    return {
      preferences: [...this.preferences.values()],
      preapprovals: [...this.preapprovals.values()],
      payments: [...this.payments.values()],
      authorizedPayments: [...this.authorizedPayments.values()],
      preapprovalUpdates: this.preapprovalUpdates,
      events: this.webhookLog,
      settings: this.settings(),
    };
  }

  /** Lo recibido por `PUT /preapproval/{id}`, opcionalmente de una sola preaprobacion. */
  updatesOf(preapprovalId: string | null): MpPreapprovalUpdate[] {
    return this.preapprovalUpdates.filter(
      (update) => preapprovalId === null || update.preapprovalId === preapprovalId,
    );
  }
}
