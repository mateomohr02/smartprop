import { z } from "zod";
import { BillingCurrencySchema } from "../enums/billing-currency.enum.js";
import { PAYMENT_EVENT_TYPES, type PaymentEventType } from "../enums/payment-event-type.enum.js";
import { PaymentStatusSchema, type PaymentStatus } from "../enums/payment-status.enum.js";
import { DayKeySchema } from "../metrics/day-key.js";
import { BillingAmountSchema } from "./money.js";

/**
 * Contrato con Mercado Pago (F06, SEC-03). Solo lo necesario: nada de datos del pagador, de tarjeta ni
 * del medio de pago; SmartProp no los guarda (los tiene MP). Todo lo que viene de afuera se trata como hostil.
 *
 * Flujo del webhook (la API lo implementa en M8-03):
 *  1. verificar la firma `x-signature` con el secreto (`parseMercadoPagoSignature` + `buildMercadoPagoSignatureManifest`;
 *     el HMAC-SHA256 lo calcula la API, acá no hay criptografía);
 *  2. validar el cuerpo (`classifyMercadoPagoWebhook`);
 *  3. CONSULTAR el pago a la API de MP (`ProviderPaymentSchema`): el webhook nunca es la fuente del estado;
 *  4. aplicar con idempotencia por `providerPaymentId` (`paymentApplyIdempotencyKey`).
 */

/* ---------------------------------------------------------------------------------------------------------
 * Identificadores del proveedor.
 * ------------------------------------------------------------------------------------------------------- */

/** Id de MP (pago, suscripción/preapproval, notificación): alfanumérico corto. Sin `;`, `:`, espacios ni saltos. */
export const PROVIDER_ID_REGEX = /^[A-Za-z0-9_-]{1,64}$/;

/** MP manda ids numéricos como número o como texto según el endpoint; se normaliza a texto y se valida la forma. */
export const ProviderIdSchema = z
  .union([z.string(), z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)])
  .transform((v) => String(v))
  .pipe(z.string().regex(PROVIDER_ID_REGEX, "El identificador del proveedor no es válido"));
export type ProviderId = z.infer<typeof ProviderIdSchema>;

/**
 * `external_reference` que SmartProp manda a MP al crear la suscripción y que MP devuelve en cada consulta:
 * `sub:<subscriptionId>`. NO lleva el `tenantId` (el tenant nunca sale de un dato externo, ver informe).
 */
export function buildMercadoPagoExternalReference(subscriptionId: string): string {
  return `sub:${subscriptionId}`;
}
const EXTERNAL_REFERENCE = /^sub:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
export function parseMercadoPagoExternalReference(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = EXTERNAL_REFERENCE.exec(value);
  return match ? match[1]!.toLowerCase() : null;
}

/**
 * `external_reference` de un pago único (Checkout Pro, D43.1): `chg:<chargeId>`. Igual que `sub:`, NUNCA lleva el
 * `tenantId`: el tenant sale de buscar el cobro, no de un dato externo.
 */
export function buildMercadoPagoChargeReference(chargeId: string): string {
  return `chg:${chargeId}`;
}
const UUID_PATTERN = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const CHARGE_REFERENCE = new RegExp(`^chg:(${UUID_PATTERN})$`, "i");
/** Id del cobro de una referencia `chg:<uuid>`; `null` si no tiene esa forma estricta (incluida una `sub:`). */
export function parseMercadoPagoChargeReference(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = CHARGE_REFERENCE.exec(value);
  return match ? match[1]!.toLowerCase() : null;
}

/** A qué pertenece un pago de MP según su `external_reference`. */
export type MercadoPagoReference =
  { kind: "subscription"; id: string } | { kind: "charge"; id: string };

