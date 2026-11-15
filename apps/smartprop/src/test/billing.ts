import {
  buildBillingNotices,
  buildBillingOverdue,
  toBillingAccessDto,
  type BillingSubscriptionDto,
  type PaymentDto,
  type PaymentListDto,
  type PlanDto,
  type TenantStatus,
} from "@smartprop/shared";

/** Datos de ejemplo de la suscripcion para las pruebas (inventados; montos en centavos de peso). */
export const NOW = new Date("2026-11-19T15:00:00.000Z");

export const BASE: PlanDto = {
  slug: "base",
  name: "Base",
  features: ["blog"],
  price: { amount: 2_500_000, currency: "ARS" },
  billingCycle: "monthly",
  isSellable: true,
};
export const PREMIUM: PlanDto = {
  slug: "premium",
  name: "Premium",
  features: ["blog", "search.unmet.full", "metrics.segmented", "metrics.funnel", "i18n"],
  price: { amount: 4_500_050, currency: "ARS" },
  billingCycle: "monthly",
  isSellable: true,
};
export const PRO: PlanDto = {
  slug: "pro",
  name: "Pro",
  features: [...PREMIUM.features, "management", "market.report", "visitor.alerts"],
  price: { amount: 9_000_000, currency: "ARS" },
  billingCycle: "monthly",
  isSellable: false,
};
export const FULL: PlanDto = {
  slug: "full",
  name: "Full",
  features: [...PRO.features, "ai", "custom.priority"],
  price: { amount: 15_000_000, currency: "ARS" },
  billingCycle: "monthly",
  isSellable: false,
};
export const CATALOG: PlanDto[] = [BASE, PREMIUM, PRO, FULL];

/** Suscripcion de un tenant en el estado dado, con las mismas funciones puras que usa la API. */
export function subscription(
  tenantStatus: TenantStatus,
  currentPeriodEnd: string | null = "2026-11-10",
  overrides: Partial<BillingSubscriptionDto> = {},
): BillingSubscriptionDto {
  const plan = PREMIUM;
  const charging = tenantStatus === "active" || tenantStatus === "provisioning";
  return {
    plan,
    status:
      tenantStatus === "active" ? "active" : tenantStatus === "canceled" ? "canceled" : "past_due",
    tenantStatus,
    access: toBillingAccessDto(tenantStatus),
    price: plan.price,
    billingCycle: "monthly",
    paymentProvider: "mercadopago",
    currentPeriodEnd,
    nextCharge: currentPeriodEnd && charging ? { day: "2026-12-11", price: plan.price } : null,
    overdue: buildBillingOverdue({
      status: tenantStatus,
      currentPeriodEnd,
      now: NOW,
      timezone: "America/Argentina/Cordoba",
    }),
    notices: buildBillingNotices({ status: tenantStatus, currentPeriodEnd }),
    timezone: "America/Argentina/Cordoba",
    pendingPlanSlug: null,
    pendingStartsAt: null,
    availablePlans: [BASE],
    ...overrides,
  };
}

export const uuid = (n: number) =>
  `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;

export function payment(overrides: Partial<PaymentDto> = {}): PaymentDto {
  return {
    id: uuid(1),
    status: "approved",
    price: { amount: 4_500_050, currency: "ARS" },
    reference: "mp-pay-0001",
    paidAt: "2026-10-11T15:00:00.000Z",
    createdAt: "2026-10-11T14:59:00.000Z",
    ...overrides,
  };
}

export function payments(items: PaymentDto[], totalPages = 1, page = 1): PaymentListDto {
  return { items, page, pageSize: 10, total: items.length, totalPages };
}
