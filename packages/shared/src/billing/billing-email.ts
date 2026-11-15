import { z } from "zod";
import type { DayKey } from "../metrics/day-key.js";
import type { SubscriptionLifecycleEvent } from "../enums/subscription-lifecycle-event.enum.js";

/**
 * Payloads de los avisos de facturación por outbox (L11, D15 punto 1). Lista blanca del outbox: SOLO
 * identificadores y etiquetas técnicas. Nada de email, nombre, monto ni texto: el worker lee el dato al
 * ejecutar el job. Tampoco `tenantId`: sale del contexto del job (RLS). Tipo de job: `email`.
 *
 * Avisos de suscripción (al dueño y a los admins, desde `smartbusiness.ar`):
 *  - `subscription_past_due`      día 0: falló el cobro, MP reintenta.
 *  - `subscription_panel_blocked` día 7: el panel quedó bloqueado.
 *  - `subscription_site_suspended` día 15: el sitio dejó de mostrarse.
 *  - `subscription_canceled`      día 30: se dio de baja; el dominio dejará de mostrar el sitio.
 *  - `subscription_reactivated`   volvió a `active`.
 *  - `export_ready`               la exportación a pedido está lista.
 */
export const BILLING_EMAIL_TEMPLATES = [
  "subscription_past_due",
  "subscription_panel_blocked",
  "subscription_site_suspended",
  "subscription_canceled",
  "subscription_reactivated",
  "export_ready",
] as const;
export const BillingEmailTemplateSchema = z.enum(
  BILLING_EMAIL_TEMPLATES,
  "La plantilla no es válida",
);
export type BillingEmailTemplate = z.infer<typeof BillingEmailTemplateSchema>;

const SUBSCRIPTION_TEMPLATES = [
  "subscription_past_due",
  "subscription_panel_blocked",
  "subscription_site_suspended",
  "subscription_canceled",
  "subscription_reactivated",
] as const;

export const SubscriptionEmailPayloadSchema = z.strictObject({
  template: z.enum(SUBSCRIPTION_TEMPLATES, "La plantilla no es válida"),
  subscriptionId: z.uuid(),
});
export type SubscriptionEmailPayload = z.infer<typeof SubscriptionEmailPayloadSchema>;

export const ExportReadyEmailPayloadSchema = z.strictObject({
  template: z.literal("export_ready"),
  exportId: z.uuid(),
});
export type ExportReadyEmailPayload = z.infer<typeof ExportReadyEmailPayloadSchema>;

/** Payload de un job `email` de facturación (estricto: un campo de más, como un email, se rechaza). */
export const BillingEmailPayloadSchema = z.discriminatedUnion("template", [
  SubscriptionEmailPayloadSchema.extend({ template: z.literal("subscription_past_due") }),
  SubscriptionEmailPayloadSchema.extend({ template: z.literal("subscription_panel_blocked") }),
  SubscriptionEmailPayloadSchema.extend({ template: z.literal("subscription_site_suspended") }),
  SubscriptionEmailPayloadSchema.extend({ template: z.literal("subscription_canceled") }),
  SubscriptionEmailPayloadSchema.extend({ template: z.literal("subscription_reactivated") }),
  ExportReadyEmailPayloadSchema,
]);
export type BillingEmailPayload = z.infer<typeof BillingEmailPayloadSchema>;

/** Aviso que corresponde a un paso de L11 (`null`: ese paso no avisa, p. ej. `purge_due` o `onboarding_completed`). */
export const BILLING_EMAIL_FOR_EVENT: Readonly<
  Partial<Record<SubscriptionLifecycleEvent, (typeof SUBSCRIPTION_TEMPLATES)[number]>>
> = {
  payment_overdue: "subscription_past_due",
  panel_block_due: "subscription_panel_blocked",
  site_suspension_due: "subscription_site_suspended",
  cancellation_due: "subscription_canceled",
  recontracted: "subscription_reactivated",
};

/**
 * Clave de idempotencia del `OutboxJob`: un aviso por ciclo de impago y plantilla, aunque el job diario corra
 * dos veces o se reintente. `cycle` es el día 0 del impago (`overdueSince`); para `subscription_reactivated`,
 * el día de la reactivación. ASCII sin espacios, cabe en `IdempotencyKeySchema` (200).
 * Ej.: `billing:<subscriptionId>:subscription_panel_blocked:2026-11-12`; `billing:export:<exportId>:ready`.
 */
export function billingEmailIdempotencyKey(payload: BillingEmailPayload, cycle?: DayKey): string {
  if (payload.template === "export_ready") return `billing:export:${payload.exportId}:ready`;
  return `billing:${payload.subscriptionId}:${payload.template}:${cycle ?? "none"}`;
}