/** Distingue `sub:<uuid>` de `chg:<uuid>`; `null` si no es ninguna (el pago queda sin aplicar). */
export function parseMercadoPagoAnyReference(value: unknown): MercadoPagoReference | null {
  const subscriptionId = parseMercadoPagoExternalReference(value);
  if (subscriptionId !== null) return { kind: "subscription", id: subscriptionId };
  const chargeId = parseMercadoPagoChargeReference(value);
  if (chargeId !== null) return { kind: "charge", id: chargeId };
  return null;
}

/* ---------------------------------------------------------------------------------------------------------
 * Firma del webhook (`x-signature`).
 * ------------------------------------------------------------------------------------------------------- */

export interface MercadoPagoSignature {
  /** Marca de tiempo del header (se firma tal cual, como texto). */
  ts: string;
  /** HMAC-SHA256 esperado, hexadecimal en minúsculas (64 caracteres). */
  v1: string;
}

/**
 * Interpreta `x-signature: ts=<epoch>,v1=<hex>`. `null` si falta, es demasiado largo, repite o agrega claves,
 * o `ts`/`v1` no tienen la forma esperada. Una firma mal formada se trata igual que una inválida.
 */
export function parseMercadoPagoSignature(
  header: string | null | undefined,
): MercadoPagoSignature | null {
  if (typeof header !== "string" || header.length === 0 || header.length > 200) return null;
  const parts = new Map<string, string>();
  for (const piece of header.split(",")) {
    const eq = piece.indexOf("=");
    if (eq <= 0) return null;
    const key = piece.slice(0, eq).trim();
    const value = piece.slice(eq + 1).trim();
    if (parts.has(key)) return null;
    parts.set(key, value);
  }
  if (parts.size !== 2) return null;
  const ts = parts.get("ts");
  const v1 = parts.get("v1");
  if (ts === undefined || v1 === undefined) return null;
  if (!/^\d{1,16}$/.test(ts) || !/^[0-9a-fA-F]{64}$/.test(v1)) return null;
  return { ts, v1: v1.toLowerCase() };
}

const REQUEST_ID = /^[A-Za-z0-9._-]{1,128}$/;

/**
 * Texto que MP firma: `id:<data.id>;request-id:<x-request-id>;ts:<ts>;`. Devuelve `null` si algún dato no
 * tiene la forma esperada (en particular, si trae `;` o `:` que permitirían inyectar otros campos al texto).
 * `dataId` es el `data.id` de la URL (en minúsculas si es alfanumérico, regla de MP).
 */
export function buildMercadoPagoSignatureManifest(input: {
  dataId: string | null | undefined;
  requestId: string | null | undefined;
  ts: string;
}): string | null {
  const { dataId, requestId, ts } = input;
  if (!/^\d{1,16}$/.test(ts)) return null;
  if (typeof requestId !== "string" || !REQUEST_ID.test(requestId)) return null;
  let manifest = "";
  if (dataId !== undefined && dataId !== null) {
    if (!PROVIDER_ID_REGEX.test(dataId)) return null;
    manifest += `id:${dataId.toLowerCase()};`;
  }
  manifest += `request-id:${requestId};ts:${ts};`;
  return manifest;
}

/* ---------------------------------------------------------------------------------------------------------
 * Webhook entrante.
 * ------------------------------------------------------------------------------------------------------- */

/**
 * Forma mínima del cuerpo de una notificación. Los campos no declarados (hay muchos) se DESCARTAN: no pasan al
 * resto del sistema. `data.id` es lo único que se usa para consultar el pago.
 */
export const MercadoPagoWebhookSchema = z.object({
  type: z.string("El tipo es obligatorio").min(1).max(64),
  action: z.string().min(1).max(64).optional(),
  live_mode: z.boolean().optional(),
  data: z.object({ id: ProviderIdSchema }),
});
export type MercadoPagoWebhook = z.infer<typeof MercadoPagoWebhookSchema>;

export type ClassifiedMercadoPagoWebhook =
  | {
      kind: "supported";
      type: PaymentEventType;
      action: string | null;
      dataId: string;
      liveMode: boolean | null;
    }
  | { kind: "ignored"; type: string }
  | { kind: "invalid" };

