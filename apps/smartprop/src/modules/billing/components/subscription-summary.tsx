import {
  PLAN_NAMES,
  addDays,
  type BillingSubscriptionDto,
  type FeatureKey,
  type PlanDto,
} from "@smartprop/shared";
import { Badge } from "@/components/ui/badge";
import { CYCLE_LABELS, CYCLE_PRICE_SUFFIX } from "../lib/cycles";
import { formatDay, formatPrice } from "../lib/format";
import { MESSAGES, SUBSCRIPTION_STATUS_LABELS, TENANT_STATUS_LABELS } from "../messages";
import { PlanFeatures } from "./plan-features";

export interface SubscriptionSummaryProps {
  subscription: BillingSubscriptionDto;
  /** Todos los planes (para "Disponible en otro plan"); `null` si no se pudieron cargar. */
  catalog: readonly PlanDto[] | null;
}

/** Features de otros planes que el actual no incluye ("Disponible en otro plan"), sin repetir. */
export function featuresInOtherPlans(
  current: PlanDto,
  catalog: readonly PlanDto[] | null,
): FeatureKey[] {
  const own = new Set<FeatureKey>(current.features);
  const missing = new Set<FeatureKey>();
  for (const plan of catalog ?? []) {
    for (const feature of plan.features) if (!own.has(feature)) missing.add(feature);
  }
  return [...missing];
}

/** Plan actual, estado, precio, proximo cobro y lo que incluye (P8). Los montos salen de enteros en la unidad minima. */
export function SubscriptionSummary({ subscription, catalog }: SubscriptionSummaryProps) {
  const t = MESSAGES.summary;
  const { plan, overdue, nextCharge } = subscription;
  // Cambio programado real (downgrade diferido al fin del periodo, D24): lo informa la API, no se deduce.
  const pendingPlan =
    subscription.pendingPlanSlug && subscription.pendingPlanSlug !== plan.slug
      ? (catalog?.find((candidate) => candidate.slug === subscription.pendingPlanSlug)?.name ??
        PLAN_NAMES[subscription.pendingPlanSlug])
      : null;
  // Un ciclo pendiente igual al actual no es un cambio de periodo (un downgrade lo trae igual): no se nombra.
  const pendingCycle =
    subscription.pendingBillingCycle &&
    subscription.pendingBillingCycle !== subscription.billingCycle
      ? subscription.pendingBillingCycle
      : null;
  // El downgrade y el cambio de periodo rigen el dia siguiente al fin del periodo pagado (D43.5).
  const pendingDay =
    subscription.pendingStartsAt ??
    (subscription.currentPeriodEnd ? addDays(subscription.currentPeriodEnd, 1) : null);
  const pendingText =
    pendingDay === null
      ? null
      : pendingPlan && pendingCycle
        ? t.pendingPlanAndCycleChange(
            pendingPlan,
            CYCLE_LABELS[pendingCycle],
            formatDay(pendingDay),
          )
        : pendingPlan
          ? t.pendingChange(pendingPlan, formatDay(pendingDay))
          : pendingCycle
            ? t.pendingCycleChange(CYCLE_LABELS[pendingCycle], formatDay(pendingDay))
            : null;
  const otherPlans = featuresInOtherPlans(plan, catalog);
  const warn =
    subscription.tenantStatus !== "active" && subscription.tenantStatus !== "provisioning";

  return (
    <section aria-labelledby="resumen-plan" className="card overflow-hidden">
      <div className="bg-metal-deep space-y-4 p-5 text-white md:p-6">
        <h2 id="resumen-plan" className="text-base font-semibold text-white/90">
          {t.heading}
        </h2>
        <dl className="grid gap-4 sm:grid-cols-3">
          <div>
            <dt className="text-sm text-white/85">{t.plan}</dt>
            <dd className="num-display text-2xl font-bold">{plan.name}</dd>
          </div>
          <div>
            <dt className="text-sm text-white/85">{t.price}</dt>
            <dd className="num-display text-2xl font-bold">
              {formatPrice(subscription.price)}{" "}
              <span className="text-sm font-medium text-white/85">
                {CYCLE_PRICE_SUFFIX[subscription.billingCycle]}
              </span>
            </dd>
          </div>
          <div>
            <dt className="mb-1 text-sm text-white/85">{t.status}</dt>
            <dd>
              <Badge tone={warn ? "warn" : "ok"}>
                {TENANT_STATUS_LABELS[subscription.tenantStatus] ??
                  SUBSCRIPTION_STATUS_LABELS[subscription.status]}
              </Badge>
            </dd>
          </div>
        </dl>
      </div>

      <div className="space-y-5 p-5 md:p-6">
        <dl className="grid gap-4 sm:grid-cols-3">
          <div>
            <dt className="text-sm text-muted-foreground">{t.nextCharge}</dt>
            <dd className="font-medium">
              {nextCharge
                ? `${formatDay(nextCharge.day)} · ${formatPrice(nextCharge.price)}`
                : t.nextChargeNone}
            </dd>
          </div>
          {subscription.currentPeriodEnd ? (
            <div>
              <dt className="text-sm text-muted-foreground">{t.periodEnd}</dt>
              <dd className="font-medium">{formatDay(subscription.currentPeriodEnd)}</dd>
            </div>
          ) : null}
          {pendingText ? (
            <div>
              <dt className="text-sm text-muted-foreground">{t.pendingLabel}</dt>
              <dd data-pending="true" className="font-medium">
                {pendingText}
              </dd>
            </div>
          ) : null}
          {overdue ? (
            <div>
              <dt className="text-sm text-muted-foreground">{t.status}</dt>
              <dd className="font-medium text-warn">{t.overdueSince(overdue.daysOverdue)}</dd>
            </div>
          ) : null}
        </dl>

        <div className="grid gap-5 sm:grid-cols-2">
          <div className="space-y-1 text-sm">
            <h3 className="font-semibold">{t.includedHeading}</h3>
            <p className="text-muted-foreground">{t.baseline}</p>
            <PlanFeatures features={plan.features} />
          </div>
          {otherPlans.length > 0 ? (
            <div className="space-y-1 text-sm" data-locked="true">
              <h3 className="font-semibold">{t.otherPlanHeading}</h3>
              <PlanFeatures features={otherPlans} />
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
