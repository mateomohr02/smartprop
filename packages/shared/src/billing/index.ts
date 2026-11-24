// Planes, suscripción y cobro (M8-01): Plan, Subscription, Payment, TenantFeature y featuresSnapshot, ciclo
// L11 (transiciones, plazos, bloqueo), contrato con Mercado Pago, DTOs del panel (P8), exportación a pedido y
// payloads de outbox de avisos. Los enums de dominio viven en ../enums (una sola definición); se reexportan.
export { PLAN_SLUGS, PlanSlugSchema, type PlanSlug } from "../enums/plan-slug.enum.js";
export {
  BILLING_CYCLES,
  BILLING_CYCLE_MONTHS,
  DEFAULT_BILLING_CYCLE,
  BillingCycleSchema,
  type BillingCycle,
} from "../enums/billing-cycle.enum.js";
export { CHARGE_KINDS, ChargeKindSchema, type ChargeKind } from "../enums/charge-kind.enum.js";
export {
  CHARGE_STATUSES,
  ChargeStatusSchema,
  type ChargeStatus,
} from "../enums/charge-status.enum.js";
export {
  SETUP_PRICE_VARIANTS,
  SetupPriceVariantSchema,
  type SetupPriceVariant,
} from "../enums/setup-price-variant.enum.js";
export {
  BILLING_CURRENCIES,
  BillingCurrencySchema,
  type BillingCurrency,
} from "../enums/billing-currency.enum.js";
export {
  PAYMENT_PROVIDERS,
  PaymentProviderSchema,
  type PaymentProvider,
} from "../enums/payment-provider.enum.js";
export {
  PAYMENT_STATUSES,
  PaymentStatusSchema,
  type PaymentStatus,
} from "../enums/payment-status.enum.js";
export {
  PAYMENT_EVENT_TYPES,
  PaymentEventTypeSchema,
  type PaymentEventType,
} from "../enums/payment-event-type.enum.js";
export { BLOCK_REASONS, BlockReasonSchema, type BlockReason } from "../enums/block-reason.enum.js";
export {
  SUBSCRIPTION_LIFECYCLE_EVENTS,
  SubscriptionLifecycleEventSchema,
  type SubscriptionLifecycleEvent,
} from "../enums/subscription-lifecycle-event.enum.js";
export {
  TENANT_FEATURE_SOURCES,
  TenantFeatureSourceSchema,
  type TenantFeatureSource,
} from "../enums/tenant-feature-source.enum.js";

export * from "./money.js";
export * from "./plans.js";
export * from "./features-snapshot.js";
export * from "./subscription.schema.js";
export * from "./lifecycle.js";
export * from "./mercadopago.js";
export * from "./charges.js";
export * from "./proration.js";
export * from "./billing.dto.js";
export * from "./export.js";
export * from "./billing-email.js";
