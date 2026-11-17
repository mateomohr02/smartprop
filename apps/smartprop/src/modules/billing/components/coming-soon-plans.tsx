import type { PlanDto } from "@smartprop/shared";
import { Badge } from "@/components/ui/badge";
import { MESSAGES, PLAN_TAGLINES } from "../messages";
import { PlanFeatures } from "./plan-features";

/** Planes que todavia no se venden (Pro y Full, D5): se muestran como "Próximamente", sin accion. */
export function ComingSoonPlans({ plans }: { plans: readonly PlanDto[] }) {
  if (plans.length === 0) return null;
  return (
    <section aria-labelledby="planes-proximos" className="space-y-3">
      <h2 id="planes-proximos" className="text-lg font-semibold">
        {MESSAGES.plans.heading}
      </h2>
      <ul className="grid gap-3 sm:grid-cols-2">
        {plans.map((plan) => (
          <li
            key={plan.slug}
            className="space-y-2 rounded-md border border-dashed border-border bg-surface p-4 text-sm"
          >
            <p className="flex items-center gap-2">
              <span className="font-semibold">{plan.name}</span>
              <Badge tone="muted">{MESSAGES.plans.comingSoon}</Badge>
            </p>
            <p className="text-muted-foreground">{PLAN_TAGLINES[plan.slug]}</p>
            <PlanFeatures features={plan.features} />
          </li>
        ))}
      </ul>
    </section>
  );
}