const SUPPORTED_TYPES: ReadonlySet<string> = new Set(PAYMENT_EVENT_TYPES);

/**
 * Clasifica un cuerpo: `supported` (se procesa), `ignored` (tipo que no usamos: la API responde 200 sin hacer
 * nada) o `invalid` (forma hostil o incompleta: 400, sin tocar nada).
 */
export function classifyMercadoPagoWebhook(body: unknown): ClassifiedMercadoPagoWebhook {
  const parsed = MercadoPagoWebhookSchema.safeParse(body);
  if (!parsed.success) return { kind: "invalid" };
  const { type, action, live_mode, data } = parsed.data;
  if (!SUPPORTED_TYPES.has(type)) return { kind: "ignored", type };
  return {
    kind: "supported",
    type: type as PaymentEventType,
    action: action ?? null,
    dataId: data.id,
    liveMode: live_mode ?? null,
  };
}

/**
 * Clave de idempotencia de la RECEPCIÓN de una notificación (se descarta una repetida exacta antes de
 * consultar a MP). ASCII sin espacios, hasta 200 caracteres. Ej.: `mp:webhook:payment:payment.updated:123`.
 */
export function mercadoPagoWebhookKey(input: {
  type: PaymentEventType;
  action: string | null;
  dataId: string;
}): string {
  return `mp:webhook:${input.type}:${input.action ?? "none"}:${input.dataId}`;
}

/**
 * Clave de idempotencia de la APLICACIÓN de un pago ya consultado: un cambio de estado de un pago se aplica
 * una sola vez (`Payment.providerPaymentId` único, FUN-10). Ej.: `mp:payment:123:approved`.
 */
export function paymentApplyIdempotencyKey(
  providerPaymentId: string,
  status: PaymentStatus,
): string {
  return `mp:payment:${providerPaymentId}:${status}`;
}

/* ---------------------------------------------------------------------------------------------------------
 * Consulta a la API de MP.
 * ------------------------------------------------------------------------------------------------------- */

/** Estados crudos de un pago de MP. Los desconocidos NO se aplican (`normalizeMercadoPagoPaymentStatus` -> `null`). */
export const MERCADOPAGO_PAYMENT_STATUSES = [
  "pending",
  "approved",
  "authorized",
  "in_process",
  "in_mediation",
  "rejected",
  "cancelled",
  "refunded",
  "charged_back",
] as const;

const PAYMENT_STATUS_MAP: Readonly<Record<string, PaymentStatus>> = {
  pending: "pending",
  authorized: "pending",
  in_process: "pending",
  in_mediation: "pending",
  approved: "approved",
  rejected: "rejected",
  cancelled: "cancelled",
  refunded: "refunded",
  charged_back: "charged_back",
};

/** Estado de SmartProp para un estado crudo de MP, o `null` si no se reconoce (queda sin aplicar y lo ve la conciliación). */
export function normalizeMercadoPagoPaymentStatus(raw: unknown): PaymentStatus | null {
  return typeof raw === "string" && Object.hasOwn(PAYMENT_STATUS_MAP, raw)
    ? PAYMENT_STATUS_MAP[raw]!
    : null;
}

const UtcInstantSchema = z.iso.datetime("La fecha no es válida (UTC)");

/**
 * Resultado de consultar un pago a la API de MP, ya normalizado por la integración (real o falsa): `amount`
 * entero en la unidad mínima (ver `decimalAmountToMinorUnits`), moneda solo ARS, fechas en UTC. La referencia
 * externa liga el pago con la suscripción de SmartProp.
 */
export const ProviderPaymentSchema = z.object({
  providerPaymentId: ProviderIdSchema,
  status: PaymentStatusSchema,
  amount: BillingAmountSchema,
  currency: BillingCurrencySchema,
  externalReference: z.string().max(80).nullable(),
  providerSubscriptionId: ProviderIdSchema.nullable(),
  createdAt: UtcInstantSchema,
  approvedAt: UtcInstantSchema.nullable(),
});
export type ProviderPayment = z.infer<typeof ProviderPaymentSchema>;

