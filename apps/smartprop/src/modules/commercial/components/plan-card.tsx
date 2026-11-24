import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { COMMERCIAL_PATHS } from "../content/site";
import type { PlanCard as PlanCardData } from "../content/plans";
import {
  PRICING,
  formatArs,
  type SellablePlanPricing,
  type SellablePlanSlug,
} from "../content/pricing";
import { Icon } from "./icons";
import { pill } from "./pill";

/** Plan a la venta: abono y los dos precios de setup (D14: ambos publicados). */
function SellablePrices({ slug }: { slug: SellablePlanSlug }) {
  const prices = PRICING[slug] as SellablePlanPricing;
  return (
    <dl className="text-sm">
      <div className="pb-5">
        <dt className="text-muted-foreground">Abono mensual</dt>
        <dd
          className="num mt-1 font-display text-4xl font-extrabold leading-none tracking-[-0.02em] text-brand-900"
          data-testid={`price-${slug}-monthly`}
        >
          {formatArs(prices.monthly)}
        </dd>
      </div>
      <div className="flex items-baseline justify-between gap-4 border-t border-border py-3">
        <dt className="text-muted-foreground">Setup contratando en la llamada</dt>
        <dd className="num shrink-0 font-semibold" data-testid={`price-${slug}-setup-call`}>
          {formatArs(prices.setupInCall)}
        </dd>
      </div>
      <div className="flex items-baseline justify-between gap-4 border-t border-border py-3">
        <dt className="text-muted-foreground">Setup sin llamada</dt>
        <dd className="num shrink-0 font-semibold" data-testid={`price-${slug}-setup-nocall`}>
          {formatArs(prices.setupOutOfCall)}
        </dd>
      </div>
    </dl>
  );
}

export function PlanCard({ plan }: { plan: PlanCardData }) {
  const titleId = `plan-${plan.slug}-title`;
  return (
    <article
      aria-labelledby={titleId}
      data-plan={plan.slug}
      className={cn(
        "flex min-w-0 flex-col gap-6 rounded-lg p-6 sm:p-8",
        plan.sellable ? "bg-white shadow-card" : "border border-dashed border-input bg-transparent",
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <h3 id={titleId} className="font-display text-2xl font-extrabold tracking-[-0.015em]">
          {plan.name}
        </h3>
        {plan.sellable ? null : <Badge tone="muted">Próximamente</Badge>}
      </div>

      {plan.sellable ? <SellablePrices slug={plan.slug as SellablePlanSlug} /> : null}

      <ul className="space-y-2.5 text-[0.9375rem]">
        {plan.features.map((feature) => (
          <li key={feature} className="flex items-start gap-3">
            {plan.sellable ? (
              <Icon name="check" size={18} className="mt-0.5 shrink-0 text-brand-700" />
            ) : (
              <span
                aria-hidden="true"
                className="mt-2.5 h-0.5 w-3 shrink-0 rounded-full bg-muted-foreground"
              />
            )}
            <span className={plan.sellable ? undefined : "text-muted-foreground"}>{feature}</span>
          </li>
        ))}
      </ul>

      {plan.sellable ? (
        <Link
          href={COMMERCIAL_PATHS.contact}
          className={cn(pill({ variant: "ghost", block: true, wrap: true }), "mt-auto")}
        >
          Pedí una demo del panel con el plan {plan.name}
        </Link>
      ) : null}
    </article>
  );
}
