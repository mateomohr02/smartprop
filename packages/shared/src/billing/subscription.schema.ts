import { z } from "zod";
import { BillingCurrencySchema } from "../enums/billing-currency.enum.js";
import { BillingCycleSchema } from "../enums/billing-cycle.enum.js";
import { PaymentProviderSchema } from "../enums/payment-provider.enum.js";
import { PaymentStatusSchema } from "../enums/payment-status.enum.js";
import { SubscriptionStatusSchema } from "../enums/subscription-status.enum.js";
import { DayKeySchema } from "../metrics/day-key.js";
import { FeaturesSnapshotSchema } from "./features-snapshot.js";
import { BillingAmountSchema } from "./money.js";
import { ProviderIdSchema } from "./mercadopago.js";

const UtcInstantSchema = z.iso.datetime("La fecha no es válida (UTC)");

/**
 * `Subscription` (E01). Una por tenant vigente. `status` es `active | past_due | canceled`: los estados
 * `blocked`, `site_suspended` y `purged` viven en `Tenant.status` (L11; ver `subscriptionStatusFor`).
 *  - `featuresSnapshot`: copia de las features del plan al contratar (D5).
 *  - `priceSnapshot` + `currency`: el precio que se cobra a este tenant (ajuste trimestral por IPC incluido).
 *  - `currentPeriodEnd`: último día cubierto por el pago (día del calendario del tenant); `null` = piloto sin
 *    costo, exento del ciclo (D11).
 *  - `providerSubscriptionId`: id de la suscripción en MP (`null` hasta autorizarla).
 */
export const SubscriptionSchema = z.object({
  id: z.uuid(),
  tenantId: z.uuid(),
  planId: z.uuid(),
  status: SubscriptionStatusSchema,
  featuresSnapshot: FeaturesSnapshotSchema,
  priceSnapshot: BillingAmountSchema,
  currency: BillingCurrencySchema,
  billingCycle: BillingCycleSchema,
  currentPeriodEnd: DayKeySchema.nullable(),
  paymentProvider: PaymentProviderSchema,
  providerSubscriptionId: ProviderIdSchema.nullable(),
  createdAt: UtcInstantSchema,
  updatedAt: UtcInstantSchema,
});
export type Subscription = z.infer<typeof SubscriptionSchema>;

/**
 * `Payment` (E01): registro contable de un cobro. `providerPaymentId` es único por proveedor (idempotencia de
 * webhooks). Sin datos del pagador ni de la tarjeta: los tiene MP.
 */
export const PaymentSchema = z.object({
  id: z.uuid(),
  tenantId: z.uuid(),
  subscriptionId: z.uuid(),
  provider: PaymentProviderSchema,
  providerPaymentId: ProviderIdSchema,
  status: PaymentStatusSchema,
  amount: BillingAmountSchema,
  currency: BillingCurrencySchema,
  paidAt: UtcInstantSchema.nullable(),
  createdAt: UtcInstantSchema,
});
export type Payment = z.infer<typeof PaymentSchema>;