/** Estados de una suscripción (preapproval) de MP. */
export const PROVIDER_SUBSCRIPTION_STATUSES = [
  "pending",
  "authorized",
  "paused",
  "cancelled",
] as const;
export const ProviderSubscriptionStatusSchema = z.enum(
  PROVIDER_SUBSCRIPTION_STATUSES,
  "El estado de la suscripción del proveedor no es válido",
);
export type ProviderSubscriptionStatus = z.infer<typeof ProviderSubscriptionStatusSchema>;

/** Resultado de consultar una suscripción (preapproval) a la API de MP, normalizado. */
export const ProviderSubscriptionSchema = z.object({
  providerSubscriptionId: ProviderIdSchema,
  status: ProviderSubscriptionStatusSchema,
  amount: BillingAmountSchema,
  currency: BillingCurrencySchema,
  externalReference: z.string().max(80).nullable(),
  /** Próximo cobro según MP (día del calendario). Es la fuente de `Subscription.currentPeriodEnd` al renovar. */
  nextPaymentDay: DayKeySchema.nullable(),
});
export type ProviderSubscription = z.infer<typeof ProviderSubscriptionSchema>;

const CHECKOUT_URL_MESSAGE = "La dirección de pago debe ser https y de Mercado Pago";
const MP_HOSTS: readonly string[] = ["mercadopago.com", "mercadopago.com.ar"];
const MP_HOST_SUFFIXES: readonly string[] = [".mercadopago.com", ".mercadopago.com.ar"];

/**
 * `URL` es global en Node y en el navegador, pero este paquete no declara ni `dom` ni `@types/node`
 * (no importa frameworks): se tipa solo lo que se usa.
 */
interface ParsedUrl {
  protocol: string;
  username: string;
  password: string;
  port: string;
  hostname: string;
}
const UrlConstructor = (globalThis as unknown as { URL: new (input: string) => ParsedUrl }).URL;

/**
 * `true` si es una dirección de pago de Mercado Pago: https, sin credenciales (`user:pass@`), sin puerto
 * explícito, hasta 2048 caracteres y con host exacto `mercadopago.com[.ar]` o subdominio suyo (comparación
 * por igualdad / sufijo con punto, nunca `includes`: `mercadopago.com.ar.evil.com` y `evilmercadopago.com.ar`
 * se rechazan). Se aplica a todo link de pago que la API entrega al panel (redirección abierta, SEC-03).
 */
export function isMercadoPagoCheckoutUrl(value: string): boolean {
  if (typeof value !== "string" || value.length === 0 || value.length > 2048) return false;
  let url: ParsedUrl;
  try {
    url = new UrlConstructor(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.username !== "" || url.password !== "" || url.port !== "") return false;
  const host = url.hostname.toLowerCase();
  return MP_HOSTS.includes(host) || MP_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

export const MercadoPagoCheckoutUrlSchema = z
  .string(CHECKOUT_URL_MESSAGE)
  .max(2048, CHECKOUT_URL_MESSAGE)
  .refine(isMercadoPagoCheckoutUrl, CHECKOUT_URL_MESSAGE);
export type MercadoPagoCheckoutUrl = z.infer<typeof MercadoPagoCheckoutUrlSchema>;

/**
 * Resultado de crear una preferencia de Checkout Pro (`POST /checkout/preferences`, D43.1), normalizado por la
 * integración: el id de la preferencia y el link `init_point` (solo https) que se comparte con el pagador.
 */
export const ProviderPreferenceSchema = z.object({
  providerPreferenceId: ProviderIdSchema,
  checkoutUrl: MercadoPagoCheckoutUrlSchema,
});
export type ProviderPreference = z.infer<typeof ProviderPreferenceSchema>;
